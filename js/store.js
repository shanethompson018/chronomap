/* Single source of truth for all data. Saved to localStorage on every change; what does not fit there goes into a
 * spare store in IndexedDB (31.5, see "where it is stored"). What the app works out itself, and every empty box, is in
 * memory only (see "what is stored").
 *
 * Marker:   { id, name, kind:'pin'|'area'|'path', categoryId, color, icon, summary, description,
 *             fields:{k:v}, start, startLabel, end, endLabel, moves:[Move], sources, tags:[] }
 * Move:     { id, date, lat, lng, coords:[[lat,lng]...], label, note }   (pin uses lat/lng, area/path use coords)
 * Category: { id, name, color, icon, fields:[names], defaultKind }
 * LinkType: { id, name, color, directed, fromLabel, toLabel, topSide:'from'|'to' }
 * Link:     { id, typeId, fromId, toId, label, start, end, note, sourceId, page }
 * Source:   { id, title, author, year, where, isbn, notes } (a book, document, website, witness…)
 * Citation: { sourceId, page, note }                        (markers carry a list of these; categories carry a default sourceId)
 * A marker's fieldSources maps a field name to { sourceId, page } for that one field's value.
 * Photo:    { id, title, caption, credit, date, notes, citations:[Citation], w, h, bytes, type }
 *           (the image bytes live in IndexedDB, see photos.js; markers reference photos by photoId / photoIds)
 */
