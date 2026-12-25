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
  const goneAt = (coll, id) => Math.max(0, ...S.deleted.filter(t => t.coll === coll && t.id === id).map(t => t.at));
  // Mark a record as changed now; any data change also means the sample data is no longer pristine.
  function touch(rec, was) { if (rec) rec.updatedAt = later(rec.updatedAt, was); if (S) S.settings.sampleUntouched = false; return rec; }
  // `was`: the time of the last change of what is removed, when it is no longer in its list
  // `both`: a tie type of which the app holds a second one that he is not shown (31.12, Facts.spareTies): the deletion is marked,
  // so that this second one is not shown in its place now
  function tombstone(coll, id, was, both) {
    const r = (S[coll] || []).find(x => x.id === id);
    S.deleted.push(Object.assign({ coll, id, at: later(was, r && r.updatedAt, goneAt(coll, id)) }, both ? { both } : {})); S.settings.sampleUntouched = false;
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
    o.where = normWhere(o.where);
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
    // (the deletion of a type that comes with the app is kept for good, 31.12: once it is forgotten the type is back)
    d.deleted = (d.deleted || []).filter(t => t && t.coll && t.id && t.at > (Facts.BUILT_IN.has(t.coll + ':' + t.id) ? 0 : cutoff));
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

  // ---------- where it is stored (31.5, 31.7) ----------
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
  // Every start looks there first (`look`), and `load` puts the two together.
  const LIMIT = 5242880, FREE = 500000, ROOM = LIMIT - FREE;
  const SPARE_DB = 'chronomap-spare';
  const SPARE_KEY = 'chronomap.spare'; // the note: '2' and a time: the usual place is as new as every copy up to then; '1', a time, '/' and another: the copy of the first time is the newest data and does not fit in the usual place, which is as new as every copy up to the second
  let used = 0;            // the characters the data takes
  let kept = 'here';       // where the last save went: 'here' (the usual place), 'spare', or 'window' (neither took it: it is only in memory)
  let refused = '';        // the browser's words when the usual place refused for another reason than lack of room
  let notice = '';         // about the start: 'unread' (the spare store did not answer) or 'gone' (it should have held something)
  let shut = false;        // the spare store holds (or may hold) something that could not be read at this start: it is left as it is, for the next start
  let found = null;        // what the spare store held at the start, until `load` has taken it in
  let inSpare = false;     // the newest data is in the spare store, or on its way there
  let next = null, job = null, putting = false; // the copy to write next, the run that sees to it, and whether that is the newest data, nowhere else yet
  let refusedOnce = false; // the spare store did not take a copy: the log tells it once, not at every save
  let stamp = 0;           // the time of the last copy; each is later than the one before, even if the clock is set back
  let edits = {};          // the edits in the marker editor that were saved, by name: the time of the last kept copy of each. They go with every copy
  let fromCopy = false;    // this start took the data from the spare store
  let known = '', knownMark = null; // the text in the usual place as this window last read or wrote it, and what tells it from any other text (worked out when it is needed)

  const readKey = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  function setNote(kind, time, upTo = note().upTo) { // (no room even for that: without a note the next start takes the copy for newer, and joins the two)
    const text = kind + time + (kind === '1' ? '/' + upTo : '');
    try { localStorage.setItem(SPARE_KEY, text); } catch (e) { try { localStorage.removeItem(SPARE_KEY); } catch (e2) { /* no storage at all */ } }
  }
  const note = () => {
    const k = readKey(SPARE_KEY) || '', [time, before] = k.slice(1).split('/').map(t => +t || 0);
    return { kind: k[0], time, upTo: (k[0] === '2' ? time : before) || 0 };
  };
  const markOf = text => { let n = 0; for (let i = 0; i < text.length; i++) n = (n * 31 + text.charCodeAt(i)) | 0; return text.length + ':' + n; };
  const editsIn = rec => (rec && (rec.edits || { '': rec.edited || 0 })) || {}; // (a copy from before 31.7 knows only the time of the last one; its edits have no name)
  // One operation on the spare store, each on a connection of its own (Android closes one that is left open).
  function spareDo(mode, fn) {
    return new Promise((res, rej) => {
      const r = indexedDB.open(SPARE_DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('data');
      r.onerror = () => rej(r.error);
      r.onsuccess = () => {
        const db = r.result;
        try {
          const t = db.transaction('data', mode, { durability: 'strict' }), q = fn(t.objectStore('data'));
          t.oncomplete = () => { db.close(); res(q.result); };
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
  function look() {
    const { kind, time, upTo } = note();
    const newest = rec => !!rec && rec.at > upTo; // (also without a note, or when it does not know this copy yet: see above)
    const ask = () => spareDo('readonly', s => s.get('data')), later = ms => new Promise(res => setTimeout(res, ms)).then(ask);
    const asked = ask().catch(() => later(1000));
    return within(asked, kind === '1' ? 10000 : 3000).then(rec => {
      const at = rec ? rec.at : 0, gone = kind === '1' && at < time; // (gone: the newest data never arrived)
      stamp = Math.max(time, at); edits = editsIn(rec); // (from every copy, not only the newest: they have to outlive this start, too)
      if (gone) notice = 'gone';
      if (newest(rec)) { found = Object.assign(rec, { crash: kind !== '1' }); inSpare = true; setNote('1', at); }
      else if (gone) setNote('2', upTo); // (and no more than that: another window may be writing it at this moment)
    }, e => {
      shut = true;
      if (kind === '1') notice = 'unread';
      Log.add('warn', `the spare store${kind === '1' ? ' with the last changes' : ''} could not be read: ${(e && e.message) || e}`);
      const answered = rec => {
        if (newest(rec)) notice = 'unread';
        else if (kind !== '1') { shut = false; stamp = Math.max(time, rec ? rec.at : 0); edits = Object.assign(editsIn(rec), edits); }
        if (kept === 'window' && !shut) save(); else went(kept);
      };
      const again = () => { later(10000).then(answered, again); };
      asked.then(answered, again);
    });
  }
  const looked = look();
  const ready = fn => { looked.then(fn); };
  // What the usual place held (`d`, read from `text`) and what the spare store held, put together.
  function withSpare(d, text, late) {
    const s = normalize(JSON.parse(late.text));
    // As a rule nothing has been saved in the usual place since: the spare store simply holds the newer data.
    if (!d || d.settings.sampleUntouched || late.after === markOf(text || '')) return s;
    // Otherwise (a crash that left an older text there, a second window, a version without a spare store in between) both
    // may have changes: joined as a sync does; an older text changes nothing that way. Settings carry no time: they come
    // from the usual place if it holds a change that the copy does not know, with the saved Network views of both.
    const copy = ages(s), older = [...ages(d)].every(([k, at]) => copy.get(k) >= at);
    const views = d.settings.networkViews, settings = older ? s.settings
      : Object.assign(d.settings, { networkViews: views.concat(s.settings.networkViews.filter(v => !views.some(x => x.name === v.name))) });
    return normalize(Object.assign(Sync.mergeDocs(s, d, true), { settings }));
  }

  function load() {
    const text = readKey(KEY), late = found;
    let d = null, took = false; fromCopy = false;
    found = null; used = (text || '').length; known = text || ''; knownMark = null;
    try { if (text) d = normalize(JSON.parse(text)); } catch (e) { console.warn('Could not read saved data', e); }
    if (late) {
      try {
        d = withSpare(d, text, late); took = true; if (!late.crash) kept = 'spare';
        Log.add('info', `${late.crash ? 'the storage was behind, as after a crash or a power cut: ' : ''}took the last changes from the spare store (${Math.round(late.text.length / 1024)} KB)`);
      }
      catch (e) { Log.add('warn', 'could not make sense of the data in the spare store: ' + (e && e.message)); notice = 'unread'; shut = true; inSpare = false; }
    }
    if (!d) {
      S = normalize(SampleData.create());
      S.settings.sampleUntouched = true;
      save();
      return;
    }
    S = d; fromCopy = took;
    if (took || used > ROOM * 0.8) save(true); // it may fit now: a version before 31.5 stored several times as much
  }
  function save(atStart = false) { // (at the start what does not fit is where it was found, and stays there)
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
  // For the screen. `shut`: see above. `busy`: a save is still on its way to the spare store. `settled` waits for it and tells where the
  // last save went; every message that says "saved" waits for that (Room.say).
  const room = () => ({ used, max: ROOM, kept, busy: putting, refused, notice, shut });
  const settled = () => (putting ? job.then(settled) : Promise.resolve(kept));
  const noticeSeen = () => { notice = ''; went(kept); };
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
    if (factType(id)) tombstone('factTypes', id);
    S.factTypes = S.factTypes.filter(t => t.id !== id);
    S.markers.forEach(m => m.facts.forEach(f => { if (f.typeId === id) { f.label = f.label || ''; f.typeId = 'ft_note'; touch(m); } }));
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
      if (f.where && f.where.kind === 'marker' && f.where.markerId === id) { f.where = null; touch(m); }
      for (const k of ['startAt', 'endAt']) if (f[k] === id) { delete f[k]; touch(m); }
      if (f.except && f.except.includes(id)) { f.except = f.except.filter(x => x !== id); if (!f.except.length) delete f.except; touch(m); }
      if (f.partOf && f.partOf.markerId === id) { delete f.partOf; touch(m); }
      if (f.stops && f.stops.some(s => s.at.kind === 'marker' && s.at.markerId === id)) { f.stops = f.stops.filter(s => !(s.at.kind === 'marker' && s.at.markerId === id)); if (!f.stops.length) delete f.stops; touch(m); }
      if (f.participants.length !== before) touch(m);
    }));
    dropRelationsOf('marker', id);
    commit({ type: 'marker', id, deleted: true });
  }
  function addCategory(data) { const c = touch(normCategory(data)); S.categories.push(c); commit({ type: 'category', id: c.id }); return c; }
  function updateCategory(id, patch) { const c = category(id); if (!c) return null; Object.assign(c, clone(patch), fixed(c, patch)); touch(c); commit({ type: 'category', id }); return c; }
  function deleteCategory(id) {
    if (category(id)) tombstone('categories', id);
    S.categories = S.categories.filter(c => c.id !== id);
    S.markers.forEach(m => { if (m.categoryId === id) { m.categoryId = null; touch(m); } });
    commit({ type: 'category', id, deleted: true });
  }
  function addLinkType(data) { const t = touch(normLinkType(data)); S.linkTypes.push(t); commit({ type: 'linkType', id: t.id }); return t; }
  function updateLinkType(id, patch) { const t = linkType(id); if (!t) return null; Object.assign(t, clone(patch), fixed(t, patch)); touch(t); commit({ type: 'linkType', id }); return t; }
  function deleteLinkType(id) {
    if (linkType(id)) tombstone('linkTypes', id, 0, Facts.spareTies(S).has(Facts.otherTie(id)));
    S.linkTypes = S.linkTypes.filter(t => t.id !== id);
    S.factTypes.forEach(t => t.roles.forEach(r => { if (r.tieTypeId === id) { r.tieTypeId = null; touch(t); } }));
    commit({ type: 'linkType', id, deleted: true });
  }
  function addSource(data) { const s = touch(normSource(data)); S.sources.push(s); commit({ type: 'source', id: s.id }); return s; }
  function updateSource(id, patch) { const s = source(id); if (!s) return null; Object.assign(s, clone(patch), fixed(s, patch)); touch(s); commit({ type: 'source', id }); return s; }
  function deleteSource(id) {
    if (source(id)) tombstone('sources', id);
    S.sources = S.sources.filter(s => s.id !== id);
    S.categories.forEach(c => { if (c.sourceId === id) { c.sourceId = null; touch(c); } });
    S.markers.forEach(m => {
      let changed = false;
      if (m.citations.some(c => c.sourceId === id)) { m.citations = m.citations.filter(c => c.sourceId !== id); changed = true; }
      m.facts.forEach(f => { if (f.sourceId === id) { f.sourceId = null; changed = true; } });
      for (const k of Object.keys(m.fieldSources || {})) if (m.fieldSources[k] && m.fieldSources[k].sourceId === id) { delete m.fieldSources[k]; changed = true; }
      if (changed) touch(m);
    });
    S.relations.forEach(r => { if (r.sourceId === id) { r.sourceId = null; touch(r); } });
    S.photos.forEach(p => { if (p.citations.some(c => c.sourceId === id)) { p.citations = p.citations.filter(c => c.sourceId !== id); touch(p); } });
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
    Object.assign(r, normRelation(Object.assign({}, r, clone(patch), fixed(r, patch)))); touch(r);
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
    const file = JSON.parse(text), held = {};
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
    const obj = normalize(file), unseen = Facts.spareTies(obj); // (second rows of which he was shown nothing when the file was made: they stay unseen, 31.12)
    if (mode === 'replace') {
      const keep = S.settings;
      SYNC_COLLS.forEach(coll => S[coll].forEach(r => { if (!obj[coll].some(x => x.id === r.id)) tombstone(coll, r.id); }));
      unseen.forEach(id => { const other = Facts.otherTie(id); if (!obj.linkTypes.some(t => t.id === other)) tombstone('linkTypes', other, 0, true); });
      obj.deleted = obj.deleted.concat(S.deleted);
      obj.settings = keep;
      S = obj;
    }
    else {
      // (After "Clear everything" he has none of the types of the app: then they all come back, or he could enter nothing.)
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
    const now = ages(S), fromFile = new Set(SYNC_COLLS.flatMap(coll => obj[coll].map(r => coll + ':' + r.id)));
    SYNC_COLLS.forEach(coll => S[coll].forEach(r => { const k = coll + ':' + r.id; if (fromFile.has(k)) r.updatedAt = later(before.get(k), now.get(k)); })); // (and nothing else: 31.9)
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
    commit({ type: 'all' });
    return { markers: obj.markers.length, links: obj.links.length };
  }
  function resetToSample() {
    const keep = S.settings;
    // everything currently present is being removed: leave tombstones so a sync does not bring it back
    SYNC_COLLS.forEach(coll => S[coll].forEach(r => tombstone(coll, r.id)));
    const dead = S.deleted;
    S = normalize(SampleData.create()); S.deleted = dead;
    // the fresh sample records must be newer than the tombstones just written for the old ones
    const gone = ages(S);
    SYNC_COLLS.forEach(coll => S[coll].forEach(r => { r.updatedAt = later(gone.get(coll + ':' + r.id)); }));
    S.settings = keep; S.settings.sampleUntouched = true;
    commit({ type: 'all' });
  }
  function clearAll() {
    const keep = S.settings;
    SYNC_COLLS.forEach(coll => S[coll].forEach(r => tombstone(coll, r.id)));
    const dead = S.deleted;
    S = blank(); S.deleted = dead; S.settings = keep; S.settings.sampleUntouched = false;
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
  // Replace the shared collections with a merged document, keeping this device's settings.
  let applyingSync = false;
  function replaceSyncDoc(doc) {
    const keep = S.settings;
    const next = normalize(Object.assign({}, doc, { settings: keep }));
    next.settings = keep;
    S = next;
    applyingSync = true;
    try { commit({ type: 'all', sync: true }); } finally { applyingSync = false; }
  }
  const isApplyingSync = () => applyingSync;
  // Normalise a document from elsewhere (an older sync file) without touching the live state. The result is in the form
  // of exportSyncDoc, so that the two can be compared: only what somebody entered counts, not what the app worked out.
  const normalizeDoc = obj => { const keep = S; const d = normalize(obj); S = keep; return leanDoc(d); };
  const syncCollections = () => SYNC_COLLS.slice();

  return {
    ready, load, room, settled, noticeSeen, savedEdit, wasSaved, biggest, subscribe, notify, uid, otherNames, allNames, nameAt, nameLine, tagOf, displayName, matchesName, otherNamesShown, NAME_KINDS,
    markers, categories, linkTypes, tieIds, factTypes, links, sources, photos, relations, settings, marker, category, linkType, factType, link, source, photo, relation, linksOf, displayColor, displayIcon,
    setSettings, sourceLabel, markerSourceIds, sourceUseCount, photoUsers, addPhoto, updatePhoto, deletePhoto,
    refKey, parseRefKey, sameRef, factRef, slotOwner, refExists, slotValue, slotRange, isPinned, isUndetermined, derivedInfo, setPinned, setUndetermined, pinValue,
    slotLabel, slotShort, slotsOfMarker, stopsOf, stopName, factTitle, mentionsOf, relationsFor, relationsOfRef, addRelation, addRelations, updateRelation, deleteRelation, applySolved, applyWindows, slotTyped,
    addFactType, updateFactType, deleteFactType,
    sortedMoves, hasLocation, positionAt, visibleAt, linkActiveAt, firstDay, timeRange, placeConflicts: () => S.placeConflicts || [], reachedBy: (gid, f) => Facts.reachedBy(S, gid, f),
    addMarker, updateMarker, deleteMarker, joinMarker, plainText, resolveMove, centroid,
    addCategory, updateCategory, deleteCategory, addLinkType, updateLinkType, deleteLinkType,
    addSource, updateSource, deleteSource, setSetting,
    exportJSON, importJSON, resetToSample, clearAll,
    exportSyncDoc, replaceSyncDoc, isApplyingSync, syncCollections, normalizeDoc, enteredText, RELIABILITY, CONFIDENCE,
  };
})();