window.Store = (() => {
  const KEY = 'chronomap.v1';
  let S = null;
  const subs = new Set();

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const clone = o => JSON.parse(JSON.stringify(o));

  // Collections that sync between devices. Every record in them carries updatedAt; deletions leave a
  // tombstone in `deleted` so a removal on one device is not undone by a merge from another.
  // Ties (links) are no longer stored: they are derived from facts on every change (see facts.js).
  const SYNC_COLLS = ['categories', 'linkTypes', 'factTypes', 'markers', 'sources', 'photos', 'relations'];
  const TOMBSTONE_DAYS = 180;
  const VERSION = 3;

  function blank() {
    return { version: VERSION, categories: [], linkTypes: [], factTypes: [], markers: [], links: [], sources: [], photos: [], relations: [], deleted: [],
      settings: { basemap: 'streets', showTies: true, showLabels: true, networkViews: [], sampleUntouched: false, driveSync: false } };
  }
  // The time of a change (31.11): later than that of what it changes, also when the clock of this device was set back or
  // the one of another device is ahead. In a sync the later time wins, so an earlier one would undo the change.
  const later = (...than) => Math.max(Date.now(), ...than.map(t => (+t || 0) + 1)); // (+: a file from elsewhere can hold a text there)
  const isDeleted = (coll, id) => S.deleted.some(t => t.coll === coll && t.id === id); // (on record as deleted, whatever is there now)
  const goneAt = (coll, id) => Math.max(0, ...S.deleted.filter(t => t.coll === coll && t.id === id).map(t => t.at));
  // While he works in an app that he has started empty (`startedEmpty`, 31.13), his own data, which will come back, has the same
  // categories and types that come with the app. What he does with those meanwhile must not count against what he has made of them:
  // a change gets a time just above 0, which is the time of a type as it came. So it holds against such a one (in Drive, on another
  // device, in an older text after a crash), and one that he has ever changed counts for more. And none of them can be deleted there
  // (`comesBack`): with a record of it, it would go from his own data too, and without one it would be back at the next start.
  // (`at`: the time of what is here. A real one means that it is his own version already, out of Drive perhaps: that is changed
  // and deleted as always.)
  const TYPES = ['categories', 'linkTypes', 'factTypes'];
  const comesWithApp = id => TYPES.some(coll => ofTheApp(coll + ':' + id));
  // Whether '<list>:<id>' is a category or type that comes with the app or with the sample data. On every device it has the same id.
  // (The lists of the sample data tell, with the fact types that Facts.migrateV2 makes of its tie types. `atFirst` would take its time,
  // and every start asks this about what was deleted long ago.)
  let sampleTypes = null;
  function ofTheApp(k) {
    if (Facts.BUILT_IN.has(k)) return true;
    if (!sampleTypes) { const { categories = [], linkTypes = [] } = SampleData.create(); sampleTypes = new Set(categories.map(c => 'categories:' + c.id).concat(linkTypes.flatMap(t => ['linkTypes:' + t.id, 'factTypes:ft_tie_' + t.id]))); }
    return sampleTypes.has(k);
  }
  // The categories and types of the very first start, without the rest of the sample data.
  const typesAtFirst = () => { const { categories, linkTypes, factTypes } = normalizeDoc(SampleData.create()); return { version: VERSION, categories, linkTypes, factTypes }; };
  // What that start shows: '<list>:<id>' of each record, with its text (two of them, with the sample data and without: a category
  // names a source of it), and of each fact of a marker. Worked out once, when it is first asked for. (`normalize`, which does it,
  // may ask as well: nothing is known meanwhile.)
  let first = null;
  function atFirst() {
    if (first) return first;
    const all = first = new Map();
    for (const d of [SampleData.create(), typesAtFirst()].map(d => normalizeDoc(d))) {
      for (const coll of SYNC_COLLS) for (const r of d[coll]) all.set(coll + ':' + r.id, (all.get(coll + ':' + r.id) || []).concat(bare(r)));
      for (const id of d.markers.flatMap(factIdsOf)) all.set('facts:' + id, []);
    }
    return all;
  }
  // The text of a record without its time. (Six of the app's tie types have two ids, 31.12: here both count as the same.)
  const bare = r => enteredText(Object.assign({}, r, { updatedAt: 0 })).replace(/"(lt_\w+)"/g, (all, id) => `"${[id, Facts.otherTie(id) || id].sort()[0]}"`);
  // Is this as it came with the app or the sample data, so that he has not entered it here? The time does not tell: an import gives
  // such a one a new time, and so does "Clear everything" on a device that syncs.
  const asItCame = (coll, r) => [r.id, coll === 'linkTypes' && Facts.otherTie(r.id)].some(id => { const l = id && atFirst().get(coll + ':' + id); return !!l && (!r.updatedAt || l.includes(bare(r))); });
  // Every text in it: what it names is one of these. And those of what he has entered or changed himself: all, but in something that came
  // with the app or the sample data not those of the facts that are as they came (they name half of the sample data).
  const textsIn = o => JSON.stringify(o).match(/"(?:[^"\\]|\\.)*"/g) || [];
  function hisTexts(coll, r) {
    const came = atFirst().get(coll + ':' + r.id); if (!came) return textsIn(r);
    if (asItCame(coll, r)) return [];
    const facts = t => JSON.parse(t).facts || [], was = new Set(came.flatMap(facts).map(f => JSON.stringify(f)));
    return textsIn(Object.assign({}, r, { facts: facts(bare(r)).filter(f => !was.has(JSON.stringify(f))) }));
  }
  const emptyNow = () => !!S && S.settings.startedEmpty > 0;
  const real = at => at > 1e9; // (not the 0 of a type as it came, nor the little more of one that he has changed in the empty app)
  const forNow = (id, at) => emptyNow() && !real(at) && comesWithApp(id);
  const comesBack = r => !!r && forNow(r.id, r.updatedAt);
  function timeFor(id, ...than) {
    const at = Math.max(...than.map(t => +t || 0));
    return forNow(id, at) ? at + 1 : later(at, S && S.settings.startedEmpty); // (and what he enters there is later than its start, whatever the clock says)
  }
  // The folder in Google Drive with which this device has synced last (31.14). Null: with none yet, or it has been cleared for itself
  // since (`startAnew`): what is here knows nothing of what is there then. (`driveJoined` is saved together with what came from
  // there. A device from before 31.14 tells by the other two.)
  const joinedIn = s => (s.driveJoined !== undefined ? s.driveJoined : (s.driveDataFileId && s.driveFolderId) || null), joined = () => joinedIn(S.settings);
  // From here on this device begins anew: he has cleared it for itself (`cleared`), or a first sync has sorted out what of it counts.
  // `freshSince` is later than everything that is here. Of a copy from before that, which a crash brings back, only what came after it
  // counts (`withSpare`). (Later than the times in the data, whatever the clock says: if that is ahead just then, what he enters next
  // with the right time would pass for older. And later than what the last join of the two copies has left out, `freshJoin`: an older
  // text, that a crash brings back, can hold that still.)
  // But as long as the spare store does not answer (`shut`), nobody knows what it holds. Each time that this device begins anew then is
  // written down in `freshBlind`: a number of its own, the `freshSince` before that (0 at a start that found nothing), and when he has
  // cleared it, what he saw then (`saw`; empty, if nothing of his was there): every entry of his with ANY, because he has cleared it in
  // whatever version, and every deletion with its time. So is what was there as it came with the app: a later version of that is
  // something of his that he has not seen. Of a copy that does not know the number (one that has it was written later) everything counts
  // that he has not seen.
  const blinds = settings => [].concat(settings.freshBlind || []).filter(Array.isArray);
  const blindly = (settings, from, seen) => blinds(settings).concat([[uid(), from, ...(seen ? [seen] : [])]]);
  const ANY = 1e21, saw = () => {
    const seen = ages(S), d = leanDoc(S); SYNC_COLLS.forEach(coll => d[coll].forEach(r => { if (!asItCame(coll, r)) seen.set(coll + ':' + r.id, ANY); }));
    return Object.fromEntries(seen);
  };
  function beyond(...docs) { let at = 0; for (const d of docs) for (const t of [+d.settings.freshSince || 0, ...ages(d).values()]) if (t > at) at = t; return at + 1; }
  function anew(cleared) {
    const { freshSince = 0, sampleUntouched } = S.settings;
    return Object.assign({ freshSince: Math.max(beyond(S), +S.settings.freshJoin || 0) }, shut ? { freshBlind: blindly(S.settings, freshSince, cleared && (sampleUntouched ? {} : saw())) } : {});
  }
  // Mark a record as changed now; any data change also means the sample data is no longer pristine.
  // (Never one without an id, whatever hands it over: the next start would refuse all of his data for it, 31.13, `checkRecords`.)
  const withId = r => { if (typeof r.id !== 'string' || !r.id) r.id = uid(); };
  function touch(rec, was) { if (rec) { withId(rec); rec.updatedAt = timeFor(rec.id, rec.updatedAt, was); } if (S) S.settings.sampleUntouched = false; return rec; }
  // What changes along with a deletion (the markers of a category, a role with that tie type). As long as this device has not synced,
  // something that is as it came gets no time for that: it would pass for something he has entered here (31.14, `newcomer`). On one that
  // has synced it gets one, like every change.
  const follow = rec => { if (rec.updatedAt || joined()) touch(rec); };
  // `was`: the time of the last change of what is removed, when it is no longer in its list
  // `both`: a tie type of which the app holds a second one that he is not shown (31.12, Facts.spareTies): the deletion is marked,
  // so that this second one is not shown in its place now
  // `all`: "Clear everything" took it away. That counts for the Google account he is signed in to, not for another one that he goes over
  // to later (31.14, `newcomer`)
  function tombstone(coll, id, was, both, all) {
    const r = (S[coll] || []).find(x => x.id === id);
    if (forNow(id, (r && r.updatedAt) || was)) { S.settings.sampleUntouched = false; return; }
    S.deleted.push(Object.assign({ coll, id, at: later(was, r && r.updatedAt, goneAt(coll, id)) }, both ? { both } : {}, all ? { all } : {})); S.settings.sampleUntouched = false;
    // A tie type that comes with the app has two ids (31.12), and its deletion counts for both, unless the other one is there as
    // well: a device with an older version would add it anew under that.
    const other = coll === 'linkTypes' && Facts.otherTie(id);
    if (other && !linkType(other)) S.deleted.push({ coll, id: other, at: later(goneAt(coll, other)) });
  }
  // The latest time a document knows of each record: that of its last change or of its deletion.
  function ages(d) {
    const m = new Map(), see = (k, at) => { at = +at || 0; if (!(m.get(k) >= at)) m.set(k, at); };
    SYNC_COLLS.forEach(coll => d[coll].forEach(r => see(coll + ':' + r.id, r.updatedAt)));
    d.deleted.forEach(t => see(t.coll + ':' + t.id, t.at));
    return m;
  }
  // What a change (`patch`) of a record may not set: its id, and an earlier time.
  const fixed = (r, patch) => ({ id: r.id, updatedAt: Math.max(r.updatedAt || 0, (patch && patch.updatedAt) || 0) });
  // A fact, or a place along a journey, has no record of its own: it lives inside its marker, and a marker syncs
  // whole. So its removal is recorded too, as coll 'facts' (26.2), and Sync.mergeDocs takes a removed fact out of
  // whichever copy of the marker wins. A fact that is there again on purpose (an imported backup) gets a later
  // record marked `back`, which cancels the removal.
  const factIdsOf = m => (m.facts || []).flatMap(f => [f.id, ...(f.stops || []).map(s => s.id)]);
  function recordFacts(gone, now) { // gone: ids that were there before; now: Set of the ids that are there
    const last = new Map();
    for (const t of S.deleted) if (t.coll === 'facts' && (!last.has(t.id) || last.get(t.id).at <= t.at)) last.set(t.id, t);
    for (const id of gone) if (!now.has(id)) tombstone('facts', id);
    for (const id of now) { const t = last.get(id); if (t && !t.back) S.deleted.push({ coll: 'facts', id, at: later(t.at), back: true }); }
  }
  function normMove(mv) { return Object.assign({ id: uid(), date: '', lat: null, lng: null, coords: null, label: '', note: '', sourceId: null, page: '' }, mv || {}); }
  function normCitation(c) { return Object.assign({ sourceId: null, page: '', note: '' }, c || {}); }
  function normMarker(m) {
    const out = Object.assign({ id: uid(), name: 'Untitled', kind: 'pin', categoryId: null, color: '', icon: '', summary: '', description: '', sex: '', tellApart: '',
      fields: {}, fieldSources: {}, fieldGrades: {}, start: '', startLabel: '', end: '', endLabel: '', moves: [], sources: '', citations: [], tags: [], photoId: null, photoIds: [],
      pinned: [], undetermined: [], derived: {}, facts: undefined }, m || {});
    out.fieldGrades = out.fieldGrades || {};
    for (const k of Object.keys(out.fieldGrades)) if (!out.fieldGrades[k] || !CONFIDENCE.includes(out.fieldGrades[k].confidence)) delete out.fieldGrades[k];
    out.moves = (out.moves || []).map(normMove);
    if (Array.isArray(out.facts)) out.facts = out.facts.map(normFact); // undefined = not yet converted from version 2
    out.pinned = (out.pinned || []).filter(Boolean); out.undetermined = (out.undetermined || []).filter(Boolean); out.derived = out.derived || {};
    out.citations = (out.citations || []).map(normCitation);
    out.photoIds = (out.photoIds || []).filter(Boolean);
    out.fields = out.fields || {};
    out.fieldSources = out.fieldSources || {};
    for (const k of Object.keys(out.fieldSources)) if (!(k in out.fields) || !out.fieldSources[k] || !out.fieldSources[k].sourceId) delete out.fieldSources[k];
    for (const k of Object.keys(out.fieldGrades)) if (!(k in out.fields)) delete out.fieldGrades[k];
    out.tags = out.tags || [];
    return out;
  }
  function normCategory(c) { const o = Object.assign({ id: uid(), name: 'Category', color: '#4f8cff', icon: '📍', fields: [], defaultKind: 'pin', sourceId: null, factTypeIds: [] }, c || {}); o.fields = o.fields || []; o.factTypeIds = o.factTypeIds || []; return o; }
  function normLinkType(t) { return Object.assign({ id: uid(), name: 'Link', color: '#999999', directed: false, fromLabel: '', toLabel: '', topSide: 'from' }, t || {}); }
  // A date rule on a role (27.1): "this fact's From / Until is not before / not after [a length after or before]
  // the Begins / Ends of whoever is in this role". The length is signed like a time gap's (negative = before).
  // Kept on the fact type only; Relations.roleRels turns the rules into limits on every run.
  function normRule(u) {
    if (!u) return null;
    const n = v => Math.trunc(+v) || 0;
    return { id: u.id || uid(), at: u.at === 'until' ? 'until' : 'from', part: u.part === 'max' ? 'max' : 'min', years: n(u.years), months: n(u.months), days: n(u.days), of: u.of === 'ends' ? 'ends' : 'begins' };
  }
  function normRole(r) {
    const o = Object.assign({ id: uid(), name: 'Other', tieTypeId: null, direction: 'this-to-other' }, r || {});
    if (Array.isArray(o.rules)) o.rules = o.rules.map(normRule).filter(Boolean);
    if (!o.rules || !o.rules.length) delete o.rules; // absent when the role has no date rules
    return o;
  }
  function normFactType(t) {
    const o = Object.assign({ id: uid(), name: 'Fact', hasDate: true, hasEnd: false, place: 'any', roles: [], begins: false, ends: false, details: [], placeFrom: null }, t || {});
    o.roles = (o.roles || []).map(normRole); o.details = o.details || [];
    if (!['any', 'point', 'area', 'route', 'none'].includes(o.place)) o.place = 'any';
    return o;
  }
  function normWhere(w) {
    if (!w || !w.kind) return null;
    if (w.kind === 'point') return (w.lat == null || w.lng == null || w.lat === '' || w.lng === '') ? null : { kind: 'point', lat: +w.lat, lng: +w.lng };
    if (w.kind === 'area' || w.kind === 'route') {
      if (!(w.coords && w.coords.length)) return null;
      const o = { kind: w.kind, coords: w.coords };
      if (w.kind === 'area') {
        if (w.extent && w.extent.length >= 3) o.extent = w.extent;              // largest possible outline
        const rough = (w.rough || []).map(Number).filter(i => Number.isInteger(i) && i >= 0 && i < w.coords.length);
        if (rough.length) o.rough = rough;                                      // indexes of edges that are only guessed
        if (w.extentRough && w.extent) { const er = w.extentRough.map(Number).filter(i => Number.isInteger(i) && i >= 0 && i < w.extent.length); if (er.length) o.extentRough = er; }
      }
      return o;
    }
    if (w.kind === 'marker') return w.markerId ? { kind: 'marker', markerId: w.markerId } : null;
    return null;
  }
  function normFact(f) {
    const o = Object.assign({ id: uid(), typeId: 'ft_note', label: '', date: '', dateMin: '', dateMax: '', dateEnd: '', dateEndMin: '', dateEndMax: '', where: null, placeLabel: '', participants: [], details: {}, note: '', sourceId: null, page: '', confidence: '', reason: '' }, f || {});
    withId(o); o.where = normWhere(o.where);
    if (!CONFIDENCE.includes(o.confidence)) o.confidence = '';
    // a range needs both ends; a lone bound is kept as typed but does not count as a range
    ['date', 'dateEnd'].forEach(k => { if (o[k + 'Min'] && o[k + 'Max'] && Dates.toDays(o[k + 'Min']) != null && Dates.toDays(o[k + 'Max']) != null && Dates.toDays(o[k + 'Min']) > Dates.toDays(o[k + 'Max'])) { const t = o[k + 'Min']; o[k + 'Min'] = o[k + 'Max']; o[k + 'Max'] = t; } });
    // a traveller on a journey may make only part of it: joinAt / leaveAt name a stop (its id); absent = the start / the end
    o.participants = (o.participants || []).filter(p => p && p.roleId && p.markerId).map(p => { const q = { roleId: p.roleId, markerId: p.markerId }; if (p.joinAt) q.joinAt = p.joinAt; if (p.leaveAt) q.leaveAt = p.leaveAt; return q; });
    o.details = o.details || {};
    if (!o.startAt) delete o.startAt; if (!o.endAt) delete o.endAt; // a journey's start and end place (marker ids); absent when not set
    if (Array.isArray(o.stops)) o.stops = o.stops.map(normStop).filter(Boolean); // the places along a journey, in order
    if (!o.stops || !o.stops.length) delete o.stops;
    // a short journey that is part of a longer one names the longer journey's fact; absent when not set
    if (o.partOf && o.partOf.markerId && o.partOf.factId) o.partOf = { markerId: o.partOf.markerId, factId: o.partOf.factId }; else delete o.partOf;
    if (o.noRules) o.noRules = true; else delete o.noRules; // this fact is let off its type's date rules (27.1); absent when not
    // 20.2: the members of the group this fact does not apply to (marker ids); absent when none
    if (Array.isArray(o.except)) o.except = [...new Set(o.except.filter(Boolean))];
    if (!o.except || !o.except.length) delete o.except;
    return o;
  }
  // A place along a journey (fact.stops, in the order travelled). `at` is a marker or a point picked on the map.
  // kind 'stop': the party arrives (date) and leaves (dateEnd); it has the same six date boxes as a fact, and the
  // same calculated ends, so everything that works on a fact's dates works on a stop's. kind 'pass': a place the
  // journey goes by, with no dates and no stay.
  const DATE_KEYS = ['date', 'dateMin', 'dateMax', 'dateEnd', 'dateEndMin', 'dateEndMax'];
  const CALC_KEYS = ['calcMin', 'calcMax', 'calcEndMin', 'calcEndMax', 'calcAt', 'calcEndAt'];
  function normStop(s) {
    if (!s || !s.at) return null;
    const num = v => v != null && v !== '' && !isNaN(+v);
    let at = null;
    if (s.at.kind === 'marker' && s.at.markerId) at = { kind: 'marker', markerId: s.at.markerId };
    else if (s.at.kind === 'point' && num(s.at.lat) && num(s.at.lng)) at = { kind: 'point', lat: +s.at.lat, lng: +s.at.lng };
    if (!at) return null;
    const o = { id: s.id || uid(), kind: s.kind === 'pass' ? 'pass' : 'stop', at, label: s.label || '' };
    if (o.kind === 'stop') {
      for (const k of DATE_KEYS) o[k] = s[k] || '';
      ['date', 'dateEnd'].forEach(k => { if (o[k + 'Min'] && o[k + 'Max'] && Dates.toDays(o[k + 'Min']) != null && Dates.toDays(o[k + 'Max']) != null && Dates.toDays(o[k + 'Min']) > Dates.toDays(o[k + 'Max'])) { const t = o[k + 'Min']; o[k + 'Min'] = o[k + 'Max']; o[k + 'Max'] = t; } });
      for (const k of CALC_KEYS) if (s[k]) o[k] = s[k];
    }
    return o;
  }
  const stopsOf = f => (f.stops || []).filter(s => s.kind === 'stop'); // the places with dates
  function normLink(l) {
    const o = Object.assign({ id: uid(), typeId: null, fromId: null, toId: null, label: '', start: '', end: '', note: '', sourceId: null, page: '', pinned: [], undetermined: [], derived: {} }, l || {});
    o.pinned = (o.pinned || []).filter(Boolean); o.undetermined = (o.undetermined || []).filter(Boolean); o.derived = o.derived || {};
    return o;
  }
  // A date slot: { kind:'marker'|'link', id, slot:'start'|'end'|'move:<moveId>' }
  function normRef(r) { return r && r.kind && r.id && r.slot ? { kind: r.kind, id: r.id, slot: r.slot } : null; }
  // Relation: to = from + (years, months, days). status 'overruled' keeps the record but leaves it out of the maths.
  function normOffset(x) { return x && (x.years || x.months || x.days) ? { years: Math.trunc(+x.years || 0), months: Math.trunc(+x.months || 0), days: Math.trunc(+x.days || 0) } : null; }
  function normRelation(r) {
    const o = Object.assign({ id: uid(), from: null, to: null, part: 'date', years: 0, months: 0, days: 0, min: null, max: null, note: '', sourceId: null, page: '', status: 'active', confidence: '', reason: '' }, r || {});
    // which part of the "to" date the tie sets: the date itself, or one end of its window ('min' = earliest:
    // not before; 'max' = latest: not after)
    if (o.part !== 'min' && o.part !== 'max') o.part = 'date';
    if (!CONFIDENCE.includes(o.confidence)) o.confidence = '';
    o.from = normRef(o.from); o.to = normRef(o.to);
    o.years = Math.trunc(+o.years || 0); o.months = Math.trunc(+o.months || 0); o.days = Math.trunc(+o.days || 0);
    o.min = normOffset(o.min); o.max = normOffset(o.max); // approximate gap: smallest and largest it could be
    if (o.status !== 'overruled') o.status = 'active';
    return o;
  }
  const RELIABILITY = ['high', 'reliable', 'questionable', 'unreliable'];
  const CONFIDENCE = ['high', 'reasonable', 'low', 'none'];
  function normSource(s) { const o = Object.assign({ id: uid(), title: 'Untitled source', author: '', year: '', where: '', isbn: '', notes: '', reliability: '' }, s || {}); if (!RELIABILITY.includes(o.reliability)) o.reliability = ''; return o; }
  function normPhoto(p) {
    const o = Object.assign({ id: uid(), title: '', caption: '', credit: '', date: '', notes: '', citations: [], w: 0, h: 0, bytes: 0, type: '' }, p || {});
    o.citations = (o.citations || []).map(normCitation);
    return o;
  }

  function normalize(obj) {
    const d = Object.assign(blank(), obj || {});
    d.categories = (d.categories || []).map(normCategory);
    d.linkTypes = (d.linkTypes || []).map(normLinkType);
    d.markers = (d.markers || []).map(normMarker);
    d.links = (d.links || []).map(normLink);
    d.factTypes = (d.factTypes || []).map(normFactType);
    d.sources = (d.sources || []).map(normSource);
    d.photos = (d.photos || []).map(normPhoto);
    d.relations = (d.relations || []).map(normRelation);
    delete d.photoData; // image bytes from an export file are handled by Photos.importAll, never kept here
    const cutoff = Date.now() - TOMBSTONE_DAYS * 86400000;
    // (the deletion of a category or type that comes with the app is kept for good, 31.12: once it is forgotten the type is back)
    d.deleted = (d.deleted || []).filter(t => t && t.coll && t.id && (t.at > cutoff || (t.at > 0 && ofTheApp(t.coll + ':' + t.id))));
    d.settings = Object.assign(blank().settings, d.settings || {});
    d.markers.forEach(sortMovesInPlace);
    Facts.ensureSeeds(d, uid);
    if (d.markers.some(m => !Array.isArray(m.facts))) Facts.migrateV2(d);
    d.markers.forEach(m => { m.facts = (m.facts || []).map(normFact); });
    d.version = VERSION;
    cleanReferences(d);
    Facts.derive(d);
    return d;
  }
  // Drop references to missing markers, categories, sources, tie types, fact types and photos.
  function cleanReferences(d) {
    const has = (coll, id) => !id || d[coll].some(r => r.id === id);
    d.categories.forEach(c => { if (!has('sources', c.sourceId)) c.sourceId = null; c.factTypeIds = (c.factTypeIds || []).filter(id => has('factTypes', id)); });
    d.factTypes.forEach(t => t.roles.forEach(r => { if (!has('linkTypes', r.tieTypeId)) r.tieTypeId = null; }));
    d.markers.forEach(m => {
      if (!has('categories', m.categoryId)) m.categoryId = null;
      if (!has('photos', m.photoId)) m.photoId = null;
      m.photoIds = (m.photoIds || []).filter(pid => has('photos', pid));
      m.citations = (m.citations || []).filter(c => !c.sourceId || has('sources', c.sourceId));
      for (const k of Object.keys(m.fieldSources || {})) if (!has('sources', m.fieldSources[k].sourceId)) delete m.fieldSources[k];
      (m.facts || []).forEach(f => {
        if (!has('factTypes', f.typeId)) f.typeId = 'ft_note';
        if (!has('sources', f.sourceId)) f.sourceId = null;
        f.participants = f.participants.filter(p => has('markers', p.markerId) && p.markerId !== m.id);
        if (f.where && f.where.kind === 'marker' && (!has('markers', f.where.markerId) || f.where.markerId === m.id)) f.where = null;
        for (const k of ['startAt', 'endAt']) if (f[k] && (!has('markers', f[k]) || f[k] === m.id)) delete f[k];
        if (f.except) { f.except = f.except.filter(x => has('markers', x) && x !== m.id); if (!f.except.length) delete f.except; }
        if (f.stops) { f.stops = f.stops.filter(s => s.at.kind !== 'marker' || (has('markers', s.at.markerId) && s.at.markerId !== m.id)); if (!f.stops.length) delete f.stops; }
        if (f.partOf) { const lm = d.markers.find(x => x.id === f.partOf.markerId); if (f.partOf.factId === f.id || !lm || !(lm.facts || []).some(x => x.id === f.partOf.factId)) delete f.partOf; } // the longer journey is gone
        const stopIds = new Set(stopsOf(f).map(s => s.id)); // "joins at" / "leaves at" must name a stop that is still there
        f.participants.forEach(p => { for (const k of ['joinAt', 'leaveAt']) if (p[k] && !stopIds.has(p[k])) delete p[k]; });
      });
      const factIds = new Set((m.facts || []).flatMap(f => [f.id, ...stopsOf(f).map(s => s.id)])); // a stop's dates are slots too
      const slotOk = s => { if (!s.startsWith('fact:')) return false; const id = s.slice(5).replace(/:end$/, ''); return factIds.has(id); };
      m.pinned = (m.pinned || []).filter(slotOk); m.undetermined = (m.undetermined || []).filter(slotOk);
      for (const k of Object.keys(m.derived || {})) if (!slotOk(k)) delete m.derived[k];
    });
    d.photos.forEach(p => { p.citations = (p.citations || []).filter(c => !c.sourceId || has('sources', c.sourceId)); });
    const refOk = ref => {
      if (!ref || ref.kind !== 'marker' || !ref.slot.startsWith('fact:')) return false;
      const m = d.markers.find(x => x.id === ref.id); if (!m) return false;
      return !!slotFact(m, ref.slot);
    };
    d.relations = d.relations.filter(r => refOk(r.from) && refOk(r.to) && !(r.from.id === r.to.id && r.from.slot === r.to.slot));
    d.relations.forEach(r => { if (!has('sources', r.sourceId)) r.sourceId = null; });
  }

  // ---------- what is stored (31.5) ----------
  // In memory every record has all of its boxes, and a marker also carries what the app works out from the facts.
  // Neither is written out, to the storage, to Drive or to an exported file: it was most of the data (a route once more
  // for everyone who travels it). `normalize` puts the empty boxes back and Facts.derive works out the rest. Every
  // version since data version 3 does both when it reads a document, so a device that still runs an older one can read
  // this, and this one reads what an older one wrote.
  // So a box that is missing means an EMPTY box, for good: in normMarker, normFact, normStop and normRelation an empty
  // default may never become something else. `keep` names the boxes that are always written: those where a missing one
  // would not come back empty (without `facts` a marker would even be taken for one of version 2, and converted).
  const isEmpty = v => v == null || v === '' || (typeof v === 'object' && !Object.keys(v).length);
  function lean(rec, keep, leave = []) {
    const o = {};
    for (const k of Object.keys(rec)) if (keep.includes(k) || !(leave.includes(k) || isEmpty(rec[k]))) o[k] = rec[k];
    return o;
  }
  function leanFact(f) {
    const o = lean(f, ['id', 'typeId']);
    if (o.stops) o.stops = o.stops.map(s => lean(s, ['id', 'kind', 'at']));
    return o;
  }
  const leanMarker = m => Object.assign(lean(m, ['id', 'name', 'kind'], Facts.WORKED_OUT.marker), { facts: (m.facts || []).map(leanFact) });
  function leanDoc(d) { // shares its parts with `d`: to be written out or cloned, not changed
    const o = Object.assign({}, d, { markers: d.markers.map(leanMarker), relations: d.relations.map(r => lean(r, ['id', 'from', 'to', 'part'])) });
    for (const k of Facts.WORKED_OUT.doc) delete o[k];
    return o;
  }

  // ---------- where it is stored (31.5, 31.7, 31.13) ----------
  // The usual place is localStorage. A browser allows 5,242,880 characters there for all keys together, names included
  // (measured in Chrome, 24 Dec 2026); a write that does not fit changes nothing. The data leaves the last part free for
  // the small things that must always fit: the edit being typed (editor.js), the sign-in (sync.js), the problems log.
  // Every save puts the whole data into a spare store in IndexedDB as well. That has room for far more, but it only answers
  // a moment later, so it is not the usual place. It is there for two things:
  // - Data that does not fit in the usual place is kept there.
  // - A crash or a power cut. A copy in the spare store is on the disk once it is written. localStorage is not: Chrome puts
  //   it on the disk a while after the save (a minute with little data, half an hour and more with much; a reload does not
  //   hurry it). So after a crash the usual place can be from long ago, and with it the note in it about the spare store.
  //   Therefore the note names the copy it speaks of, by its time: a copy the note does not know yet is newer than the note.
  // Every start looks there first (`look`), then decides what to go on with (`decide`), and `load` puts it in place.
  const LIMIT = 5242880, FREE = 500000, ROOM = LIMIT - FREE;
  const SPARE_DB = 'chronomap-spare';  // in it 'data': the copy; 'aside:<time>' and 'text:<time>': data that could not be read at a start and was put aside (31.13)
  const SPARE_KEY = 'chronomap.spare'; // the note: '2' and a time: the usual place is as new as every copy up to then; '1', a time, '/' and another: the copy of the first time is the newest data and does not fit in the usual place, which is as new as every copy up to the second. With '/1' at the end: the usual place has been saved since, and no copy knows that (31.13)
  let used = 0;            // the characters the data takes
  let kept = 'here';       // where the last save went: 'here' (the usual place), 'spare', or 'window' (neither took it: it is only in memory)
  let refused = '';        // the browser's words when the usual place refused for another reason than lack of room
  let notice = '';         // about the start: 'unread' (the spare store did not answer), 'gone' (it should have held something), 'copy' or 'older' (one of the two could not be read, and the other one was taken: as new as the last save, or perhaps not)
  let shut = false;        // the spare store holds (or may hold) something that could not be read at this start: it is left as it is, for the next start
  let found = null;        // what `look` found at the start: the note and the copy, until `load` is done with it
  let plan = null;         // what `decide` made of it
  let stopped = null;      // neither copy could be read (31.13): both texts, and why. Nothing is written as long as this stands, and js/rescue.js shows a page in place of the app
  let held = null;         // while the app starts: what is to be written when that has come to its end (`started`), and the text of the copy
  let lastTaken = 0;       // the time of the last change in the data that was taken, for the notice 'older'
  let going = false;       // he has chosen what to go on with (`settle`), and the page is loaded anew at any moment: a late answer of the spare store is for the next start
  let asides = [];         // what lies in the spare store because it could not be read: [{ at, version, why, size, marks, last, told }]
  let inSpare = false;     // the newest data is in the spare store, or on its way there
  let next = null, job = null, putting = false; // the copy to write next, the run that sees to it, and whether that is the newest data, nowhere else yet
  let refusedOnce = false; // the spare store did not take a copy: the log tells it once, not at every save
  let stamp = 0;           // the time of the last copy; each is later than the one before, even if the clock is set back
  let edits = {};          // the edits in the marker editor that were saved, by name: the time of the last kept copy of each. They go with every copy
  let fromCopy = false;    // this start took the data from the spare store
  let known = '', knownMark = null; // the text in the usual place as this window last read or wrote it, and what tells it from any other text (worked out when it is needed)

  const readKey = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  function setNote(kind, time, upTo = note().upTo, more = false) { // (no room even for that: without a note the next start takes the copy for newer, and joins the two)
    const text = kind + time + (kind === '1' || more ? '/' + upTo : '') + (more ? '/1' : '');
    try { localStorage.setItem(SPARE_KEY, text); } catch (e) { try { localStorage.removeItem(SPARE_KEY); } catch (e2) { /* no storage at all */ } }
  }
  const note = () => {
    const k = readKey(SPARE_KEY) || '', [time, before, more] = k.slice(1).split('/').map(t => +t || 0);
    return { kind: k[0], time, upTo: (k[0] === '2' ? time : before) || 0, more: !!more, raw: k };
  };
  const markOf = text => { let n = 0; for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) | 0; return text.length + ':' + n; };
  const timeOf = rec => (rec && +rec.at) || 0;
  const editsIn = rec => (rec && (rec.edits || { '': rec.edited || 0 })) || {}; // (a copy from before 31.7 knows only the time of the last one; its edits have no name)
  // One operation on the spare store (or a list of them, all or nothing), each on a connection of its own (Android closes one that is left open).
  function spareDo(mode, fn) {
    return new Promise((res, rej) => {
      const r = indexedDB.open(SPARE_DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('data');
      r.onerror = () => rej(r.error);
      r.onsuccess = () => {
        const db = r.result;
        try {
          const t = db.transaction('data', mode, { durability: 'strict' }), q = fn(t.objectStore('data'));
          t.oncomplete = () => { db.close(); res(Array.isArray(q) ? q.map(r => r.result) : q.result); };
          t.onabort = () => { db.close(); rej(t.error || new Error('stopped')); }; // (every failure ends here)
        } catch (e) { db.close(); rej(e); }
      };
    });
  }
  // But not for ever. (Counted in steps: when the tablet slept in between, the store may answer before time is called.)
  const within = (asked, ms) => new Promise((res, rej) => {
    let steps = ms / 500;
    const clock = setInterval(() => { if (--steps <= 0) { clearInterval(clock); rej(new Error('no answer')); } }, 500);
    asked.then(res, rej).then(() => clearInterval(clock));
  });
  // Start-up. The spare store is asked while the other scripts are still being read, so that nobody has to wait for it.
  // The app starts when it has answered (`ready`). If that takes too long, or ends in an error twice, it starts from what
  // the usual place holds, and the spare store is `shut`: nothing is written there, and no picture is deleted for having no
  // record (js/photos.js). He is told at once when the note says that it holds the newest data; otherwise when its answer
  // comes and says so. After an error it is asked again every ten seconds: a full disk or a busy tablet can pass.
  // (Nothing is written here, the note neither: what the two hold is not known yet, 31.13.)
  function look() {
    const n = note();
    const ask = () => spareDo('readonly', s => [s.get('data'), s.getAll(IDBKeyRange.bound('aside:', 'aside;'))]), later = ms => new Promise(res => setTimeout(res, ms)).then(ask);
    const take = ([rec, list]) => {
      asides = list; found = Object.assign({}, n, { rec });
      stamp = Math.max(n.time, timeOf(rec)); edits = Object.assign(editsIn(rec), edits); // (from every copy, not only the newest: they have to outlive this start, too)
    };
    const asked = ask().catch(() => later(1000));
    return within(asked, n.kind === '1' ? 10000 : 3000).then(take, e => {
      shut = true; found = Object.assign({}, n, { silent: true });
      if (n.kind === '1') notice = 'unread';
      Log.add('warn', `the spare store${n.kind === '1' ? ' with the last changes' : ''} could not be read: ${(e && e.message) || e}`);
      const answered = got => {
        if (found || (stopped && !stopped.begun)) { // the start has not got that far yet, or it stopped for want of this answer (js/rescue.js then begins it anew)
          shut = false; notice = ''; take(got);
          if (stopped) { stopped.answered = true; went(kept); }
          return;
        }
        if (going) return;
        const rec = got[0]; asides = got[1];
        if (timeOf(rec) > n.upTo) notice = 'unread';
        else if (n.kind !== '1') { shut = false; stamp = Math.max(n.time, timeOf(rec)); edits = Object.assign(editsIn(rec), edits); }
        if (stillEmpty() || (kept === 'window' && !shut)) save(); else went(kept);
      };
      const again = () => { later(10000).then(answered, again); };
      asked.then(answered, again);
    });
  }
  const looked = look();
  const ready = fn => { looked.then(weigh).then(fn); };
  // What the usual place held (`d`, read from `text`) and what the spare store held (`s`, read from `late`), put together. What comes of
  // it knows of every new beginning that one of the two knew (`freshBlind`), and is from after them (`freshSince`): otherwise a second
  // crash, that brings back the same older text once more, would make that pass for the later one. And should the older copy itself be
  // there once more (the spare store has not taken this), nothing of that counts: all of it has been looked at here. (`freshJoin`: later
  // than everything in both, also what is left out here.)
  function withSpare(d, text, s, late) {
    const [x, y] = [d, s].map(o => blinds(o.settings)), all = x.concat(y.filter(n => !x.some(m => m[0] === n[0])));
    const since = Math.max(d.settings.freshSince || 0, s.settings.freshSince || 0), from = beyond(d, s), both = joinTwo(d, text, s, late);
    Object.assign(both.settings, { freshJoin: from }, all.length ? { freshBlind: all.map(n => [n[0], from]), freshSince: since } : {});
    return both;
  }
  function joinTwo(d, text, s, late) {
    const allViews = (x, y) => x.settings.networkViews.concat(y.settings.networkViews.filter(v => !x.settings.networkViews.some(w => w.name === v.name)));
    // One of the two is from before he cleared this device for itself, or from before its first sync with the folder in Drive (31.14,
    // `anew`). The other one knows what became of all that was here then: of the older one only what came after that counts.
    // Unless this device has begun anew while the spare store did not answer, and the copy does not know of that yet (`freshBlind`). Then
    // the usual place is the later one, whatever the clocks said, and of the copy counts what he has not seen. (And if the copy is from
    // before the last new beginning that both could know of, only what came after that: of several such times the first one tells which
    // that was.) If he has cleared his own data meanwhile, the copy can only add to what is here now. Nothing of what he saw then comes
    // back, in whatever version; the rest comes in like what a new device brings (`newcomer`), and without its deletions. So what has
    // come out of Drive since stays as it is there. If nothing of his was there when he cleared it, the copy counts as always, but for a
    // "Clear everything" on all devices (`undone`): he has been told since that what is in Drive stays, and may have seen it come back.
    // (Not with an app that he has started empty, 31.13: that knows nothing of his data, and all of that counts, however old it is.)
    const a = d.settings.freshSince || 0, b = s.settings.freshSince || 0, knows = new Set(blinds(s.settings).map(x => x[0]));
    const unknown = blinds(d.settings).filter(x => !knows.has(x[0])), blind = unknown.length > 0, from = blind ? unknown[0][1] : 0, seen = new Map();
    unknown.forEach(x => Object.entries(x[2] || {}).forEach(([k, at]) => { if (!(seen.get(k) >= at)) seen.set(k, at); }));
    const undone = !seen.size && unknown.some(x => x[2]) && s.deleted.some(t => t.all);
    // (Nothing of his in the usual place: then the copy counts. If there is nothing of his in that either, the one that he has cleared last.)
    if (blind && b >= from && !seen.size && !undone && d.settings.sampleUntouched) return a > b && s.settings.sampleUntouched && !s.deleted.length ? Object.assign({}, d) : s;
    if ((blind || a !== b) && ![d, s].some(x => +x.settings.startedEmpty)) {
      const [now, was] = blind || a > b ? [d, s] : [s, d], at = !blind ? Math.max(a, b) : b < from ? from : -1;
      const counts = (coll, id, time = 0) => time > at && !(seen.get(coll + ':' + id) >= time);
      let rest = Object.assign({}, was, Object.fromEntries(SYNC_COLLS.map(coll => [coll, was[coll].filter(r => counts(coll, r.id, r.updatedAt))])));
      if (seen.size) rest = Object.assign(newcomer(leanDoc(rest), leanDoc(now)), { deleted: [], settings: was.settings }); else rest.deleted = was.deleted.filter(t => counts(t.coll, t.id, t.at) && !(undone && (t.all || (was[t.coll] || []).some(r => r.id === t.id))));
      if (undone) TYPES.forEach(coll => { rest[coll] = rest[coll].filter(r => !asItCame(coll, r)); }); // (as that clearing has left them, with a new time)
      if ((was.settings.sampleUntouched && !was.deleted.length) || !(rest.deleted.length || SYNC_COLLS.some(coll => rest[coll].length))) return Object.assign({}, now); // (not `d` itself: nothing is missing, `decide`)
      const both = together(now, rest, true); // (before the settings change: they say which of the two has synced)
      const settings = Object.assign(now.settings, { sampleUntouched: false, driveJoined: joinedIn(now.settings) || (at < 0 && !seen.size ? joinedIn(was.settings) : null), networkViews: allViews(now, was) });
      return normalize(Object.assign(both, { settings }));
    }
    // As a rule nothing has been saved in the usual place since: the spare store simply holds the newer data.
    if (d.settings.sampleUntouched || late.after === markOf(text)) return s;
    // Nothing of his in the copy, because he started with an empty app on the page of js/rescue.js, and a crash since that brought
    // back an older text of his: then that is what he has.
    if (s.settings.sampleUntouched && !s.deleted.length) return d;
    // Otherwise (a crash that left an older text there, a second window, a version without a spare store in between) both
    // may have changes: joined as a sync does; an older text changes nothing that way. Settings carry no time: they come
    // from the usual place if it holds a change that the copy does not know, with the saved Network views of both. (And this device has
    // synced if one of the two says so: that text can be from before the first sign-in. If they name different folders, it is that of the
    // copy, which `together` takes whole: with a "Clear everything" in it, that must not count in the other one.)
    const copy = ages(s), older = [...ages(d)].every(([k, at]) => copy.get(k) >= at);
    const both = together(s, d, true), settings = older ? s.settings : Object.assign(d.settings, { networkViews: allViews(d, s), driveJoined: joinedIn(s.settings) || joinedIn(d.settings) });
    return normalize(Object.assign(both, { settings }));
  }

  // Two documents of this device put together, as a sync does it. If only one of them has synced with the folder in Drive, or both with
  // different ones, what counts of the other one is what a first sync would let in (31.14, `newcomer`).
  function together(x, y, firstWins) {
    const a = joinedIn(x.settings), b = joinedIn(y.settings), X = leanDoc(x), Y = leanDoc(y);
    return Sync.mergeDocs(a || !b ? X : newcomer(X, Y), !a || a === b ? Y : newcomer(Y, X, !!b), firstWins);
  }

  // ---------- what can be read at the start (31.13) ----------
  // Until 31.13 data that could not be read was taken for no data: the sample data went over both copies, and every picture
  // was deleted. Now nothing is written before it is known what the two hold, and what cannot be read is never written over:
  // it stays where it is, or is put aside in the spare store first.
  // A text counts as a whole. One record that makes no sense, and it cannot be read: leaving that record out would take it out
  // of everything that points to it as well (cleanReferences), the next save would make that final, and a sync would carry it
  // to the other device.
  function readDoc(text, upTo = Infinity) {
    const o = JSON.parse(text);
    if (o && o.version > upTo) throw Object.assign(new Error('it is from a newer version of the app'), { newer: true });
    if (!o || !Array.isArray(o.markers)) throw new Error('this is no Chrono Map data');
    checkRecords(o);
    const d = normalize(o), views = d.settings.networkViews || [];
    // (What `normalize` lets pass, and every start trips over. What only some starts trip over is left to `giveUp`.)
    if (!Array.isArray(views) || views.some(v => !v)) throw new Error('the saved Network views make no sense');
    d.settings.networkViews = views;
    return d;
  }
  // An entry that is nothing, or has lost its id or what it is about: `normalize` would drop it, or make a new, empty one of it
  // and take out whatever points to the old one. The app never writes such a thing: `normalize` and its parts see to that at
  // every change. (A list that is not there at all is from a version that did not know such records yet.)
  function checkRecords(o) {
    const thing = r => !!r && typeof r === 'object', has = (r, ...keys) => thing(r) && keys.every(k => typeof r[k] === 'string' && !!r[k]), rec = r => has(r, 'id'), end = e => has(e, 'kind', 'id', 'slot');
    const all = (what, list, ok) => { if (list !== undefined && !(Array.isArray(list) && list.every(ok))) throw new Error('an entry among the ' + what + ' makes no sense'); };
    SYNC_COLLS.forEach(k => all(k, o[k], rec));
    all('deletions', o.deleted, thing); all('time gaps', o.relations, r => end(r.from) && end(r.to));
    if (o.markers.some(m => m.name !== undefined && typeof m.name !== 'string')) throw new Error('the name of a marker is no text');
    o.markers.forEach(m => { all('facts', m.facts, rec); (m.facts || []).forEach(f => { all('stops', f.stops, s => rec(s) && !!normStop(s)); all('participants', f.participants, p => has(p, 'roleId', 'markerId')); }); });
  }
  // Would the next start read this? Asked of what comes in from elsewhere (a sync, an import), before it is put in place.
  const sound = d => { try { checkRecords(d); return true; } catch (e) { return false; } };
  // Why not, for the log and for a repair. (Not in the words of JSON.parse: they quote a piece of the text, and the log holds none of his data.)
  const reason = e => (e instanceof SyntaxError ? 'it is damaged or cut off' : `${(e && e.message) || e}${e && e.stack ? ' |' + String(e.stack).split('\n').slice(1, 3).map(s => ' ' + s.trim()).join('') : ''}`);
  // What to go on with: `f` is what `look` found. Answers { text, rec } and
  // - d: the data. `took`: it comes from the spare store, alone or joined with the usual place. `tell`: the notice for it.
  //   `aside`: what could not be read and has to be put aside before anything is written;
  // - or `stop`: nothing can be read, or nothing is there although there was something;
  // - or neither: the very first start (or nobody knows, because the spare store does not answer: the next start sorts that out).
  // (The sample data as it came is not his, nor is an app that he has started empty: neither is ever a reason to pass over something
  // that cannot be read. `sampleUntouched` stands for both.)
  function decide(f) {
    const { rec = null, kind, time, upTo, more, raw, silent } = f || { time: 0, upTo: 0, raw: '' }, text = readKey(KEY) || '';
    const newer = timeOf(rec) > upTo, p = { text, rec, kind, upTo, silent: !!silent, gone: kind === '1' && !silent && timeOf(rec) < time };
    let d = null, s = null, why = '', whyCopy = '';
    if (text) try { d = readDoc(text); } catch (e) { why = reason(e); }
    if (d && !newer) return Object.assign(p, { d }); // (the ordinary start: the copy is not even read)
    if (rec) try { s = readDoc(rec.text); } catch (e) { whyCopy = reason(e); }
    if (d && s) try {
      const careful = d.settings.driveCareful || s.settings.driveCareful, since = emptySince(d, s), both = withSpare(d, text, s, rec);
      if (careful) both.settings.driveCareful = true; // (whichever of the two knows of it: only a sync that comes through lifts it)
      if (since && rec.after !== markOf(text)) both.settings.startedEmpty = since; // (otherwise the copy simply holds what came after the text: its own mark is right)
      return Object.assign(p, { d: both, took: true }, both === d ? { tell: 'older' } : {});
    } catch (e) { s = null; whyCopy = reason(e); }
    const his = x => !!x && !x.settings.sampleUntouched, copyText = String((rec && rec.text) || '');
    if (his(d)) return Object.assign(p, { d, tell: 'older', aside: { spare: copyText, whyCopy } });
    // Is the copy as new as what was saved last? The note says so; without one only if the usual place is empty as well.
    const level = timeOf(rec) >= time && !more && (!!raw || !text);
    if (!d && s && (level || his(s))) return Object.assign(p, { d: s, took: true, bad: why || 'it is empty',
      aside: !text || copyText.startsWith(text) || rec.after === markOf(text) ? null : { usual: text, why }, // (null: the copy has it all)
      tell: !level ? 'older' : text || kind !== '1' ? 'copy' : '' }); // ('': the data does not fit in the usual place, so that is empty since `dropUsual`)
    if (!text && !raw && !rec && !asides.length) return p;
    return Object.assign(p, { stop: { usual: d ? '' : text, spare: s ? '' : copyText, why, whyCopy, newer, silent: p.silent } });
  }
  // The second step: put aside what `decide` says. If that does not work, a copy in the spare store can stay where it is, and
  // nothing is written there then (`shut`). For a text in the usual place there is no such way: he has to say (js/rescue.js).
  async function weigh() {
    try {
      plan = decide(found);
      if (plan.aside) try { await putAside(plan.aside, plan.tell === 'older' ? plan.d : null); }
      catch (e) { if (plan.took) plan.stop = Object.assign({ copy: plan.d, full: reason(e) }, plan.aside); else { shut = true; plan.full = reason(e); } }
    } catch (e) { plan = { text: readKey(KEY) || '', stop: { usual: readKey(KEY) || '', spare: (found && found.rec && found.rec.text) || '', why: reason(e) } }; }
  }
  // Put what could not be read into the spare store, beside the copy, to stay there until he removes it (Library → Backup).
  // Two entries, so that a start reads only the small one. `instead`: what is shown in its place, when he has to be told so.
  async function putAside({ why, whyCopy = '', usual = '', spare = '', begun = false, bare = false }, instead) {
    if (spare === usual) spare = '';
    const marks = [usual, spare].filter(Boolean).map(markOf);
    if (marks.every(m => asides.some(a => a.marks.includes(m)))) return; // (nothing there; or it lies there already: a crash came just after this)
    const at = Math.max(Date.now(), ...asides.map(a => a.at + 1));
    const a = { at, version: window.ChronoVersion || '', why: [why, whyCopy].filter(Boolean).join(' / '), size: usual.length + spare.length, marks, last: instead ? summary(instead).last : 0, told: !instead };
    if (begun) a.begun = true; // (it can be read, but the app did not come up with it: `giveUp`)
    if (bare) a.bare = true; // (the app goes on without the settings in it: `takeIn` brings them back)
    await within(spareDo('readwrite', s => [s.put(a, 'aside:' + at), s.put({ usual, spare }, 'text:' + at)]), 8000);
    asides = asides.concat(a);
    Log.add('warn', `data that could not be read was put aside (${Math.round(a.size / 1024)} KB)`);
  }
  // An unreadable text that nobody needs any more: the data does not fit there, so no save would replace it.
  function dropUsual(text) { if (text && readKey(KEY) === text) { try { localStorage.removeItem(KEY); } catch (e) { return; } known = ''; knownMark = null; } }
  // The last step of the start. Answers false when there is nothing to go on with: then js/rescue.js takes the place of the app.
  // `hold` (js/app.js): nothing is written until the start has come to its end (`started`). A later step can still trip over something in
  // the data (`giveUp`), and then both copies have to be as they were.
  // (Called again, by the tests: the document that they have put in the usual place.)
  function load(hold) {
    const p = plan || decide(null), { rec } = p; plan = found = held = null;
    const atEnd = write => { if (hold) held = { write, save: false, bad: !!p.bad, copy: rec && (p.took || !p.aside) ? rec.text : '' }; else write(); };
    known = p.text; knownMark = null; used = known.length; fromCopy = !!p.took; stopped = null;
    if (p.stop) { stopAt(p.text, p.stop); return false; }
    if (!p.d) { // the first start
      S = normalize(SampleData.create());
      S.settings.sampleUntouched = true;
      if (p.silent) Object.assign(S.settings, { driveCareful: true, freshBlind: blindly(S.settings, 0) }); // (as long as the spare store has not answered, nobody knows whether it is)
      atEnd(p.silent ? () => {} : save);
      return true;
    }
    S = p.d;
    // (The spare store has answered, so what it held then has been seen now: of a copy from before that nothing counts any more.)
    if (!shut && S.settings.freshBlind) S.settings.freshBlind = blinds(S.settings).map(x => [x[0], Math.max(+x[1] || 0, S.settings.freshSince || 0)]);
    if (p.gone) notice = 'gone'; // (the newest data never arrived in the spare store)
    if (p.took) {
      if (p.kind === '1') kept = 'spare';
      const size = `(${Math.round(rec.text.length / 1024)} KB)`;
      if (p.bad && p.tell) Log.add('warn', `the data in the usual place could not be read: ${p.bad}. Took the copy in the spare store ${size}, ${p.tell === 'older' ? 'which may be older' : 'which is as new'}`);
      else if (p.tell) Log.add('warn', 'the spare store holds nothing of his; went on with the data in the usual place, which is from before that and may be older');
      else Log.add('info', `${p.kind !== '1' ? 'the storage was behind, as after a crash or a power cut: ' : ''}took the last changes from the spare store ${size}`);
    }
    const over = p.aside && !p.took && !shut; // (the unreadable copy lies aside now, and a good one takes its place)
    if (p.aside && !p.took) Log.add('warn', `the copy in the spare store is newer, but could not be read: ${p.aside.whyCopy}${over ? '' : '; it stays there, because it could not be put aside: ' + p.full}`);
    if (p.tell || p.aside || asides.length) S.settings.driveCareful = true; // (not only once: after a crash the settings can be those from before)
    const ended = stillEmpty();
    const untold = asides.filter(a => !a.told); // (he has not pressed OK yet, maybe since an earlier start)
    notice = p.tell && !(p.tell === 'copy' && (untold.length || S.settings.sampleUntouched || S.settings.startedEmpty)) ? p.tell : notice || (untold.length ? 'older' : ''); // ("nothing is missing" would not be true then)
    if (notice === 'older') lastTaken = p.tell === 'older' ? summary(S).last : Math.max(...untold.map(a => a.last));
    atEnd(() => {
      if (p.took || over) inSpare = true;
      if (p.took) setNote('1', timeOf(rec), p.bad ? 0 : p.upTo);
      else if (p.gone) setNote('2', p.upTo); // (and no more than that: another window may be writing it at this moment)
      if (p.took || over || ended || used > ROOM * 0.8) save(true); // it may fit now: a version before 31.5 stored several times as much
      if (p.bad) dropUsual(p.text);
    });
    return true;
  }
  // The start has come to its end: now what it had to write is written.
  function started() { const h = held; if (!h) return; held = null; h.write(); if (h.save) save(); went(kept); }
  // Nothing is written from here on: an empty document stands in memory, with his settings if they can still be told.
  function stopAt(text, st) {
    const [a, b] = st.newer || !st.usual ? [st.spare, text] : [text, st.spare]; // (the settings of the newer one, if they can still be read)
    const sets = [a, b].map(settingsIn).filter(Boolean), his = sets.find(s => !s.sampleUntouched) || null; // (where nothing is his, they only tell how the screen is set)
    stopped = Object.assign({ text, note: note().raw, settings: his }, st);
    S = blank(); Object.assign(S.settings, his || sets[0] || (/"eink":true/.test(text + st.spare) ? { eink: true } : {}), { driveSync: false });
    if (st.begun) Log.add('error', `the app does not come up with the data, and nothing was changed: ${st.why}`);
    else Log.add('error', `the data could not be read, and nothing was changed. Usual place: ${st.why || (text ? 'can be read' + (st.copy ? '' : ', but there is nothing of his in it') : 'empty')}; spare store: ${st.silent ? 'no answer yet' : st.whyCopy || (st.copy ? 'can be read' : 'empty')}${st.full ? '; what cannot be read could not be put aside: ' + st.full : ''}`);
  }
  // The data can be read, but the app does not come up with it: a later step of the start trips over something in it, one odd
  // point in a drawn border for instance (js/app.js, `init`), or the fault is in the app itself. Answers false when nothing of his
  // is here. `copy`: what the other one of the two places holds, when that is not the same; the app may open with it. (Which one he
  // would miss less, nobody can tell: he is asked.)
  // `empty`: he has started with an empty app after that, and it does not come up either. His own lies aside.
  function giveUp(e) {
    const empty = !!S && !!S.settings.sampleUntouched, h = held;
    if (stopped || !S || (empty && !asides.length)) return false;
    const text = readKey(KEY) || '', his = t => { try { const d = readDoc(t); return d.settings.sampleUntouched ? null : d; } catch (x) { return null; } };
    let usual = empty ? '' : text, spare = '', copy = null; held = null;
    if (empty) { /* what is his lies aside */ }
    else if (!h) spare = fromCopy ? JSON.stringify(leanDoc(S)) : ''; // (it was all written: the usual place is as new, or it does not fit there)
    else if (fromCopy) { spare = h.copy; copy = h.bad || spare === text ? null : his(text); if (!copy) usual = ''; } // (what cannot be read lies aside already)
    else if (h.copy && h.copy !== text) { copy = his(h.copy); if (copy) spare = h.copy; }
    stopAt(text, { why: reason(e), begun: true, empty, usual, spare, copy, newer: fromCopy });
    return true;
  }
  // The settings in such a text, as far as they can still be told: if not all of them, each one that makes sense by itself.
  function settingsIn(text) {
    try {
      const s = JSON.parse(text).settings, ok = one => { try { return !!readDoc(JSON.stringify({ version: VERSION, markers: [], settings: one })); } catch (e) { return false; } };
      return !s || typeof s !== 'object' ? null : ok(s) ? s : Object.fromEntries(Object.entries(s).filter(([k, v]) => ok({ [k]: v })));
    } catch (e) { return null; }
  }

  // ---------- going on after that (31.13: js/rescue.js, and Library → Backup) ----------
  // The settings that may go along with a document: not those that belong to one device.
  const portable = s => Object.fromEntries(Object.entries(s || {}).filter(([k]) => !/^(eink|basemapBeforeEink|drive|startedEmpty|sampleUntouched|fresh)/.test(k)));
  // An app without anything of his, but with the categories and tie types of a first start, or he could hardly enter anything. (Not the
  // sample data itself: its markers would be among his own when those are back, here and in Drive.) A tie type that has two ids (31.12)
  // gets the one that his own data has, as far as its text tells: what he changes in the app's fact types there goes by that id too.
  function emptyDoc() {
    const { categories = [], linkTypes = [] } = SampleData.create(), there = stopped ? `${stopped.text} ${stopped.spare}` : JSON.stringify(S.linkTypes), has = id => there.includes(`"${id}"`);
    for (const t of linkTypes) { const other = Facts.otherTie(t.id); if (other && has(other) && !has(t.id)) t.id = other; }
    return { version: VERSION, markers: [], categories, linkTypes };
  }
  // `startedEmpty` is the time at which he started with that: his own data is not on the screen, and the line above the tabs says so
  // (js/room.js). It ends by itself: when nothing lies aside any more that could come back, and when his own data is here again, that
  // is, markers that he has not entered here (`came`: out of Drive, from a file, or from an older text that a crash has brought back;
  // or some from before that time, whatever has brought them).
  // His last changes may still be missing then: the notice 'older' says so (`back`). As long as the spare store does not answer,
  // nobody knows whether anything lies aside: the time is negative until that is known.
  function stillEmpty(came) {
    const mark = +S.settings.startedEmpty, since = Math.abs(mark); if (!mark) return false;
    const back = came || mark < 0 || S.markers.some(m => !(m.updatedAt >= since));
    if (shut) { if (back) S.settings.startedEmpty = -since; return false; }
    if (asides.length && !back) return false;
    S.settings.startedEmpty = 0;
    if (!asides.length) { if (!back) S.settings.driveJoined = null; return true; } // (what is on the screen is his data from now on. It has not come from Drive, so the next sync counts as its first: 31.14)
    let last = 0; for (const at of ages(S).values()) if (at < since && at > last && real(at)) last = at;
    tell(true, last);
    notice = 'older'; lastTaken = last;
    return true;
  }
  // The same for two documents that are put together at the start: his data is back if it is in one of them.
  function emptySince(...two) {
    const at = two.map(x => +x.settings.startedEmpty || 0); if (!at.some(t => t)) return 0;
    const came = at.some((t, i) => t < 0 || (!t && !two[i].settings.sampleUntouched && two[i].markers.some(m => !two[1 - i].markers.some(x => x.id === m.id))));
    return Math.min(...at.filter(t => t).map(Math.abs)) * (came ? -1 : 1);
  }
  // Data of his is on the screen (`back`), and what lies aside may hold later changes: the notice 'older' says so at every start until he
  // presses OK. Or it is an app that he has started empty: then the line for that says it all.
  const tell = (back, last) => Promise.all(asides.map(a => { Object.assign(a, back ? { told: false, back, last } : { told: true }); return keepAside(a); }));
  const keepAside = a => spareDo('readwrite', s => { const q = s.get('aside:' + a.at); q.onsuccess = () => { if (q.result) s.put(a, 'aside:' + a.at); }; return q; }).catch(() => {}); // (another window may have removed it)
  // In another window his own data is back, while this one still shows the empty app: its next save would write over that.
  // (js/app.js opens the app again then. `e`: what the browser tells of a change in the usual place. When the data does not fit there, only the note changes.)
  const backElsewhere = e => !stopped && emptyNow() && !!e.newValue && (e.key === KEY ? !/"startedEmpty":[1-9]/.test(e.newValue) : e.key === SPARE_KEY && e.newValue[0] === '1');
  // No update of the app can read this: it is damaged itself.
  const damaged = a => !a.begun && !a.why.replace(/it is damaged or cut off( \/ )?/g, '');
  // What a document holds, to ask him about it: the number of markers, and the time of the last change in it.
  function summary(d) { let last = 0; for (const at of ages(d).values()) if (at > last && real(at)) last = at; return { markers: d.markers.length, last }; }
  // A file with data that could not be read, both texts as they are. (`markers` is no list on purpose: a version that does not
  // know such a file refuses it then, instead of taking it for an empty backup.)
  const unreadFile = ({ usual, spare, why, whyCopy, begun = false }) => ({ notRead: 1, begun, version: window.ChronoVersion || '', at: Date.now(), why: [why, whyCopy].filter(Boolean).join(' / '), markers: 'see usual and spare', usual, spare: spare === usual ? '' : spare });
  // Such texts read again, by a version that perhaps can: { doc, rest }. What was in both places is joined, as at a start; `rest`
  // is the one that still cannot be read, when the other one can.
  function readAgain({ usual, spare }) {
    let d = null, s = null, err = null, rest = '';
    for (const [text, set] of [[usual, x => { d = x; }], [spare, x => { s = x; }]]) if (text) try { set(readDoc(text)); } catch (e) { err = err || e; rest = text; }
    if (!d && !s) throw err || new Error('there is nothing in it');
    return { doc: d && s ? withSpare(d, usual, s, {}) : d || s, rest };
  }
  // The file in Drive, in the form that Sync.mergeDocs takes. If its `version` is higher than VERSION, it is not for this version of
  // the app, even if it looks as if it could be read: what this one does not know would be missing when it writes the file again
  // (31.15). So a layout that older versions must not write gets a higher VERSION.
  const readShared = text => leanDoc(readDoc(text, VERSION));
  // A file he has chosen: a backup, or one with data that could not be read.
  function readFile(text) {
    let o; try { o = JSON.parse(text); } catch (e) { throw new Error('this file is damaged or cut off, or it is no Chrono Map file'); }
    if (!o || !(o.notRead || Array.isArray(o.markers))) throw new Error('this is no Chrono Map file');
    const photos = Array.isArray(o.photoData) ? o.photoData : [];
    try { return Object.assign(o.notRead ? readAgain(o) : { doc: readDoc(text), rest: '' }, { photos }); }
    catch (e) { Log.add('warn', 'the file could not be read: ' + reason(e)); throw new Error(o.notRead ? 'this version of the app cannot read what is in that file either' : 'there is something in this file that this version of the app cannot make sense of'); }
  }
  // The start has stopped, and he has chosen what to go on with: `doc`. What could not be read is put aside first; if that does
  // not work, nothing happens (the error says `aside`), unless he has it in a file (`inFile`). The records keep their own times,
  // so a later sync brings what is newer in Drive. Afterwards the page is loaded anew. False: another window has settled it, or
  // the spare store has answered after all; that too is for a new start.
  // `how`: 'copy' (the one that can be read, or the other one of two when the app did not come up), 'drive' (with the account, `user`), 'file' or 'empty'.
  async function settle(doc, { how, user, inFile }) {
    const st = stopped, empty = S, same = () => stopped === st && !st.answered && (readKey(KEY) || '') === st.text && note().raw === st.note;
    if (!same()) return false;
    // His own settings, if they can still be told; otherwise those in his file, but not what belongs to the device it came from.
    const theirs = how === 'file' ? portable(doc.settings) : {};
    const make = own => {
      const d = normalize(Object.assign({}, doc));
      if (how !== 'copy') d.settings = Object.assign(blank().settings, 'eink' in empty.settings ? { eink: empty.settings.eink } : {}, own, { sampleUntouched: how === 'empty' });
      if (how === 'drive') Object.assign(d.settings, { driveSync: true, driveUser: user || '' });
      // Sync waits for him to sign in when he has started empty, and when the app did not come up with his data: the same is most
      // likely in Drive, and the next sync would bring it back.
      if (how === 'empty' || (how !== 'drive' && st.begun)) d.settings.driveSync = false;
      d.settings.driveCareful = true;
      return readDoc(JSON.stringify(leanDoc(d))); // (as the next start will read it)
    };
    // (When the app did not come up, it may be a setting that it trips over: then only the simple ones, his Network views and what he
    // has not seen (`freshBlind`) go with him, and with an empty app none, so that this opens if anything does. `takeIn` brings them back.)
    const own = !st.begun ? st.settings : how === 'empty' ? {} : Object.fromEntries(Object.entries(st.settings || {}).filter(([k, v]) => typeof v !== 'object' || k === 'networkViews' || k === 'freshBlind'));
    let d; try { d = make(Object.assign({}, theirs, own)); } catch (e) { d = make({}); }
    if (!inFile) try { await putAside(Object.assign({ bare: !!st.begun || !st.settings }, st)); } catch (e) { throw Object.assign(new Error(reason(e)), { aside: true }); }
    if (how !== 'copy') d.settings.startedEmpty = how === 'empty' ? Date.now() : (how === 'file' && Math.max(0, +(doc.settings || {}).startedEmpty)) || 0; // (the file may have been made in an app that he had started empty)
    await within(tell(!(d.settings.startedEmpty > 0), summary(d).last), 8000).catch(() => {});
    if (!same()) return false;
    const unsure = shut; // (the spare store has not answered, so what it holds is not known: the next start looks, and joins it)
    if (unsure) d.settings.freshBlind = blindly(d.settings, d.settings.freshSince || 0); // (`anew`)
    S = d; stopped = null; inSpare = true; going = true;
    save();
    const where = await settled();
    if (where === 'window') { // no room anywhere: everything is as it was
      stopped = st; S = empty; kept = 'here'; going = false;
      try { localStorage.setItem(SPARE_KEY, st.note); } catch (e) { /* it only says less then */ }
      throw new Error('there is no room for it on this device');
    }
    if (job) await job; // (the page goes next, and the copy should be written by then)
    if (unsure) { try { localStorage.removeItem(SPARE_KEY); } catch (e) { /* then the next start does not join it */ } } // (without a note every copy is newer)
    if (where === 'spare') dropUsual(st.text);
    Log.add('warn', `went on with ${{ copy: st.begun ? 'the other copy' : 'the copy that can be read', drive: 'what is in Drive', file: 'a file', empty: 'an empty app' }[how]} in the place of the data that could not be read`);
    return true;
  }
  const asideTexts = at => spareDo('readonly', s => s.get('text:' + at)).then(t => t || {});
  async function removeAside(at, rest = '', last = 0) { // (`rest`: that much of it stays, and may hold later changes than what could be read: `last` is the last one in that)
    const was = asides.find(x => x.at === at) || {}, a = Object.assign({}, was, { size: rest.length, marks: [markOf(rest)] }, rest ? { told: false, back: true, last } : null);
    if (!S.settings.driveCareful) setSettings({ driveCareful: true }); // (what lies aside keeps the sync careful; from now on this does, until one has come through)
    await spareDo('readwrite', s => (rest ? [s.put(a, 'aside:' + at), s.put({ usual: rest, spare: '' }, 'text:' + at)] : [s.delete('aside:' + at), s.delete('text:' + at)]));
    asides = asides.flatMap(x => (x.at !== at ? [x] : rest ? [a] : []));
    if (rest && !/unread|gone/.test(notice)) { notice = 'older'; lastTaken = last; }
    else if (notice === 'older' && was.told === false && asides.every(x => x.told)) notice = ''; // (that was what the notice is about)
    if (S.settings.startedEmpty) { stillEmpty(); if (!S.settings.startedEmpty) save(); } // (what is on the screen is his data from now on)
    went(kept);
  }
  // How much in such data would not come in as it is there, because what is here was changed (or imported, or deleted) later: how many
  // markers, and how many of all the rest.
  function staysHere(doc) {
    const n = { markers: 0, rest: 0 }; if (S.settings.sampleUntouched) return n;
    const theirs = leanDoc(doc), both = joinedWith(doc), text = r => enteredText(Object.assign({}, r, { updatedAt: 0 })), early = joined() && joined() !== joinedIn(doc.settings);
    for (const coll of SYNC_COLLS) {
      const now = new Map(both[coll].map(r => [r.id, r]));
      n[coll === 'markers' ? 'markers' : 'rest'] += theirs[coll].filter(r => { const x = now.get(r.id); return !(early && asItCame(coll, r)) && (!x || (x !== r && text(x) !== text(r))); }).length;
    }
    return n;
  }
  const joinedWith = doc => together(Object.assign(exportSyncDoc(), { settings: S.settings }), doc); // (what is here, together with such data)
  // Data that can be read again after all, joined with what is here: as a sync does it, with the saved Network views of both. And with
  // its settings, when he has gone on without them (`bare`), as far as he has not set something else since.
  function takeIn(doc, { bare } = {}) {
    const views = S.settings.networkViews, first = blank().settings, set = k => JSON.stringify(S.settings[k]) !== JSON.stringify(first[k]);
    const theirs = bare ? Object.fromEntries(Object.entries(portable(doc.settings)).filter(([k]) => !set(k))) : {};
    // His own data is back with it, unless this was put aside in an app that he had started empty as well: then that lies there still.
    const mark = Math.abs(+S.settings.startedEmpty || 0), also = +doc.settings.startedEmpty || 0, startedEmpty = mark && also > 0 ? Math.min(mark, also) : 0;
    S.settings.startedEmpty = 0; // (for now: it comes from what lies aside, so nothing that it holds is missing)
    replaceSyncDoc(S.settings.sampleUntouched ? leanDoc(doc) : joinedWith(doc));
    setSettings(Object.assign(theirs, { driveJoined: joined() || joinedIn(doc.settings), startedEmpty, sampleUntouched: false, networkViews: views.concat((doc.settings.networkViews || []).filter(v => !views.some(x => x.name === v.name))) }));
  }

  function save(atStart = false) { // (at the start what does not fit is where it was found, and stays there)
    if (stopped) return;
    if (held) { held.save = true; return; } // (the start has not come to its end: `started`)
    const text = JSON.stringify(leanDoc(S));
    let fits = text.length <= ROOM;
    used = text.length; refused = '';
    if (fits) {
      try { localStorage.setItem(KEY, text); }
      catch (e) { fits = false; if (!/quota/i.test(e.name + e.message)) refused = e.message || e.name; }
    }
    if (!fits) {
      if (atStart) { if (inSpare) kept = 'spare'; return; }
      if (shut) { went('window'); return; }
      inSpare = putting = true;
      toSpare(text, knownMark || (knownMark = markOf(known)));
      setNote('1', stamp);
      return;
    }
    known = text; knownMark = null;
    // The same into the spare store, for after a crash. (Not when another window's data did not fit: its newest is there.)
    if (!shut && (inSpare || note().kind !== '1')) {
      inSpare = putting = false;
      toSpare(text, '');
      setNote('2', stamp); // (after the data itself, never before it)
    } else if (!shut) setNote('1', note().time, 0); // (and that window's saves from before are not in the usual place any more)
    else { const n = note(); if (!n.more) setNote(n.kind || '2', n.time, n.upTo, true); } // (no copy knows of this save)
    went('here');
  }
  // Put a copy into the spare store. `after` tells which text it followed in the usual place, when it does not fit there:
  // the one this window knew. If another window has saved something there since, the next start sees that and joins the
  // two. One run at a time; of several copies only the last one counts.
  function toSpare(text, after) {
    stamp = Math.max(stamp + 1, note().time + 1, Date.now()); // (later than the copies of another window, too)
    next = { at: stamp, after, edits, text };
    if (job) return;
    job = (async () => {
      let ok = false;
      while (next) {
        const rec = next; next = null;
        ok = await within(spareDo('readwrite', s => s.put(rec, 'data')), 8000).then(() => true, e => {
          if (putting || !refusedOnce) Log.add('warn', 'the spare store refused: ' + (e && (e.message || e.name)));
          refusedOnce = true; return false;
        });
      }
      job = null;
      if (putting) { putting = false; went(ok ? 'spare' : 'window'); } // (not so when a later save has found room in the usual place)
    })();
  }
  function went(where) {
    if (where !== kept) {
      kept = where;
      const size = `${Math.round(used / 1024)} KB`;
      if (where === 'here') Log.add('info', `the data (${size}) fits in the storage again`);
      else Log.add('warn', `the data (${size}) ${refused ? 'was refused by the storage: ' + refused : 'does not fit in the storage'}; ${where === 'spare' ? 'kept in the spare store' : 'NOT SAVED, it is only in this window'}`);
    }
    document.dispatchEvent(new CustomEvent('chrono-room')); // the notice above the tabs: js/room.js
  }
  // For the screen. `shut`: see above. `busy`: a save is still on its way to the spare store. `last`: the time of the last change in what is
  // on the screen at the start, for the notice 'older'. `settled` waits for a save and tells where the last one went; every message that says "saved" waits
  // for that (Room.say). (While the start has stopped, `notice` and `shut` keep every part of the app away from what is stored.)
  // Something here could not be read, and no sync has come through since (`driveCareful`; or it still lies here): his last changes
  // may be missing here. He is told so before what is here takes the place of a file in Drive that cannot be read (js/data.js, 31.15).
  const careful = () => asides.length > 0 || shut || !!S.settings.driveCareful;
  const room = () => ({ used, max: ROOM, kept, busy: putting, refused, notice: stopped ? 'unread' : notice, shut: shut || !!stopped, last: lastTaken, back: asides.some(a => a.back && !a.told) });
  const settled = () => (putting ? job.then(settled) : Promise.resolve(kept));
  // Is what is in memory now in the spare store too, where a crash cannot undo it?
  async function onDisk() {
    while (job) await job;
    try { const rec = await within(spareDo('readonly', s => s.get('data')), 8000); return !!rec && rec.text === JSON.stringify(leanDoc(S)); } catch (e) { return false; }
  }
  function noticeSeen() {
    notice = '';
    asides.filter(a => !a.told).forEach(a => { a.told = true; keepAside(a); }); // (otherwise the notice is back at the next start)
    went(kept);
  }
  // An edit in the marker editor is being saved: whatever was kept of it up to that time is in the data now. (The last
  // hundred are enough: a crash brings back what is half an hour old, as a rule.)
  function savedEdit(name, at) { edits = Object.fromEntries(Object.entries(edits).filter(([k]) => k !== name).concat([[name, Math.max(at, edits[name] || 0)]]).slice(-100)); }
  // Is what was kept of an edit saved already? It can only be so when the data came from the spare store: after a crash the
  // kept copy is then older than the data. Otherwise both lay in the same place, and what is kept there is not saved yet.
  const wasSaved = (name, at) => fromCopy && at <= (edits[name] || 0);
  // The markers that take the most room: [{ id, size, lines }]; `lines` is what their borders and routes take of it.
  function biggest(n) {
    const len = v => (v ? JSON.stringify(v).length : 0);
    return S.markers.map(m => ({ id: m.id, size: len(leanMarker(m)), lines: m.facts.reduce((sum, f) => sum + (f.where ? len(f.where.coords) + len(f.where.extent) : 0), 0) }))
      .sort((a, b) => b.size - a.size).slice(0, n);
  }
  function commit(evt) {
    Facts.derive(S); // Begins/Ends, locations and ties follow from facts
    nameIndex = null;
    stillEmpty();
    save();
    subs.forEach(fn => { try { fn(evt || { type: 'all' }); } catch (e) { console.error(e); } });
  }
  function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
  // Tell views to redraw without changing data (e.g. photos finished loading).
  function notify(evt) { subs.forEach(fn => { try { fn(evt || { type: 'all' }); } catch (e) { console.error(e); } }); }

  // ---------- time helpers ----------
  function moveDays(mv) { return mv.date ? Dates.toDays(mv.date) : -Infinity; }
  function sortMovesInPlace(m) {
    m.moves.sort((a, b) => {
      const da = moveDays(a), db = moveDays(b);
      return (da == null ? Infinity : da) - (db == null ? Infinity : db);
    });
  }
  function sortedMoves(m) { return m.moves.slice().sort((a, b) => (moveDays(a) ?? Infinity) - (moveDays(b) ?? Infinity)); }
  function hasLocation(mv) { return !!mv && (!!mv.atMarkerId || (mv.coords && mv.coords.length > 0) || (mv.lat != null && mv.lng != null && mv.lat !== '' && mv.lng !== '')); }
  // Geometry of a location at day t: { lat, lng } or { coords }. A location "at/inside another marker"
  // follows that marker's own location at the time (an area's centre, a pin's point).
  function resolveMove(mv, t, depth = 0) {
    if (!mv) return null;
    if (mv.atMarkerId) {
      if (depth > 4) return null;
      const o = marker(mv.atMarkerId); if (!o || !visibleAt(o, t)) return null;
      const omv = positionAt(o, t); if (!omv) return null;
      const g = resolveMove(omv, t, depth + 1); if (!g) return null;
      if (g.coords) { const c = centroid(g.coords); return c ? { lat: c[0], lng: c[1], inside: o.kind === 'area' ? o.id : null, coords: null } : null; }
      return { lat: g.lat, lng: g.lng, inside: null };
    }
    if (mv.coords && mv.coords.length) return { coords: mv.coords, extent: mv.extent || null, rough: mv.rough || [], extentRough: mv.extentRough || [] };
    if (mv.lat != null && mv.lng != null && mv.lat !== '' && mv.lng !== '') return { lat: +mv.lat, lng: +mv.lng };
    return null;
  }
  function centroid(coords) {
    if (!coords || !coords.length) return null;
    let a = 0, cx = 0, cy = 0;
    const n = coords.length;
    if (n < 3) { const s = coords.reduce((acc, c) => [acc[0] + +c[0], acc[1] + +c[1]], [0, 0]); return [s[0] / n, s[1] / n]; }
    for (let i = 0; i < n; i++) {
      const [x1, y1] = [+coords[i][1], +coords[i][0]], [x2, y2] = [+coords[(i + 1) % n][1], +coords[(i + 1) % n][0]];
      const cross = x1 * y2 - x2 * y1; a += cross; cx += (x1 + x2) * cross; cy += (y1 + y2) * cross;
    }
    if (Math.abs(a) < 1e-9) { const s = coords.reduce((acc, c) => [acc[0] + +c[0], acc[1] + +c[1]], [0, 0]); return [s[0] / n, s[1] / n]; }
    a *= 0.5; return [cy / (6 * a), cx / (6 * a)];
  }

  // The move that applies at day t (null t = "ignore time": latest move).
  function positionAt(m, t) {
    const list = sortedMoves(m).filter(mv => moveDays(mv) != null);
    if (!list.length) return null;
    if (t == null) return list[list.length - 1];
    let cur = null;
    for (const mv of list) { if (moveDays(mv) <= t) cur = mv; else break; }
    return cur;
  }
  function visibleAt(m, t) {
    if (t == null) return true;
    const s = m.start ? Dates.toDays(m.start) : null;
    if (s != null && t < s && !m.startOpen) return false; // (startOpen / endOpen, 29.2: only "before …" / "after …", so not ruled out)
    const e = m.end ? Dates.toDays(m.end, true) : null;
    if (e != null && t > e && !m.endOpen) return false;
    return true;
  }
  function linkActiveAt(l, t) {
    if (t == null) return true;
    const s = l.start ? Dates.toDays(l.start) : null;
    if (s != null && t < s) return false;
    const e = l.end ? Dates.toDays(l.end, true) : null;
    if (e != null && t > e) return false;
    return true;
  }
  function firstDay(m) {
    const ds = [];
    if (m.start) ds.push(Dates.toDays(m.start));
    m.moves.forEach(mv => { if (mv.date) ds.push(Dates.toDays(mv.date)); });
    const valid = ds.filter(d => d != null);
    return valid.length ? Math.min(...valid) : null;
  }
  function timeRange() {
    let min = Infinity, max = -Infinity;
    const add = (s, end) => { if (!s) return; const d = Dates.toDays(s, end); if (d == null) return; if (d < min) min = d; if (d > max) max = d; };
    S.markers.forEach(m => { add(m.start); add(m.end, true); m.moves.forEach(mv => add(mv.date)); });
    S.links.forEach(l => { add(l.start); add(l.end, true); });
    if (!isFinite(min)) { max = Dates.today(); min = max - 365 * 100; }
    if (min === max) { min -= 365; max += 365; }
    const pad = Math.max(30, Math.round((max - min) * 0.03));
    return { min: min - pad, max: max + pad };
  }

  // ---------- queries ----------
  const markers = () => S.markers;
  const categories = () => S.categories;
  // The tie types he has. (Not in it: a second one that came with the app, 31.12. `linkType` finds that too.)
  const linkTypes = () => { const spare = Facts.spareTies(S); return spare.size ? S.linkTypes.filter(t => !spare.has(t.id)) : S.linkTypes; };
  const tieIds = name => Facts.tieIds(S, name); // the ids of those that are the app's "Parent of" and so on, whatever they are called
  const links = () => S.links;
  const sources = () => S.sources;
  const relations = () => S.relations;
  const relation = id => S.relations.find(r => r.id === id) || null;
  const photos = () => S.photos;
  const photo = id => S.photos.find(p => p.id === id) || null;
  const settings = () => S.settings;
  const marker = id => S.markers.find(m => m.id === id) || null;

  // ---------- names ----------
  // Other names come from "Also named" facts (details Name and Kind). The name in force at a moment is shown
  // first, the rest after it: "Abram, later Abraham" before the change, "Abraham, earlier Abram" after.
  const NAME_KINDS = ['nickname', 'later name', 'earlier name', 'other spelling', 'title'];
  function otherNames(m) {
    return (m.facts || []).filter(f => f.typeId === 'ft_named' && f.details && String(f.details.Name || '').trim())
      .map(f => ({ name: String(f.details.Name).trim(), kind: String(f.details.Kind || 'nickname').trim().toLowerCase(), date: f.date || '', day: f.date ? Dates.toDays(f.date) : null }));
  }
  const allNames = m => [m.name, ...otherNames(m).map(n => n.name)];
  // The name in force at day t (null = the latest name).
  function nameAt(m, t) {
    const tt = t == null ? Infinity : t;
    const names = otherNames(m);
    const later = names.filter(n => n.kind === 'later name' && n.day != null && n.day <= tt).sort((a, b) => b.day - a.day);
    if (later.length) return later[0].name;
    const earlier = names.filter(n => n.kind === 'earlier name' && n.day != null && n.day > tt).sort((a, b) => a.day - b.day);
    if (earlier.length) return earlier[0].name;
    return m.name;
  }
  // "Abraham, earlier Abram, nicknamed X": the name in force, then the others with a word each.
  function nameLine(m, t) {
    const tt = t == null ? Infinity : t;
    const cur = nameAt(m, t);
    const parts = [];
    const word = n => {
      if (n.kind === 'later name') return n.day != null && n.day <= tt ? 'earlier' : 'later';
      if (n.kind === 'earlier name') return n.day != null && n.day > tt ? 'later' : 'earlier';
      if (n.kind === 'nickname') return 'nicknamed'; if (n.kind === 'other spelling') return 'also spelt'; if (n.kind === 'title') return 'titled';
      return 'also';
    };
    if (cur !== m.name) {
      // the main name is not the one in force: say which way round it is
      const by = otherNames(m).find(n => n.name === cur);
      parts.push((by && by.kind === 'earlier name' ? 'later ' : 'earlier ') + m.name);
    }
    for (const n of otherNames(m)) if (n.name !== cur && !parts.some(p => p.endsWith(' ' + n.name))) parts.push(word(n) + ' ' + n.name);
    return cur + (parts.length ? ', ' + parts.join(', ') : '');
  }
  // Same-name tag: only when another marker shares one of this marker's names.
  let nameIndex = null;
  function buildNameIndex() {
    nameIndex = new Map();
    for (const m of S.markers) for (const n of new Set(allNames(m).map(x => x.toLowerCase()))) nameIndex.set(n, (nameIndex.get(n) || 0) + 1);
  }
  function hasNamesake(m) { if (!nameIndex) buildNameIndex(); return allNames(m).some(n => (nameIndex.get(n.toLowerCase()) || 0) > 1); }
  function tagOf(m) {
    if (!m || !hasNamesake(m)) return '';
    if (m.tellApart && m.tellApart.trim()) return m.tellApart.trim();
    const pt = tieIds('Parent of');
    const parents = S.links.filter(l => pt.has(l.typeId) && l.toId === m.id).map(l => marker(l.fromId)).filter(Boolean);
    const father = parents.find(p => Facts.sexOf(p) === 'male') || parents[0];
    if (father) { const sx = Facts.sexOf(m); return (sx === 'male' ? 'son of ' : sx === 'female' ? 'daughter of ' : 'child of ') + father.name; }
    if (m.start) return 'b. ' + Dates.formatInput(m.start);
    const c = category(m.categoryId); return c ? c.name : '';
  }
  // Name for lists and links: the name in force, plus the tag when there is a namesake.
  function displayName(m, t) { if (!m) return ''; const tag = tagOf(m); return nameAt(m, t) + (tag ? ` (${tag})` : ''); }
  const matchesName = (m, q) => allNames(m).some(n => n.toLowerCase().includes(q));
  const otherNamesShown = m => { const cur = nameAt(m, null); return [...new Set(allNames(m))].filter(n => n !== cur); };
  const category = id => S.categories.find(c => c.id === id) || null;
  const linkType = id => S.linkTypes.find(t => t.id === id) || null;
  const link = id => S.links.find(l => l.id === id) || null;
  const source = id => S.sources.find(s => s.id === id) || null;
  const linksOf = id => S.links.filter(l => l.fromId === id || l.toId === id);
  // Short label for a source: "Title (Year)".
  function sourceLabel(id) { const s = source(id); return s ? s.title + (s.year ? ` (${s.year})` : '') : ''; }
  // Every source a marker draws on: its own citations, its positions, its ties, and the category default.
  function markerSourceIds(m) {
    const ids = new Set();
    (m.citations || []).forEach(c => { if (c.sourceId) ids.add(c.sourceId); });
    Object.values(m.fieldSources || {}).forEach(fs => { if (fs && fs.sourceId) ids.add(fs.sourceId); });
    (m.facts || []).forEach(f => { if (f.sourceId) ids.add(f.sourceId); });
    [m.photoId, ...(m.photoIds || [])].forEach(pid => { const p = pid && photo(pid); if (p) p.citations.forEach(c => { if (c.sourceId) ids.add(c.sourceId); }); });
    linksOf(m.id).forEach(l => { if (l.sourceId) ids.add(l.sourceId); });
    const cat = category(m.categoryId);
    if (cat && cat.sourceId) ids.add(cat.sourceId);
    return ids;
  }
  function sourceUseCount(id) {
    let n = 0;
    S.categories.forEach(c => { if (c.sourceId === id) n++; });
    S.markers.forEach(m => {
      if (m.citations.some(c => c.sourceId === id)) n++;
      m.facts.forEach(f => { if (f.sourceId === id) n++; });
      Object.values(m.fieldSources || {}).forEach(fs => { if (fs && fs.sourceId === id) n++; });
    });
    S.relations.forEach(r => { if (r.sourceId === id) n++; });
    S.photos.forEach(p => { if (p.citations.some(c => c.sourceId === id)) n++; });
    return n;
  }
  // Markers that use a photo (as profile picture or in their gallery).
  const photoUsers = id => S.markers.filter(m => m.photoId === id || (m.photoIds || []).includes(id));

  // ---------- date slots (for relations) ----------
  const refKey = ref => `${ref.kind}:${ref.id}:${ref.slot}`;
  function parseRefKey(k) { const i = k.indexOf(':'), j = k.indexOf(':', i + 1); return { kind: k.slice(0, i), id: k.slice(i + 1, j), slot: k.slice(j + 1) }; }
  const sameRef = (a, b) => !!a && !!b && a.kind === b.kind && a.id === b.id && a.slot === b.slot;
  // Slots are a marker's fact dates: 'fact:<factId>' (the date) and 'fact:<factId>:end' (the end date). A stop
  // along a journey is named the same way by its own id: 'fact:<stopId>' (arrived) and 'fact:<stopId>:end' (left).
  function slotOwner(ref) { return !ref || ref.kind !== 'marker' ? null : marker(ref.id); }
  function slotParts(slot) { const isEnd = slot.endsWith(':end'); return { factId: slot.slice(5).replace(/:end$/, ''), isEnd }; }
  // The journey fact and the stop a slot names, when it names a stop: { f, s }.
  function slotStop(o, slot) {
    if (!o || !slot.startsWith('fact:')) return null;
    const { factId } = slotParts(slot);
    for (const f of o.facts || []) for (const s of f.stops || []) if (s.kind === 'stop' && s.id === factId) return { f, s };
    return null;
  }
  // The thing that holds a slot's date boxes: the fact, or the stop of a journey fact.
  function slotFact(o, slot) {
    if (!o || !slot.startsWith('fact:')) return null;
    const { factId } = slotParts(slot);
    const f = (o.facts || []).find(x => x.id === factId);
    if (f) return f;
    const st = slotStop(o, slot);
    return st ? st.s : null;
  }
  // What a place along a journey is called: the marker's name, or the name typed for a point, or its position.
  function stopName(s) {
    if (s.at.kind === 'marker') { const o = marker(s.at.markerId); return o ? displayName(o) : '(missing)'; }
    return s.label || `${(+s.at.lat).toFixed(2)}, ${(+s.at.lng).toFixed(2)}`;
  }
  function refExists(ref) { const o = slotOwner(ref); return !!(o && slotFact(o, ref.slot)); }
  // The slot's most-likely date (typed, or the midpoint of its range when only earliest/latest were given).
  function slotValue(ref) {
    const o = slotOwner(ref); const f = slotFact(o, ref.slot); if (!f) return '';
    const e = slotParts(ref.slot).isEnd;
    return (e ? f.dateEnd : f.date) || Dates.midpoint(e ? f.dateEndMin : f.dateMin, e ? f.dateEndMax : f.dateMax) || '';
  }
  // { date, min, max } for a slot; min/max fall back to the date itself.
  function slotRange(ref) {
    const o = slotOwner(ref); const f = slotFact(o, ref.slot); if (!f) return null;
    const e = slotParts(ref.slot).isEnd;
    const date = slotValue(ref);
    const min = (e ? f.dateEndMin : f.dateMin) || date, max = (e ? f.dateEndMax : f.dateMax) || date;
    return { date, min, max };
  }
  function setSlotRaw(o, slot, v, min, max) {
    const f = slotFact(o, slot); if (!f) return;
    const e = slotParts(slot).isEnd;
    if (e) { f.dateEnd = v; if (min !== undefined) { f.dateEndMin = min; f.dateEndMax = max; } }
    else { f.date = v; if (min !== undefined) { f.dateMin = min; f.dateMax = max; } }
  }
  // What is stored in a slot's three boxes (typed, or written by the date solver), without the ends that ties work out.
  function slotTyped(ref) {
    const o = slotOwner(ref); const f = slotFact(o, ref.slot); if (!f) return null;
    const e = slotParts(ref.slot).isEnd;
    return { date: (e ? f.dateEnd : f.date) || '', min: (e ? f.dateEndMin : f.dateMin) || '', max: (e ? f.dateEndMax : f.dateMax) || '' };
  }
  const factRef = (markerId, factId, isEnd) => ({ kind: 'marker', id: markerId, slot: 'fact:' + factId + (isEnd ? ':end' : '') });
  const isPinned = ref => { const o = slotOwner(ref); return !!o && (o.pinned || []).includes(ref.slot); };
  const isUndetermined = ref => { const o = slotOwner(ref); return !!o && (o.undetermined || []).includes(ref.slot); };
  const derivedInfo = ref => { const o = slotOwner(ref); return (o && o.derived && o.derived[ref.slot]) || null; };
  function setPinned(ref, on) {
    const o = slotOwner(ref); if (!o) return;
    const set = new Set(o.pinned || []); if (on) set.add(ref.slot); else set.delete(ref.slot);
    o.pinned = [...set]; touch(o); commit({ type: ref.kind, id: o.id });
  }
  function setUndetermined(ref, on) {
    const o = slotOwner(ref); if (!o) return;
    const set = new Set(o.undetermined || []); if (on) { set.add(ref.slot); setSlotRaw(o, ref.slot, ''); o.pinned = (o.pinned || []).filter(s => s !== ref.slot); } else set.delete(ref.slot);
    o.undetermined = [...set]; touch(o); if (o.moves) sortMovesInPlace(o); commit({ type: ref.kind, id: o.id });
  }
  // Set a slot's date and pin it in one go (used when the user picks a value in the conflicts panel).
  function pinValue(ref, value) {
    const o = slotOwner(ref); if (!o) return;
    setSlotRaw(o, ref.slot, value);
    o.pinned = [...new Set([...(o.pinned || []), ref.slot])];
    o.undetermined = (o.undetermined || []).filter(s => s !== ref.slot);
    if (o.moves) sortMovesInPlace(o);
    touch(o); commit({ type: ref.kind, id: o.id });
  }
  // Short description of a fact: "Born", "Located at Paris", "Member of Congress".
  function factTitle(f) {
    const t = factType(f.typeId);
    let s = f.label || (t ? t.name : 'Fact');
    const who = (f.participants || []).map(p => marker(p.markerId)).filter(Boolean).map(x => x.name);
    if (f.where && f.where.kind === 'marker') { const o = marker(f.where.markerId); if (o) s += ' ' + o.name; }
    else if (f.placeLabel) s += ' ' + f.placeLabel;
    else if (who.length && !(t && t.roles.length > 1)) s += ' ' + who.join(', ');
    return s;
  }
  // Human label for a slot: "Adam · Born", "Washington · Located at Cambridge (until)".
  function slotLabel(ref) {
    const o = slotOwner(ref); if (!o) return '(missing)';
    const f = slotFact(o, ref.slot); if (!f) return `${o.name} · (missing)`;
    const st = slotStop(o, ref.slot);
    if (st) return `${o.name} · ${factTitle(st.f)} · stop at ${stopName(st.s)}${slotParts(ref.slot).isEnd ? ' (left)' : ' (arrived)'}`;
    return `${o.name} · ${factTitle(f)}${slotParts(ref.slot).isEnd ? ' (until)' : ''}`;
  }
  // The same date said shortly, for a line that already names the journey: "the journey's From", "arriving at Haran".
  function slotShort(ref) {
    const o = slotOwner(ref); if (!o) return '(missing)';
    const st = slotStop(o, ref.slot), isEnd = slotParts(ref.slot).isEnd;
    if (st) return `${isEnd ? 'leaving' : 'arriving at'} ${stopName(st.s)}`;
    return isEnd ? 'the journey\'s Until' : 'the journey\'s From';
  }
  // Every date slot of a marker: each dated fact, and the end date of facts that have one.
  function slotsOfMarker(markerId) {
    const m = marker(markerId); if (!m) return [];
    const out = [];
    for (const f of m.facts) {
      const t = factType(f.typeId);
      if (t && t.hasDate === false) continue;
      out.push({ ref: factRef(m.id, f.id, false), label: factTitle(f) + (t && t.hasEnd ? ' (from)' : '') });
      if (t && t.hasEnd) out.push({ ref: factRef(m.id, f.id, true), label: factTitle(f) + ' (until)' });
      if (t && t.journey) for (const s of stopsOf(f)) { // each stop along a journey: when they arrived and when they left
        out.push({ ref: factRef(m.id, s.id, false), label: `${factTitle(f)} · stop at ${stopName(s)} (arrived)` });
        out.push({ ref: factRef(m.id, s.id, true), label: `${factTitle(f)} · stop at ${stopName(s)} (left)` });
      }
    }
    return out;
  }
  function relationsFor(markerId) { return S.relations.filter(r => (r.from && r.from.id === markerId) || (r.to && r.to.id === markerId)); }
  // Facts on other markers in which this marker takes part (as a participant or as the "where").
  function mentionsOf(markerId) {
    const out = [];
    for (const m of S.markers) {
      if (m.id === markerId) continue;
      for (const f of m.facts) {
        const roles = (f.participants || []).filter(p => p.markerId === markerId).map(p => { const t = factType(f.typeId); const r = t && t.roles.find(x => x.id === p.roleId); return r ? r.name : 'participant'; });
        const asPlace = f.where && f.where.kind === 'marker' && f.where.markerId === markerId;
        const asStart = f.startAt === markerId, asEnd = f.endAt === markerId; // a journey sets out from here / arrives here
        const along = (f.stops || []).find(s => s.at.kind === 'marker' && s.at.markerId === markerId); // or stops here / passes here
        const asStop = !!along && along.kind === 'stop', asPass = !!along && along.kind === 'pass';
        const asPart = !!(f.partOf && f.partOf.markerId === markerId); // a shorter journey that is part of one entered here
        const asExcept = (f.except || []).includes(markerId); // named in its Except box (20.2)
        if (roles.length || asPlace || asStart || asEnd || along || asPart || asExcept) out.push({ marker: m, fact: f, roles, asPlace, asStart, asEnd, asStop, asPass, asPart, asExcept });
      }
    }
    return out;
  }
  const factTypes = () => S.factTypes;
  const factType = id => S.factTypes.find(t => t.id === id) || null;
  function addFactType(data) { const t = touch(normFactType(data)); S.factTypes.push(t); commit({ type: 'factType', id: t.id }); return t; }
  function updateFactType(id, patch) { const t = factType(id); if (!t) return null; Object.assign(t, normFactType(Object.assign({}, t, clone(patch), fixed(t, patch)))); touch(t); commit({ type: 'factType', id }); return t; }
  function deleteFactType(id) {
    if (comesBack(factType(id))) return;
    if (factType(id)) tombstone('factTypes', id);
    S.factTypes = S.factTypes.filter(t => t.id !== id);
    S.markers.forEach(m => m.facts.forEach(f => { if (f.typeId === id) { f.label = f.label || ''; f.typeId = 'ft_note'; follow(m); } }));
    commit({ type: 'factType', id, deleted: true });
  }
  const relationsOfRef = ref => S.relations.filter(r => sameRef(r.from, ref) || sameRef(r.to, ref));
  const displayColor = m => m.color || category(m.categoryId)?.color || '#888888';
  const displayIcon = m => m.icon || category(m.categoryId)?.icon || '';

  // ---------- mutations ----------
  function addMarker(data) {
    const m = normMarker(data);
    touch(m, goneAt('markers', m.id)); recordFacts([], new Set(factIdsOf(m))); // (a new one that a crash brought back into the editor can have been in Drive, and deleted there since: it stays, with its facts)
    sortMovesInPlace(m); S.markers.push(m); commit({ type: 'marker', id: m.id }); return m;
  }
  function updateMarker(id, patch) {
    const m = marker(id); if (!m) return null;
    const hadFacts = factIdsOf(m), hadGaps = S.relations.map(r => [r.id, r.updatedAt]);
    Object.assign(m, clone(patch), fixed(m, patch));
    m.moves = (m.moves || []).map(normMove); sortMovesInPlace(m);
    m.facts = (m.facts || []).map(normFact);
    m.citations = (m.citations || []).map(normCitation);
    m.fieldSources = m.fieldSources || {};
    for (const k of Object.keys(m.fieldSources)) if (!(k in m.fields) || !m.fieldSources[k] || !m.fieldSources[k].sourceId) delete m.fieldSources[k];
    cleanReferences(S);
    // A fact or a place along a journey that was removed, and every time gap that went with it, leaves a deletion
    // record (26.2), so a sync cannot bring them back with an older copy of this marker.
    recordFacts(hadFacts, new Set(factIdsOf(m)));
    const gaps = new Set(S.relations.map(r => r.id));
    hadGaps.forEach(([rid, was]) => { if (!gaps.has(rid)) tombstone('relations', rid, was); });
    touch(m);
    commit({ type: 'marker', id }); return m;
  }
  // Remove relations that touch a marker or a tie (their tombstones keep the removal in sync).
  function dropRelationsOf(kind, id) {
    const hits = r => (r.from && r.from.kind === kind && r.from.id === id) || (r.to && r.to.kind === kind && r.to.id === id);
    S.relations.filter(hits).forEach(r => tombstone('relations', r.id));
    S.relations = S.relations.filter(r => !hits(r));
  }
  function deleteMarker(id) {
    if (marker(id)) tombstone('markers', id);
    S.markers = S.markers.filter(m => m.id !== id);
    // other markers' facts that mentioned it lose that participant / place
    S.markers.forEach(m => m.facts.forEach(f => {
      const before = f.participants.length;
      f.participants = f.participants.filter(p => p.markerId !== id);
      if (f.where && f.where.kind === 'marker' && f.where.markerId === id) { f.where = null; follow(m); }
      for (const k of ['startAt', 'endAt']) if (f[k] === id) { delete f[k]; follow(m); }
      if (f.except && f.except.includes(id)) { f.except = f.except.filter(x => x !== id); if (!f.except.length) delete f.except; follow(m); }
      if (f.partOf && f.partOf.markerId === id) { delete f.partOf; follow(m); }
      if (f.stops && f.stops.some(s => s.at.kind === 'marker' && s.at.markerId === id)) { f.stops = f.stops.filter(s => !(s.at.kind === 'marker' && s.at.markerId === id)); if (!f.stops.length) delete f.stops; follow(m); }
      if (f.participants.length !== before) follow(m);
    }));
    dropRelationsOf('marker', id);
    commit({ type: 'marker', id, deleted: true });
  }
  function addCategory(data) { const c = touch(normCategory(data)); S.categories.push(c); commit({ type: 'category', id: c.id }); return c; }
  function updateCategory(id, patch) { const c = category(id); if (!c) return null; Object.assign(c, clone(patch), fixed(c, patch)); touch(c); commit({ type: 'category', id }); return c; }
  function deleteCategory(id) {
    if (comesBack(category(id))) return;
    if (category(id)) tombstone('categories', id);
    S.categories = S.categories.filter(c => c.id !== id);
    S.markers.forEach(m => { if (m.categoryId === id) { m.categoryId = null; follow(m); } });
    commit({ type: 'category', id, deleted: true });
  }
  function addLinkType(data) { const t = touch(normLinkType(data)); S.linkTypes.push(t); commit({ type: 'linkType', id: t.id }); return t; }
  function updateLinkType(id, patch) { const t = linkType(id); if (!t) return null; Object.assign(t, clone(patch), fixed(t, patch)); touch(t); commit({ type: 'linkType', id }); return t; }
  function deleteLinkType(id) {
    if (comesBack(linkType(id))) return;
    if (linkType(id)) tombstone('linkTypes', id, 0, Facts.spareTies(S).has(Facts.otherTie(id)));
    S.linkTypes = S.linkTypes.filter(t => t.id !== id);
    S.factTypes.forEach(t => t.roles.forEach(r => { if (r.tieTypeId === id) { r.tieTypeId = null; follow(t); } }));
    commit({ type: 'linkType', id, deleted: true });
  }
  function addSource(data) { const s = touch(normSource(data)); S.sources.push(s); commit({ type: 'source', id: s.id }); return s; }
  function updateSource(id, patch) { const s = source(id); if (!s) return null; Object.assign(s, clone(patch), fixed(s, patch)); touch(s); commit({ type: 'source', id }); return s; }
  function deleteSource(id) {
    if (source(id)) tombstone('sources', id);
    S.sources = S.sources.filter(s => s.id !== id);
    S.categories.forEach(c => { if (c.sourceId === id) { c.sourceId = null; follow(c); } });
    S.markers.forEach(m => {
      let changed = false;
      if (m.citations.some(c => c.sourceId === id)) { m.citations = m.citations.filter(c => c.sourceId !== id); changed = true; }
      m.facts.forEach(f => { if (f.sourceId === id) { f.sourceId = null; changed = true; } });
      for (const k of Object.keys(m.fieldSources || {})) if (m.fieldSources[k] && m.fieldSources[k].sourceId === id) { delete m.fieldSources[k]; changed = true; }
      if (changed) follow(m);
    });
    S.relations.forEach(r => { if (r.sourceId === id) { r.sourceId = null; follow(r); } });
    S.photos.forEach(p => { if (p.citations.some(c => c.sourceId === id)) { p.citations = p.citations.filter(c => c.sourceId !== id); follow(p); } });
    commit({ type: 'source', id, deleted: true });
  }
  function addPhoto(data) { const p = touch(normPhoto(data)); S.photos.push(p); commit({ type: 'photo', id: p.id }); return p; }
  function updatePhoto(id, patch) { const p = photo(id); if (!p) return null; Object.assign(p, clone(patch), fixed(p, patch)); p.citations = (p.citations || []).map(normCitation); touch(p); commit({ type: 'photo', id }); return p; }
  function deletePhoto(id) {
    if (photo(id)) tombstone('photos', id);
    S.photos = S.photos.filter(p => p.id !== id);
    S.markers.forEach(m => {
      const had = m.photoId === id || (m.photoIds || []).includes(id);
      if (m.photoId === id) m.photoId = null;
      m.photoIds = (m.photoIds || []).filter(x => x !== id);
      if (had) touch(m);
    });
    commit({ type: 'photo', id, deleted: true });
  }
  function addRelation(data) {
    const r = touch(normRelation(data));
    if (!r.from || !r.to) return null;
    S.relations.push(r);
    // anchor rule: an end that already has a typed date becomes pinned, so the other end is computed from it.
    // A date that is itself computed from another relation is left alone, so chains stay anchored at one place.
    if (r.part !== 'min' && r.part !== 'max') anchorEnds(r); // a tie on an end only limits; it never makes anything an anchor
    commit({ type: 'relation', id: r.id }); return r;
  }
  function anchorEnds(r) {
    [r.from, r.to].forEach(ref => {
      const o = slotOwner(ref);
      if (o && slotValue(ref) && !(o.pinned || []).includes(ref.slot) && !isUndetermined(ref) && !derivedInfo(ref)) { o.pinned = [...(o.pinned || []), ref.slot]; touch(o); }
    });
  }
  // Several ties saved together (the tie dialog): one save, one recalculation.
  function addRelations(list) {
    const out = [];
    for (const data of list) {
      const r = touch(normRelation(data));
      if (!r.from || !r.to) continue;
      S.relations.push(r); out.push(r);
      if (r.part !== 'min' && r.part !== 'max') anchorEnds(r);
    }
    if (out.length) commit({ type: 'relation', id: out[out.length - 1].id });
    return out;
  }
  // An edit that names the two dates again (the edit dialog) follows the anchor rule of a new tie, so a typed
  // date at a newly chosen end becomes an anchor and is not overwritten by the reckoning.
  function updateRelation(id, patch) {
    const r = relation(id); if (!r) return null;
    const now = normRelation(Object.assign({}, r, clone(patch), fixed(r, patch))); if (!now.from || !now.to) return null; // (as in `addRelations`; the next start would refuse it)
    Object.assign(r, now); touch(r);
    if ((patch.from || patch.to) && r.from && r.to && r.part !== 'min' && r.part !== 'max') anchorEnds(r);
    commit({ type: 'relation', id }); return r;
  }
  function deleteRelation(id) { if (relation(id)) tombstone('relations', id); S.relations = S.relations.filter(r => r.id !== id); commit({ type: 'relation', id, deleted: true }); }

  // Write the solver's results: derived dates and the "where this came from" notes.
  // The solver never marks a marker as edited (26.1): what it writes is worked out again on every device from
  // what the user typed and from the time gaps. A stamp here once let a device that was behind stamp its old
  // copy of a marker "now", and that old copy then won the sync over a real correction made elsewhere.
  function applySolved(results, undeterminedKeys) {
    let changed = false;
    const owners = S.markers.map(m => ({ kind: 'marker', o: m }));
    for (const { kind, o } of owners) {
      const nd = {};
      for (const [k, res] of results) {
        if (res.ref.kind !== kind || res.ref.id !== o.id) continue;
        if (res.derived) nd[res.ref.slot] = res.derived;
        if ((o.undetermined || []).includes(res.ref.slot)) continue;
        if (!res.derived) continue; // anchors keep what the user typed
        const cur = slotRange(res.ref);
        const min = res.min && res.min !== res.value ? res.min : '', max = res.max && res.max !== res.value ? res.max : '';
        if (!cur || res.value !== cur.date || min !== ((slotParts(res.ref.slot).isEnd ? slotFact(o, res.ref.slot).dateEndMin : slotFact(o, res.ref.slot).dateMin) || '') || max !== ((slotParts(res.ref.slot).isEnd ? slotFact(o, res.ref.slot).dateEndMax : slotFact(o, res.ref.slot).dateMax) || '')) {
          setSlotRaw(o, res.ref.slot, res.value, min, max); changed = true;
        }
      }
      // A date that was reckoned and no longer is (its tie was deleted, overruled, turned into a limit or pointed
      // at other dates, or its chain lost its anchor: 24.6) is cleared, so it does not linger looking like a typed
      // date. Making it an anchor (🔒) is the way to keep its value.
      for (const slot of Object.keys(o.derived || {})) {
        if (nd[slot] || (o.pinned || []).includes(slot) || !slotFact(o, slot)) continue;
        setSlotRaw(o, slot, '', '', ''); changed = true;
      }
      if (JSON.stringify(nd) !== JSON.stringify(o.derived || {})) { o.derived = nd; changed = true; }
      if (o.moves && changed) sortMovesInPlace(o);
    }
    if (changed) commit({ type: 'relations' });
    return changed;
  }
  // Write the windows that ties on the ends work out: calcMin / calcMax (calcEndMin / calcEndMax for an "until"
  // date) on each fact, removed where there is none. `map` is slot key -> { min, max }. Like applySolved, this
  // never marks a marker as edited (26.1).
  function applyWindows(map) {
    let changed = false;
    for (const o of S.markers) {
      for (const fact of o.facts || []) for (const f of [fact, ...stopsOf(fact)]) { // a fact's dates, then each of its stops'
        for (const isEnd of [false, true]) {
          const w = map.get(refKey(factRef(o.id, f.id, isEnd))) || { min: '', max: '' };
          const kMin = isEnd ? 'calcEndMin' : 'calcMin', kMax = isEnd ? 'calcEndMax' : 'calcMax', kAt = isEnd ? 'calcEndAt' : 'calcAt'; // (at: where a date that is not known is placed, 28.2)
          if ((f[kMin] || '') === (w.min || '') && (f[kMax] || '') === (w.max || '') && (f[kAt] || '') === (w.at || '')) continue;
          if (w.min) f[kMin] = w.min; else delete f[kMin];
          if (w.max) f[kMax] = w.max; else delete f[kMax];
          if (w.at) f[kAt] = w.at; else delete f[kAt];
          changed = true;
        }
      }
    }
    if (changed) commit({ type: 'relations' });
    return changed;
  }
  // Saving a setting writes the whole data to storage, so an unchanged value is not written again.
  function setSetting(k, v) { if (S.settings[k] === v && (v === null || typeof v !== 'object')) return; S.settings[k] = v; save(); }
  function setSettings(obj) {
    let changed = false;
    for (const [k, v] of Object.entries(obj)) if (S.settings[k] !== v || (v !== null && typeof v === 'object')) { S.settings[k] = v; changed = true; }
    if (changed) save();
  }

  // ---------- backup ----------
  function exportJSON() { return JSON.stringify(leanDoc(S), null, 2); }
  function importJSON(text, mode = 'merge') {
    const hadFacts = S.markers.flatMap(m => factIdsOf(m).map(fid => [fid, m.id])), before = ages(S);
    let file = JSON.parse(text); const held = {};
    if (file && file.notRead) file = leanDoc(readFile(text).doc); // (data that could not be read once, saved as a file: 31.13. js/data.js has asked him when one of two copies is left out)
    // Every document that is read gets the types that come with the app (Facts.ensureSeeds). "Merge" leaves alone what the
    // file itself does not hold (31.9): his own version of such a type, and one that he deleted. So the file is read with
    // his types beside it, and of what it does not hold only a type comes in that a fact in the file needs and he has not.
    // (A file from before there were facts is read without his fact types: its ties and labels become facts of the types
    // as they come with the app, "Parent of" a "Had child", whatever he has renamed.)
    const ms = (file.markers || []).filter(Boolean), old = ms.length > 0 && !ms.some(m => Array.isArray(m.facts));
    if (mode !== 'replace') for (const coll of ['factTypes', 'linkTypes']) {
      held[coll] = new Set((file[coll] || []).map(r => r && r.id));
      if (!old || coll === 'linkTypes') file[coll] = (file[coll] || []).concat(clone(S[coll].filter(t => !held[coll].has(t.id))));
    }
    const obj = normalize(file);
    if (!sound(obj)) throw new Error('there is something in this file that this version of the app cannot make sense of'); // (the next start would refuse it, 31.13)
    const unseen = Facts.spareTies(obj); // (second rows of which he was shown nothing when the file was made: they stay unseen, 31.12)
    if (mode === 'replace') {
      const keep = S.settings;
      SYNC_COLLS.forEach(coll => S[coll].forEach(r => { if (!obj[coll].some(x => x.id === r.id)) tombstone(coll, r.id); }));
      unseen.forEach(id => { const other = Facts.otherTie(id); if (!obj.linkTypes.some(t => t.id === other)) tombstone('linkTypes', other, 0, true); });
      obj.deleted = obj.deleted.concat(S.deleted);
      obj.settings = keep;
      S = obj;
    }
    else {
      // (After "Clear everything" in a version before 31.14 he has none of the types of the app: then they all come back, or he could enter nothing.)
      const app = new Set(normalize({ version: 3 }).factTypes.map(t => t.id)), none = !S.factTypes.some(t => app.has(t.id));
      const used = new Set(obj.markers.flatMap(m => m.facts.map(f => f.typeId)));
      obj.factTypes = obj.factTypes.filter(t => held.factTypes.has(t.id) || ((none || used.has(t.id)) && !factType(t.id)));
      const usedTies = new Set(obj.factTypes.flatMap(t => t.roles.map(r => r.tieTypeId)));
      obj.linkTypes = obj.linkTypes.filter(t => !unseen.has(t.id) && (held.linkTypes.has(t.id) || ((none || usedTies.has(t.id)) && !linkType(t.id))));
      const upsert = (list, items) => items.forEach(it => { const i = list.findIndex(x => x.id === it.id); if (i >= 0) list[i] = it; else list.push(it); });
      upsert(S.categories, obj.categories); upsert(S.linkTypes, obj.linkTypes); upsert(S.factTypes, obj.factTypes); // (fact types were left out until 26.5: a fact of a type only the file had became a Note)
      upsert(S.markers, obj.markers); upsert(S.links, obj.links); upsert(S.sources, obj.sources); upsert(S.photos, obj.photos); upsert(S.relations, obj.relations);
      S.deleted = S.deleted.concat(obj.deleted || []);
    }
    // What an import puts in place counts as changed now (26.5): every record the file holds wins the next sync,
    // as it has already replaced the copy on this device. With the stamps from the file, the newer copies in
    // Drive came back at the next sync and the import was quietly undone. A deletion record older than this
    // stamp no longer removes the record either.
    // (Not in an app that he has started empty: there it is his own data that comes back, older perhaps than what lies aside or in
    // Drive. It keeps its times then, as on the page of js/rescue.js, unless it replaces something later that he has entered here: 31.13.)
    const now = ages(S), fromFile = new Set(SYNC_COLLS.flatMap(coll => obj[coll].map(r => coll + ':' + r.id))), empty = emptyNow();
    SYNC_COLLS.forEach(coll => S[coll].forEach(r => { const k = coll + ':' + r.id, was = Math.max(before.get(k) || 0, now.get(k)); if (fromFile.has(k) && (!empty || was > (+r.updatedAt || 0))) r.updatedAt = timeFor(r.id, was); })); // (and nothing else: 31.9)
    // Nor does "Merge" take anything away (31.9): what the file has on record as deleted does not count for what is here.
    // A type that comes with the app has the time 0, so any such record would win at the next sync and turn his facts into
    // Notes. (What was deleted on his other device comes with the sync.)
    if (mode !== 'replace') {
      const here = new Set(SYNC_COLLS.flatMap(coll => S[coll].map(r => coll + ':' + r.id))), theirs = new Set(obj.deleted);
      S.deleted = S.deleted.filter(t => !theirs.has(t) || !here.has(t.coll + ':' + t.id));
    }
    S.settings.sampleUntouched = false;
    S = normalize(S);
    // Facts (26.2): one the file took out of a marker that is still here leaves a deletion record; one the file
    // brings back has its deletion record cancelled, so the next sync does not take it out again.
    recordFacts(hadFacts.filter(([, mid]) => S.markers.some(m => m.id === mid)).map(([fid]) => fid), new Set(S.markers.flatMap(factIdsOf)));
    const theirs = +(file.settings || {}).startedEmpty; // (the file was made in such an app, too: his own data is not in it)
    if (empty && theirs > 0) S.settings.startedEmpty = Math.min(S.settings.startedEmpty, theirs); else stillEmpty(obj.markers.some(m => !before.has('markers:' + m.id)));
    commit({ type: 'all' });
    return { markers: obj.markers.length, links: obj.links.length };
  }
  // ---------- "Clear everything" and "Load sample data" (31.14) ----------
  // Whether that counts everywhere, that is in Google Drive and on his other devices too: when this device syncs.
  const clearsAll = () => !!S.settings.driveSync && !!joined();
  // Begin anew with `doc`. Where it counts everywhere, what is his leaves deletion records, and what comes with the app is there as it
  // came, but later than whatever became of it on any device. (Never a deletion record for one of those: it has the same id on every
  // device, and all of his facts of that type would become Notes. A tie type with two ids, 31.12, keeps the one that he is shown: what
  // another device has not sent yet goes by that too. If the data knows both, both get such a time, or a mark that he deleted it once
  // could hide the one that is back.)
  // Otherwise it counts on this device only: it is as at its very first start. No deletion records at all, or the next sync would hold
  // them against what is in Drive; and what he does from now on is joined with that as on a new device (`newcomer`).
  function startAnew(doc) {
    const next = normalize(doc), was = ages(S), all = clearsAll();
    if (all) {
      const shown = new Set(linkTypes().map(t => t.id)), his = id => { const other = Facts.otherTie(id); return other && !shown.has(id) && shown.has(other) ? other : id; };
      next.linkTypes.forEach(t => { t.id = his(t.id); }); next.factTypes.forEach(t => t.roles.forEach(x => { if (x.tieTypeId) x.tieTypeId = his(x.tieTypeId); }));
      next.linkTypes.slice().forEach(t => { const id = Facts.otherTie(t.id); if (id && was.has('linkTypes:' + id)) next.linkTypes.push(Object.assign({}, t, { id })); });
      for (const coll of SYNC_COLLS) {
        const stays = new Set(next[coll].map(r => r.id));
        S[coll].forEach(r => { if (!stays.has(r.id)) tombstone(coll, r.id, 0, false, true); });
        next[coll].forEach(r => { r.updatedAt = later(was.get(coll + ':' + r.id)); });
      }
      next.deleted = S.deleted;
    }
    next.settings = Object.assign(S.settings, { sampleUntouched: !all }, all ? {} : Object.assign({ driveJoined: null }, anew(true)));
    S = next;
    commit({ type: 'all' });
  }
  // The sample data takes the place of what is on this device, never of what is in Drive. False: not while this device syncs, nor in
  // an app that he has started empty.
  function resetToSample() {
    if (clearsAll() || emptyNow()) return false;
    startAnew(SampleData.create());
    return true;
  }
  function clearAll() {
    if (!emptyNow()) return startAnew(typesAtFirst());
    const keep = S.settings; // (an app that he has started empty is as at its start then: 31.13)
    SYNC_COLLS.forEach(coll => S[coll].forEach(r => { if (!forNow(r.id)) tombstone(coll, r.id); }));
    const dead = S.deleted;
    S = normalize(emptyDoc()); S.deleted = dead; S.settings = keep; S.settings.sampleUntouched = false;
    commit({ type: 'all' });
  }

  // ---------- one marker, changed in two places (31.1) ----------
  // The marker editor works on a copy, and the saved marker can change underneath it: a sync puts the other device's
  // version in place, or a time gap moves a date. The two are put together from three: `was`, the saved marker as the
  // editor last saw it; `mine`, the editor's copy; `now`, the saved marker as it is. What was not touched in the
  // editor follows `now`; what was touched there stays. So a fact is missing from the result only when it was removed
  // on one of the two sides. That matters: Save gives every missing fact a deletion record (recordFacts), which takes
  // it off every device. And where nothing was touched the result is `now` to the letter, so a form that follows a
  // sync does not count as changed.
  // The same text for the same content: an empty box counts as no box, the order of the keys does not count, and
  // neither (unless `all`) do the ends that ties work out.
  const plain = (v, all) => {
    if (v == null || v === '') return null;
    if (Array.isArray(v)) return v.length ? v.map(x => plain(x, all)) : null;
    if (typeof v !== 'object') return v;
    const o = {};
    for (const k of Object.keys(v).sort()) { const x = !all && CALC_KEYS.includes(k) ? null : plain(v[k], all); if (x !== null) o[k] = x; }
    return Object.keys(o).length ? o : null;
  };
  const plainText = (v, all) => JSON.stringify(plain(v, all));
  const alike = (a, b) => plainText(a) === plainText(b);
  // What somebody entered in a record, as such a text (31.10): the dates that time gaps have worked out are left out too.
  // They are written into the marker without a new time stamp (26.1), so two devices can hold them differently for a while.
  function enteredText(r) {
    const theirs = s => !!(r.derived || {})[s] && !(r.pinned || []).includes(s) && !(r.undetermined || []).includes(s);
    const bare = f => Object.assign({}, f, theirs('fact:' + f.id) ? { date: '', dateMin: '', dateMax: '' } : null,
      theirs(`fact:${f.id}:end`) ? { dateEnd: '', dateEndMin: '', dateEndMax: '' } : null, f.stops ? { stops: f.stops.map(bare) } : null);
    return plainText(r.derived ? Object.assign({}, r, { derived: null, facts: (r.facts || []).map(bare) }) : r);
  }
  // How the parts go together. `sets`: boxes that only mean something together, taken from one side whole. `lists`:
  // things told apart by a name of their own, each kept, added or dropped by itself. `named`: boxes with a name, each
  // by itself (a field goes with its source and its grade). Any other part is one value. A new part of a marker or a
  // fact needs a line here only when it is a list, or belongs with another box.
  const DATE_SETS = [['date', 'dateMin', 'dateMax'], ['dateEnd', 'dateEndMin', 'dateEndMax']];
  const PARTS = {
    marker: { sets: [], lists: { facts: x => x.id, citations: x => plainText(x), tags: x => x, photoIds: x => x }, named: [['fields', 'fieldSources', 'fieldGrades']] },
    facts: { sets: [...DATE_SETS, ['where', 'placeLabel'], ['sourceId', 'page'], ['confidence', 'reason']], lists: { participants: x => x.roleId + ' ' + x.markerId, except: x => x, stops: x => x.id }, named: [['details']] },
    stops: { sets: [...DATE_SETS, ['at', 'label']], lists: {}, named: [] },
  };
  const AT_ONCE = ['pinned', 'undetermined', 'derived', 'moves', 'mirrors']; // anchors, and what the app works out: never typed in the editor
  // Returns { marker, came, both }. `came`: what was taken over from `now` ({ fact, what: 'new' | 'removed' }, or
  // { fact, stop, part }, or { part } for the marker's own boxes). `both`: what was changed on both sides in different
  // ways ({ fact, stop, part, name, mine, now }; `tied` when a time gap works the date out, so `now` was taken;
  // `gone` 'here' or 'there' when one side had removed what the other changed, `blank` when a worked-out date of it
  // went; `order` when both rearranged a journey). `own`: the change in `now` was made on this device after the box
  // was typed in ("Use this", a time gap), so its dates are taken.
  function joinMarker(was, mine, now, { own = false } = {}) {
    const came = [], both = [];
    was = was || {};
    now = clone(now); // the result must not share anything with the saved marker
    if (!Array.isArray(mine.tags)) mine = Object.assign({}, mine, { tags: String(mine.tags || '').split(',').map(x => x.trim()).filter(Boolean) }); // typed as one line until it is saved
    const worked = slot => (!!(now.derived || {})[slot] && !(now.pinned || []).includes(slot)) || (now.undetermined || []).includes(slot); // such a box cannot be typed in
    // A fact (or a stop) kept although the other side removed it: its time gaps went with it, so a date they worked out
    // goes blank, as it does when a time gap is deleted (24.6). It would look like a typed one.
    function released(x) {
      const free = o => {
        const c = Object.assign({}, o);
        DATE_SETS.forEach((set, i) => { const slot = 'fact:' + o.id + (i ? ':end' : ''); if ((was.derived || {})[slot] && !(was.pinned || []).includes(slot)) set.forEach(k => { c[k] = ''; }); });
        return c;
      };
      return x.stops ? Object.assign(free(x), { stops: x.stops.map(free) }) : free(x);
    }
    function joinThing(kind, w, m, n, at) {
      const P = PARTS[kind], out = Object.assign({}, n);
      // A place passed by has no dates (normStop drops them): where a side made one of a stop, or the reverse, the dates
      // go with that choice.
      const sets = kind === 'stops' && !(alike(m.kind, w.kind) && alike(n.kind, w.kind)) ? [['kind', ...DATE_KEYS], ['at', 'label']] : P.sets;
      const apart = new Set([...sets, ...P.named].flat());
      const single = [...new Set([...Object.keys(n), ...Object.keys(m)])].filter(k => k !== 'id' && !apart.has(k) && !CALC_KEYS.includes(k));
      for (const set of [...sets, ...single.map(k => [k])]) {
        const k = set[0], W = set.map(x => w[x]), M = set.map(x => m[x]), N = set.map(x => n[x]);
        const here = !alike(M, W) || (!!PARTS[k] && JSON.stringify(M) !== JSON.stringify(W)), there = !alike(N, W); // (an empty detail just put in a fact counts)
        if ((!here && !there) || (kind === 'marker' && AT_ONCE.includes(k))) continue;
        if (P.lists[k]) {
          if (there && k !== 'facts') came.push(Object.assign({}, at, { part: k }));
          const list = there || PARTS[k] ? joinList(k, P.lists[k], w[k] || [], m[k] || [], n[k] || [], at) : m[k] || [];
          if (!here) continue; // not touched here: `out` holds it exactly as saved (the call above was for `came`)
          if (list.length || (Array.isArray(m[k]) && Array.isArray(n[k]))) out[k] = list; else delete out[k];
          continue;
        }
        const slot = kind !== 'marker' && (k === 'date' || k === 'dateEnd') ? 'fact:' + n.id + (k === 'dateEnd' ? ':end' : '') : '';
        const theirs = !!slot && (worked(slot) || (own && there));
        if (!here) came.push(Object.assign({}, at, { part: k }));
        else if ((there || theirs) && !alike(M, N)) both.push(Object.assign({}, at, { part: k, mine: M, now: N }, theirs ? { tied: true } : {}));
        if (!here || theirs) continue; // `out` holds it already
        for (const x of set) if (m[x] === undefined) delete out[x]; else out[x] = m[x];
      }
      for (const keys of P.named) joinNamed(keys, w, m, n, out, at);
      return out;
    }
    // `keys`: the parts that hold the named boxes, the first one saying which there are. An empty box counts here: one
    // just put in the form ("+ Add field", the fields of a category) stays, and one taken away stays away. But it is no
    // answer to what the other side wrote in the same box.
    function joinNamed(keys, w, m, n, out, at) {
      const of = (o, k, x) => (o[k] || {})[x], whole = (o, x) => keys.map(k => of(o, k, x)), has = (o, x) => x in (o[keys[0]] || {});
      const put = (k, x, v) => { out[k] = Object.assign({}, out[k]); if (v === undefined) delete out[k][x]; else out[k][x] = v; };
      let took = false; // something came from the other side
      for (const x of new Set([n, m, w].flatMap(o => Object.keys(o[keys[0]] || {})))) {
        const here = !alike(whole(m, x), whole(w, x)), there = !alike(whole(n, x), whole(w, x));
        if (has(m, x) && has(n, x)) {
          for (const k of keys) {
            const a = of(w, k, x), b = of(m, k, x), c = of(n, k, x);
            if (alike(b, a)) { took = took || !alike(c, a); continue; }
            if (!alike(c, a) && !alike(b, c)) both.push(Object.assign({}, at, { part: k, name: x, mine: [b], now: [c] }));
            put(k, x, b);
          }
        } else if (has(m, x)) {
          if (has(w, x) && !here) { took = true; continue; }                                                 // removed there
          for (const k of keys) put(k, x, of(m, k, x));                                                      // added here, or removed there and worked on here
          if (has(w, x)) both.push(Object.assign({}, at, { part: keys[0], name: x, gone: 'there' }));
        } else if (has(n, x)) {
          if (!has(w, x)) { took = true; continue; }                                                         // added there
          for (const k of keys) put(k, x, undefined);                                                        // removed here
          if (there) both.push(Object.assign({}, at, { part: keys[0], name: x, gone: 'here' }));
        }
      }
      if (took) came.push(Object.assign({}, at, { part: keys[0] }));
    }
    function joinList(k, name, w, m, n, at) {
      // By name; the same name a second time (a person who joins a journey twice) goes with the second one of the others.
      const index = l => { const times = new Map(), by = new Map(); for (const x of l) { const a = name(x), i = (times.get(a) || 0) + 1; times.set(a, i); by.set(i > 1 ? a + '\u0000' + i : a, x); } return by; };
      const W = index(w), M = index(m), N = index(n), out = new Map();
      const isFact = k === 'facts', to = x => (isFact ? { fact: x } : k === 'stops' ? Object.assign({}, at, { stop: x }) : Object.assign({}, at, { one: x }));
      for (const [id, x] of M) {
        const a = W.get(id), b = N.get(id);
        if (b !== undefined) {
          if (PARTS[k]) out.set(id, joinThing(k, a || {}, x, b, to(b)));
          else if (alike(x, a)) out.set(id, b);
          else { if (!alike(b, a) && !alike(b, x)) both.push(Object.assign(to(x), { part: k, mine: [x], now: [b] })); out.set(id, x); }
        } else if (a === undefined) out.set(id, x);                                                         // added here
        else if (!alike(x, a)) { const y = PARTS[k] ? released(x) : x; out.set(id, y); both.push(Object.assign(to(x), { part: k, gone: 'there', blank: !alike(y, x) })); } // removed there, worked on here: kept, and said
        else if (isFact) came.push({ fact: a, what: 'removed' });
      }
      for (const [id, x] of N) {
        if (M.has(id)) continue;
        if (!W.has(id)) { out.set(id, x); if (isFact) came.push({ fact: x, what: 'new' }); }
        else if (!alike(x, W.get(id))) both.push(Object.assign(to(x), { part: k, gone: 'here' }));            // removed here, changed there: stays removed, and said
      }
      // The order is as saved, unless it was rearranged here (a journey's places are in the order they were reached).
      // What only the other side has goes in behind the one it follows there.
      const inOrder = (l, ...others) => [...l.keys()].filter(id => others.every(o => o.has(id))).join('\u0001');
      const moved = inOrder(M, W) !== inOrder(W, M), [lead, rest] = moved ? [M, N] : [N, M];
      if (k === 'stops' && moved && ![inOrder(W, M, N), inOrder(M, W, N)].includes(inOrder(N, W, M))) both.push(Object.assign({}, at, { part: k, order: true }));
      const order = [...lead.keys()].filter(id => out.has(id));
      [...rest.keys()].forEach((id, i, l) => {
        if (order.includes(id) || !out.has(id)) return;
        let j = i - 1; while (j >= 0 && !order.includes(l[j])) j--;
        order.splice(j < 0 ? 0 : order.indexOf(l[j]) + 1, 0, id);
      });
      return order.map(id => out.get(id));
    }
    return { marker: joinThing('marker', was, mine, now, {}), came, both };
  }

  // ---------- sync support ----------
  // The part of the data that is shared between devices (settings stay on each device), in the form it is stored in.
  function exportSyncDoc() {
    const d = leanDoc(S), doc = { version: S.version || 2, deleted: clone(S.deleted) };
    SYNC_COLLS.forEach(coll => { doc[coll] = clone(d[coll]); });
    return doc;
  }
  // What this device brings to its first sync with a folder in Drive that holds data already (31.14). `doc` is what is here, `there`
  // what is in Drive. Categories, types and sample markers have the same ids on every device. So what became of them here until now
  // must not count against what he has made of them there:
  // - The deletion of a category or type of the app that is there is left out: otherwise all of his facts of that type would become
  //   Notes. The deletion of something of the sample data counts only against that thing as it came, when nothing of his names it
  //   (nor a sample marker that he has changed there: rather one too many stays than one too few).
  //   What he has entered himself and deleted here is gone there too, as always. (But `other`: this device has synced with another
  //   Google account before. What "Clear everything" took away in that one stays in this one.) Nor does the deletion of something
  //   count that is here again, out of a file.
  // - What is here as it came is left out as well: it is not his. A category or type goes along if Drive has never heard of it, and
  //   something of the sample data if an entry of his names it (a sample marker that is the father of one of his, or that a fact names
  //   which he has entered or changed on another sample marker; the book on a sample marker that he has changed).
  // - What is there in the same or a later version stays behind too. (Of two that are equally old `mergeDocs` would take the fuller one.)
  // - Of a tie type with two ids (31.12) everything goes by the one that is used there (`tie`); a second one that he is not shown here
  //   stays behind. Only if he is shown both here, and has changed this one, are they two different ones to him (`own`). If he has
  //   deleted it there, and its second row is still in the data (`hidden`), everything here goes by the one that he has deleted: so
  //   the later one counts, the deletion or a new name that he has given it here, and nothing here brings that second row back.
  //   And a role that has lost its tie type through a deletion that is left out gets the one that it has there.
  function newcomer(doc, there, other) {
    const theirs = new Map(SYNC_COLLS.flatMap(coll => there[coll].map(r => [coll + ':' + r.id, r]))), facts = new Set(there.markers.flatMap(factIdsOf)), gone = new Map();
    there.deleted.forEach(t => { const k = t.coll + ':' + t.id; gone.set(k, Math.max(gone.get(k) || 0, t.at)); });
    const here = new Set(SYNC_COLLS.flatMap(coll => doc[coll].map(r => coll + ':' + r.id)));
    const used = new Set(SYNC_COLLS.flatMap(coll => there[coll].filter(r => !asItCame(coll, r)).flatMap(r => textsIn(r)))), back = new Set();
    const both = id => [id, Facts.otherTie(id)].filter(Boolean), hidden = Facts.spareTies(there), unseen = Facts.spareTies(doc), ties = doc.linkTypes.filter(t => !unseen.has(t.id));
    const own = id => both(id).every(x => ties.some(t => t.id === x && (x !== id || !asItCame('linkTypes', t)))) && !!Facts.otherTie(id);
    const rows = id => (own(id) ? [id] : both(id)).filter(x => theirs.has('linkTypes:' + x));
    const tie = id => { const l = own(id) ? [] : rows(id); return l.find(x => !hidden.has(x)) || Facts.otherTie(l[0]) || id; };
    const cleared = new Set(); if (other) doc.deleted.slice().sort((a, b) => a.at - b.at).forEach(t => cleared[t.all ? 'add' : 'delete'](t.coll + ':' + t.id)); // (the last deletion of each)
    const deleted = doc.deleted.filter(t => {
      const k = t.coll + ':' + t.id, one = t.coll === 'linkTypes' ? rows(t.id).length > 0 : t.coll === 'facts' ? facts.has(t.id) : theirs.get(k);
      if (t.back || !one) return true;
      if (!cleared.has(k) && !ofTheApp(k) && !here.has(k)) { if (!atFirst().has(k)) return true; if (t.coll !== 'facts' && asItCame(t.coll, one) && !used.has(`"${t.id}"`)) return true; }
      if (t.coll === 'linkTypes') both(t.id).forEach(id => back.add(id));
      return false;
    });
    const out = Object.assign({}, doc, { deleted,
      linkTypes: ties.map(t => Object.assign({}, t, { id: tie(t.id) })),
      factTypes: doc.factTypes.map(t => { const his = (theirs.get('factTypes:' + t.id) || { roles: [] }).roles; return Object.assign({}, t, { roles: t.roles.map(r => {
        const id = r.tieTypeId, its = (his.find(x => x.id === r.id) || {}).tieTypeId;
        return Object.assign({}, r, { tieTypeId: its && (id ? !own(id) && Facts.otherTie(id) === its : back.has(its)) ? its : id && tie(id) });
      }) }); }) });
    for (const coll of SYNC_COLLS) out[coll] = out[coll].filter(r => { const l = theirs.get(coll + ':' + r.id); return !l || (r.updatedAt || 0) > (l.updatedAt || 0); });
    const named = new Set(SYNC_COLLS.flatMap(coll => out[coll].filter(r => !(gone.get(coll + ':' + r.id) > (r.updatedAt || 0))).flatMap(r => hisTexts(coll, r)))); // (not by what he has deleted there since)
    for (const coll of SYNC_COLLS) out[coll] = out[coll].filter(r => { const k = coll + ':' + r.id; return !asItCame(coll, r) || (!theirs.has(k) && (TYPES.includes(coll) ? !gone.has(k) : named.has(`"${r.id}"`))); });
    return out;
  }
  // Replace the shared collections with a merged document, keeping this device's settings, except for those in `set`.
  let applyingSync = false;
  function replaceSyncDoc(doc, set) {
    const keep = Object.assign(S.settings, set), had = new Set(S.markers.map(m => m.id));
    const next = normalize(Object.assign({}, doc, { settings: keep }));
    next.settings = keep;
    S = next;
    stillEmpty(S.markers.some(m => !had.has(m.id)));
    applyingSync = true;
    try { commit({ type: 'all', sync: true }); } finally { applyingSync = false; }
  }
  const isApplyingSync = () => applyingSync;
  // Normalise a document from elsewhere (an older sync file) without touching the live state. The result is in the form
  // of exportSyncDoc, so that the two can be compared: only what somebody entered counts, not what the app worked out.
  const normalizeDoc = obj => { const keep = S; const d = normalize(obj); S = keep; return leanDoc(d); };
  const syncCollections = () => SYNC_COLLS.slice();

  return {
    ready, load, started, room, settled, onDisk, within, noticeSeen, savedEdit, wasSaved, stopped: () => stopped, giveUp, settle, careful, sound, summary, readShared, readFile, readAgain, unreadFile, asides: () => asides, asideTexts, removeAside, staysHere, comesBack, takeIn, emptyDoc, backElsewhere, damaged, biggest, subscribe, notify, uid, otherNames, allNames, nameAt, nameLine, tagOf, displayName, matchesName, otherNamesShown, NAME_KINDS,
    markers, categories, linkTypes, tieIds, factTypes, links, sources, photos, relations, settings, marker, category, linkType, factType, link, source, photo, relation, linksOf, displayColor, displayIcon,
    setSettings, sourceLabel, markerSourceIds, sourceUseCount, photoUsers, addPhoto, updatePhoto, deletePhoto,
    refKey, parseRefKey, sameRef, factRef, slotOwner, refExists, slotValue, slotRange, isPinned, isUndetermined, derivedInfo, setPinned, setUndetermined, pinValue,
    slotLabel, slotShort, slotsOfMarker, stopsOf, stopName, factTitle, mentionsOf, relationsFor, relationsOfRef, addRelation, addRelations, updateRelation, deleteRelation, applySolved, applyWindows, slotTyped,
    addFactType, updateFactType, deleteFactType,
    sortedMoves, hasLocation, positionAt, visibleAt, linkActiveAt, firstDay, timeRange, placeConflicts: () => S.placeConflicts || [], reachedBy: (gid, f) => Facts.reachedBy(S, gid, f),
    addMarker, updateMarker, deleteMarker, isDeleted, joinMarker, plainText, resolveMove, centroid,
    addCategory, updateCategory, deleteCategory, addLinkType, updateLinkType, deleteLinkType,
    addSource, updateSource, deleteSource, setSetting,
    exportJSON, importJSON, resetToSample, clearAll, clearsAll,
    exportSyncDoc, joined, anew, newcomer, replaceSyncDoc, isApplyingSync, syncCollections, normalizeDoc, enteredText, RELIABILITY, CONFIDENCE,
  };
})();
