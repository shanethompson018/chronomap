/* Facts: "a marker is a list of facts".
 *
 * A fact is one statement about a marker: what happened (its fact type), when (date, optional end date),
 * where (a point, an area or route outline, or "at/inside another marker"), who else was involved
 * (participants, each in a role), details, a note and a source.
 *
 * Fact types are user-editable records. Each says which parts a fact has and what it implies:
 *   begins   – the fact's date is when the marker begins (Born, Founded, Took place)
 *   ends     – the fact's (end) date is when the marker ends (Died, Destroyed)
 *   roles    – each role maps a participant to a tie: { id, name, tieTypeId, direction }
 *              direction 'other-to-this': participant → this marker (Father: Adam → Seth)
 *                        'this-to-other': this marker → participant (Child: Adam → Seth)
 *   placeFrom – a role whose participant's location is used as this fact's "where" (Present at → the event)
 *
 * Begins/Ends dates, locations over time and ties are DERIVED from facts (Facts.derive), so the map, the
 * graphs and the time-gap solver keep working on marker.start/end/moves and Store.links().
 */
window.Facts = (() => {
  // ---------- seeded fact types ----------
  const TIE_DEFAULTS = {
    'Parent of': { directed: true, fromLabel: 'parent', toLabel: 'child', topSide: 'from', color: '#e67e22' },
    'Spouse of': { directed: false, color: '#e84393' },
    'Founded by': { directed: true, fromLabel: 'founded', toLabel: 'founder', topSide: 'to', color: '#27ae60' },
    'Ruled by': { directed: true, fromLabel: 'territory', toLabel: 'ruler', topSide: 'to', color: '#c0392b' },
    'Signed by': { directed: true, fromLabel: 'document', toLabel: 'signatory', topSide: 'from', color: '#1abc9c' },
    'Written by': { directed: true, fromLabel: 'document', toLabel: 'author', topSide: 'from', color: '#16a085' },
    'Present at': { directed: true, fromLabel: 'participant', toLabel: 'event', topSide: 'to', color: '#9b59b6' },
    'Member of': { directed: true, fromLabel: 'member', toLabel: 'organization', topSide: 'to', color: '#27ae60' },
    // derived, never entered: two children of the same parent(s)
    'Sibling of': { directed: false, color: '#f39c12' },
    'Half-sibling of': { directed: false, color: '#f8c471' },
  };
  // They are known by their id, so he can call them what he likes (31.12). The first id is the app's own, the second the
  // one the same type has in the sample data (js/sample.js), with which most data began.
  const TIE_IDS = {
    'Parent of': ['lt_parent_of', 'lt_parent'], 'Spouse of': ['lt_spouse_of', 'lt_spouse'], 'Founded by': ['lt_founded_by'], 'Ruled by': ['lt_ruled_by', 'lt_ruled'],
    'Signed by': ['lt_signed_by', 'lt_signed'], 'Written by': ['lt_written_by'], 'Present at': ['lt_present_at', 'lt_present'], 'Member of': ['lt_member_of', 'lt_member'],
    'Sibling of': ['lt_sibling_of'], 'Half-sibling of': ['lt_half_sibling_of'],
  };
  const otherTie = id => (Object.values(TIE_IDS).find(l => l.includes(id)) || []).find(x => x !== id); // the other id of the same type, if it has two
  const newTie = name => Object.assign({ id: TIE_IDS[name][0], name, color: '#999999', directed: false, fromLabel: '', toLabel: '', topSide: 'from', updatedAt: 0 }, TIE_DEFAULTS[name]);
  function seeds(tie) {
    const T = (id, name, extra) => Object.assign({ id, name, hasDate: true, hasEnd: false, place: 'any', roles: [], begins: false, ends: false, details: [], placeFrom: null }, extra);
    return [
      T('ft_born', 'Born', { roles: [{ id: 'father', name: 'Father', tieTypeId: tie('Parent of'), direction: 'other-to-this' }, { id: 'mother', name: 'Mother', tieTypeId: tie('Parent of'), direction: 'other-to-this' }], begins: true }),
      T('ft_named', 'Also named', { place: 'none', details: ['Name', 'Kind'] }),
      T('ft_had_child', 'Had child', { roles: [{ id: 'child', name: 'Child', tieTypeId: tie('Parent of'), direction: 'this-to-other' }] }),
      T('ft_died', 'Died', { ends: true, details: ['Cause'] }),
      T('ft_located', 'Located at', { hasEnd: true }),
      T('ft_married', 'Married', { roles: [{ id: 'spouse', name: 'Spouse', tieTypeId: tie('Spouse of'), direction: 'this-to-other' }] }),
      T('ft_begins', 'Begins', { begins: true }),
      T('ft_ends', 'Ends', { ends: true }),
      T('ft_took_place', 'Took place', { hasEnd: true, begins: true, ends: true, details: ['Outcome'] }),
      T('ft_founded', 'Founded', { begins: true, roles: [{ id: 'founder', name: 'Founder', tieTypeId: tie('Founded by'), direction: 'this-to-other' }] }),
      T('ft_destroyed', 'Destroyed', { ends: true }),
      T('ft_border', 'Border changed', { place: 'area' }),
      T('ft_ruled_by', 'Ruled by', { hasEnd: true, place: 'none', roles: [{ id: 'ruler', name: 'Ruler', tieTypeId: tie('Ruled by'), direction: 'this-to-other' }] }),
      T('ft_written', 'Written', { begins: true, roles: [{ id: 'author', name: 'Author', tieTypeId: tie('Written by'), direction: 'this-to-other' }] }),
      T('ft_adopted', 'Adopted', { begins: true }),
      T('ft_signed', 'Signed', { roles: [{ id: 'document', name: 'Document', tieTypeId: tie('Signed by'), direction: 'other-to-this' }] }),
      T('ft_present', 'Present at', { place: 'none', roles: [{ id: 'event', name: 'Event', tieTypeId: tie('Present at'), direction: 'this-to-other' }], placeFrom: 'event' }),
      T('ft_member', 'Member of', { hasEnd: true, place: 'none', roles: [{ id: 'org', name: 'Organization', tieTypeId: tie('Member of'), direction: 'this-to-other' }] }),
      T('ft_note', 'Note', { hasDate: false, place: 'none' }),
    ];
  }
  // Which seeded types a category offers first, by the category's name (a fallback when it lists none).
  const DEFAULTS_BY_CATEGORY = {
    person: ['ft_born', 'ft_named', 'ft_had_child', 'ft_died', 'ft_located', 'ft_married', 'ft_present', 'ft_member', 'ft_signed', 'ft_note'],
    event: ['ft_took_place', 'ft_located', 'ft_note'],
    document: ['ft_written', 'ft_adopted', 'ft_located', 'ft_note'],
    organization: ['ft_founded', 'ft_destroyed', 'ft_located', 'ft_ruled_by', 'ft_note'],
    territory: ['ft_founded', 'ft_border', 'ft_ruled_by', 'ft_destroyed', 'ft_note'],
    place: ['ft_founded', 'ft_located', 'ft_destroyed', 'ft_note'],
    route: ['ft_located', 'ft_begins', 'ft_ends', 'ft_note'],
  };

  const SEEDS = seeds(name => name); // the fact types as they come; a role holds the name of its tie type here
  // Every type that comes with the app, as 'factTypes:<id>' and 'linkTypes:<id>'.
  const BUILT_IN = new Set([...SEEDS.map(t => 'factTypes:' + t.id), ...Object.values(TIE_IDS).flat().map(id => 'linkTypes:' + id)]);
  // The versions before 31.12 went by the name: a tie type of the app that he had renamed was not found, and was added once
  // more. So his data can hold it twice, his with the id of the sample data and a second one with the app's own (after an
  // import also the other way round). These are the ids of those he is not shown (Store.linkTypes): of two, the one that
  // nothing uses and that is just as it came; and such a one whose other half he deleted while it was not shown (`both`, see
  // `tombstone` in js/store.js; the last deletion counts).
  // They stay in the data. The other device can use such a row or have changed it, and a deletion made here would win there.
  // `more`: ids in use besides those in the roles.
  function spareTies(d, more = []) {
    const used = new Set([...d.factTypes.flatMap(t => t.roles.map(r => r.tieTypeId)), ...more]), out = new Set();
    const both = id => { const l = (d.deleted || []).filter(x => x.coll === 'linkTypes' && x.id === id); return l.length > 0 && !!l.reduce((a, x) => (x.at >= a.at ? x : a)).both; };
    for (const [name, ids] of Object.entries(TIE_IDS)) if (ids.length > 1) {
      const [own, sample] = ids.map(id => d.linkTypes.find(t => t.id === id)), asItCame = Object.entries(newTie(name)).filter(([k]) => k !== 'id' && k !== 'updatedAt');
      const spare = (t, other) => !!t && !used.has(t.id) && asItCame.every(([k, v]) => t[k] === v) && (!!other || both(otherTie(t.id)));
      if (spare(own, sample)) out.add(own.id); else if (spare(sample, own)) out.add(sample.id);
    }
    return out;
  }
  // For each of them the app's fact types with such a role, in the order in which they decide (Born before "Had child").
  const USED_BY = Object.fromEntries(Object.keys(TIE_IDS).map(name => [name, SEEDS.map(s => [s.id, s.roles.filter(r => r.tieTypeId === name).map(r => r.id)]).filter(x => x[1].length)]));
  // The ids of his tie types that are the app's `name`: the app's own, whatever it is called now, and any that has the name, also
  // one he made himself. Whatever depends on a kind of tie (siblings, the family tree, members) asks this and never compares names.
  // He may have given the app's own another meaning ("Teacher of"). The app's fact type tells (Born for "Parent of", or Had child
  // when Born has none): one that it does not use counts only if it has the name. Where no such fact type uses any, the name
  // decides, if there is one with it that he is shown. (And 'lt_member' always counts: it was known by its id before 31.12, and
  // whoever goes along with a group today goes on doing so.)
  function tieIds(d, name, spare) {
    const there = new Set(d.linkTypes.map(t => t.id)), mine = TIE_IDS[name].filter(id => there.has(id));
    let used = [];
    for (const [id, roles] of USED_BY[name]) {
      const f = d.factTypes.find(t => t.id === id); if (!f) continue;
      used = f.roles.filter(r => roles.includes(r.id) && there.has(r.tieTypeId)).map(r => r.tieTypeId); if (used.length) break;
    }
    const sure = new Set(d.linkTypes.filter(t => String(t.name || '').trim().toLowerCase() === name.toLowerCase()).map(t => t.id));
    for (const id of mine) if (used.includes(id) || id === 'lt_member') sure.add(id);
    if (!used.length) { const no = spare || spareTies(d); if ([...sure].every(id => no.has(id))) mine.forEach(id => sure.add(id)); }
    return sure;
  }
  // Two with one id (the app's own, renamed, and added once more by a version before 31.12): his stays, that is the one that no
  // longer has the name it came with, otherwise the later one. Nothing is lost by it, whatever uses the id goes on using it.
  function oneOfEach(d) {
    const byId = new Map(), renamed = t => !Object.entries(TIE_IDS).some(([name, ids]) => name === t.name && ids.includes(t.id));
    for (const t of d.linkTypes) {
      const u = byId.get(t.id);
      if (!u || (renamed(t) !== renamed(u) ? renamed(t) : (t.updatedAt || 0) > (u.updatedAt || 0))) byId.set(t.id, t);
    }
    d.linkTypes = [...byId.values()];
  }
  // Make sure the seeded fact types (and the tie types they rely on) exist in a data set. Mutates d.
  function ensureSeeds(d, uid) {
    oneOfEach(d);
    const dead = new Set((d.deleted || []).filter(t => t.coll === 'factTypes' || t.coll === 'linkTypes').map(t => t.coll + ':' + t.id));
    const before = !d.factTypes.length && ![...dead].some(k => k.startsWith('factTypes:')); // from before there were facts: its ties are still links
    const spare = spareTies(d, d.links.map(l => l.typeId));
    const tie = name => {
      const ids = tieIds(d, name, spare), t = d.linkTypes.find(x => ids.has(x.id) && !spare.has(x.id)); // (in an import the types of the file come first)
      if (t) return t.id;
      // He deleted it and the app holds a second one that he is not shown, or he gave it another meaning: as if there were none.
      if (d.linkTypes.some(x => TIE_IDS[name].includes(x.id))) return null;
      // One that he deleted stays away, whichever id it had. (Not in such old data: there "Clear everything" deleted those of the sample
      // data, and the fact types that are new to it need theirs.)
      const [own, sample] = TIE_IDS[name];
      if (!dead.has('linkTypes:' + own) && (before || !dead.has('linkTypes:' + sample))) d.linkTypes.push(newTie(name));
      return own;
    };
    for (const s of seeds(tie)) {
      if (d.factTypes.some(f => f.id === s.id) || dead.has('factTypes:' + s.id)) continue;
      d.factTypes.push(Object.assign({ updatedAt: 0 }, s));
    }
    tie('Sibling of'); tie('Half-sibling of');
  }

  // ---------- sex of a person (for brother/sister wording) ----------
  // marker.sex ('male' | 'female' | '') or, failing that, a field called Sex or Gender.
  function sexOf(m) {
    if (m.sex === 'male' || m.sex === 'female') return m.sex;
    for (const [k, v] of Object.entries(m.fields || {})) {
      if (!/^(sex|gender)$/i.test(k.trim()) || typeof v !== 'string') continue;
      const s = v.trim().toLowerCase();
      if (/^(m|male|man|boy)$/.test(s)) return 'male';
      if (/^(f|female|woman|girl)$/.test(s)) return 'female';
    }
    return '';
  }
  function siblingWord(sex, half) { return (half ? 'half-' : '') + (sex === 'male' ? 'brother' : sex === 'female' ? 'sister' : 'sibling'); }

  // Sibling ties follow from "Parent of" ties: two markers with a parent in common are half-siblings,
  // with both parents in common full siblings. Nothing is stored; the ties are rebuilt on every change.
  function deriveSiblings(d, links) {
    const parentTypes = tieIds(d, 'Parent of');
    const one = name => { const ids = tieIds(d, name), own = TIE_IDS[name][0], id = ids.has(own) ? own : [...ids].sort()[0]; return d.linkTypes.find(t => t.id === id); }; // (not the first in the list: its order differs between two devices)
    const full = one('Sibling of'), half = one('Half-sibling of');
    if (!parentTypes.size || !full || !half) return;
    const parentsOf = new Map(); // child → Set(parent)
    for (const l of links) {
      if (!parentTypes.has(l.typeId) || l.fromId === l.toId) continue;
      if (!parentsOf.has(l.toId)) parentsOf.set(l.toId, new Set());
      parentsOf.get(l.toId).add(l.fromId);
    }
    const childrenOf = new Map();
    for (const [c, ps] of parentsOf) for (const p of ps) { if (!childrenOf.has(p)) childrenOf.set(p, new Set()); childrenOf.get(p).add(c); }
    const done = new Set();
    const name = id => { const m = d.markers.find(x => x.id === id); return m ? m.name : '?'; };
    for (const kids of childrenOf.values()) {
      const list = [...kids].sort();
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j], key = a + '|' + b;
        if (done.has(key)) continue; done.add(key);
        const shared = [...parentsOf.get(a)].filter(p => parentsOf.get(b).has(p));
        const isHalf = shared.length < 2;
        const ma = d.markers.find(x => x.id === a), mb = d.markers.find(x => x.id === b);
        links.push({ id: 'sib|' + key, typeId: isHalf ? half.id : full.id, fromId: a, toId: b, label: '', start: '', startMin: '', startMax: '', end: '', endMin: '', endMax: '',
          note: (isHalf ? 'Shared parent: ' : 'Same parents: ') + shared.map(name).join(' and '), sourceId: null, page: '', factId: null, ownerId: null, roleName: '',
          confidence: '', reason: '', derived: true, fromRole: siblingWord(sexOf(ma), isHalf), toRole: siblingWord(sexOf(mb), isHalf) });
      }
    }
  }

  // ---------- conversion from the version-2 layout (Begins/Ends, positions, ties) ----------
  function migrateV2(d) {
    const byName = n => d.factTypes.find(f => f.name.toLowerCase() === String(n || '').toLowerCase());
    const typeForLabel = (label, fallback) => (byName(label) || {}).id || fallback;
    // A tie becomes a fact on its "from" marker. Reuse a seeded fact type when one has exactly that single role
    // (Member of → ft_member, Spouse of → ft_married, Present at → ft_present); otherwise make a type named after the tie.
    const tieFactType = lt => {
      const seeded = d.factTypes.find(f => f.roles.length === 1 && f.roles[0].tieTypeId === lt.id && f.roles[0].direction === 'this-to-other');
      if (seeded) return { typeId: seeded.id, roleId: seeded.roles[0].id };
      const id = 'ft_tie_' + lt.id;
      let ft = d.factTypes.find(f => f.id === id);
      if (!ft) {
        ft = { id, name: lt.name, hasDate: true, hasEnd: true, place: 'none', begins: false, ends: false, details: [], placeFrom: null, updatedAt: 0,
          roles: [{ id: 'other', name: lt.toLabel || (lt.directed ? 'other' : 'with'), tieTypeId: lt.id, direction: 'this-to-other' }] };
        d.factTypes.push(ft);
      }
      return { typeId: ft.id, roleId: 'other' };
    };
    const mapSlot = m => s => {
      if (s === 'start') return 'fact:' + m.id + ':begin';
      if (s === 'end') return 'fact:' + m.id + ':end';
      if (s.startsWith('move:')) return 'fact:' + s.slice(5);
      return s;
    };
    for (const m of d.markers) {
      if (m.facts) continue; // already converted
      m.facts = [];
      if (m.start || m.startLabel) m.facts.push({ id: m.id + ':begin', typeId: typeForLabel(m.startLabel, 'ft_begins'), label: m.startLabel || '', date: m.start || '', dateEnd: '', where: null, placeLabel: '', participants: [], details: {}, note: '', sourceId: null, page: '' });
      if (m.end || m.endLabel) m.facts.push({ id: m.id + ':end', typeId: typeForLabel(m.endLabel, 'ft_ends'), label: m.endLabel || '', date: m.end || '', dateEnd: '', where: null, placeLabel: '', participants: [], details: {}, note: '', sourceId: null, page: '' });
      for (const mv of m.moves || []) {
        const where = mv.coords && mv.coords.length ? { kind: m.kind === 'area' ? 'area' : 'route', coords: mv.coords } : (mv.lat != null && mv.lng != null ? { kind: 'point', lat: mv.lat, lng: mv.lng } : null);
        m.facts.push({ id: mv.id, typeId: m.kind === 'area' ? 'ft_border' : 'ft_located', label: '', date: mv.date || '', dateEnd: '', where, placeLabel: mv.label || '', participants: [], details: {}, note: mv.note || '', sourceId: mv.sourceId || null, page: mv.page || '' });
      }
      const f = mapSlot(m);
      m.pinned = (m.pinned || []).map(f); m.undetermined = (m.undetermined || []).map(f);
      const nd = {}; for (const [k, v] of Object.entries(m.derived || {})) nd[f(k)] = v; m.derived = nd;
    }
    // ties become facts on the "from" marker
    for (const l of d.links || []) {
      const from = d.markers.find(m => m.id === l.fromId), lt = d.linkTypes.find(t => t.id === l.typeId);
      if (!from || !lt || !d.markers.some(m => m.id === l.toId)) continue;
      if (from.facts.some(f => f.id === l.id)) continue;
      const { typeId, roleId } = tieFactType(lt);
      from.facts.push({ id: l.id, typeId, label: l.label || '', date: l.start || '', dateEnd: l.end || '', where: null, placeLabel: '', participants: [{ roleId, markerId: l.toId }], details: {}, note: l.note || '', sourceId: l.sourceId || null, page: l.page || '' });
      (l.pinned || []).forEach(s => from.pinned.push(s === 'start' ? 'fact:' + l.id : 'fact:' + l.id + ':end'));
      (l.undetermined || []).forEach(s => from.undetermined.push(s === 'start' ? 'fact:' + l.id : 'fact:' + l.id + ':end'));
    }
    // time gaps that pointed at old slots
    const remap = ref => {
      if (!ref) return ref;
      if (ref.kind === 'link') {
        const l = (d.links || []).find(x => x.id === ref.id); if (!l) return null;
        return { kind: 'marker', id: l.fromId, slot: ref.slot === 'start' ? 'fact:' + l.id : 'fact:' + l.id + ':end' };
      }
      const m = d.markers.find(x => x.id === ref.id); if (!m) return null;
      return { kind: 'marker', id: ref.id, slot: mapSlot(m)(ref.slot) };
    };
    d.relations = (d.relations || []).map(r => Object.assign({}, r, { from: remap(r.from), to: remap(r.to) })).filter(r => r.from && r.to);
    d.links = [];
    d.version = 3;
  }

  // ---------- derivation ----------
  const typeOf = (d, f) => d.factTypes.find(t => t.id === f.typeId) || null;
  const factLabel = (d, f) => f.label || (typeOf(d, f) || {}).name || 'Fact';
  const dayOf = s => (s ? Dates.toDays(s) : null);
  // Effective dates of a fact: the most-likely date (typed, or the midpoint of earliest/latest) plus its range.
  // A fact's date has three parts: the earliest it can be, the date itself, the latest it can be. The ends are
  // what was typed, tightened by what the ties on them work out (calcMin / calcMax and calcEndMin / calcEndMax,
  // written by the solver in relations.js). `known` says a date was typed or reckoned; without one, `date` is
  // only the middle of the window (or its one end), used to place the fact in order and on the map.
  const laterOf = (a, b) => (!a ? b || '' : !b ? a : (Dates.toDays(a) >= Dates.toDays(b) ? a : b));
  const earlierOf = (a, b) => (!a ? b || '' : !b ? a : (Dates.toDays(a, true) <= Dates.toDays(b, true) ? a : b));
  function when(f) {
    const lo = laterOf(f.dateMin, f.calcMin), hi = earlierOf(f.dateMax, f.calcMax);
    const loEnd = laterOf(f.dateEndMin, f.calcEndMin), hiEnd = earlierOf(f.dateEndMax, f.calcEndMax);
    // (calcAt / calcEndAt, 28.2: where the solver places a date that is not known when the middle of its window
    // would put it before something it must follow)
    const date = f.date || f.calcAt || Dates.midpoint(lo, hi) || '';
    const dateEnd = f.dateEnd || f.calcEndAt || Dates.midpoint(loEnd, hiEnd) || '';
    return { date, min: lo || date, max: hi || date, dateEnd, endMin: loEnd || dateEnd, endMax: hiEnd || dateEnd,
      lo, hi, loEnd, hiEnd, known: !!f.date, knownEnd: !!f.dateEnd,
      approx: !!(lo && hi && lo !== hi), approxEnd: !!(loEnd && hiEnd && loEnd !== hiEnd) };
  }
  // The words for one date: the date with its range when there is one, otherwise its window. No date is made up.
  function whenText(known, date, min, max, lo, hi) {
    if (known && date) return Dates.formatRange(date, min, max);
    if (lo && hi) return Dates.sameDate(lo, hi) ? Dates.formatInput(lo) : `between ${Dates.formatInput(lo)} and ${Dates.formatInput(hi)}`;
    if (lo) return 'after ' + Dates.formatInput(lo);
    if (hi) return 'before ' + Dates.formatInput(hi);
    return '';
  }
  function whenLabel(w, hasEnd) {
    const a = whenText(w.known, w.date, w.min, w.max, w.lo, w.hi);
    const b = hasEnd ? whenText(w.knownEnd, w.dateEnd, w.endMin, w.endMax, w.loEnd, w.hiEnd) : '';
    if (b && b === a && !w.known && !w.knownEnd) return a; // from and until share one window: say it once
    return b ? (a || '?') + ' – ' + b : a;
  }

  // One end of a fact's dates in words: the date, or its window when no date is known. Never a made-up middle.
  const said1 = w => whenText(w.known, w.date, w.min, w.max, w.lo, w.hi);
  const said2 = w => whenText(w.knownEnd, w.dateEnd, w.endMin, w.endMax, w.loEnd, w.hiEnd);
  // Fill marker.start/startLabel/end/endLabel/moves and d.links from every marker's facts. Beside each date that
  // may be only the middle of a window goes a "known" flag and the words to show for it (startKnown / startWhen
  // on a marker, dateKnown / when / whenEnd on a move, startKnown / startWhen / endKnown / endWhen on a tie).
  // Everything it writes is named here: on a marker, and on the document. None of it is stored or synced (Store, "what
  // is stored"). A new one goes into this list; without that it would be stored for nothing.
  const WORKED_OUT = { doc: ['links', 'placeConflicts'], marker: ['moves', 'mirrors',
    'start', 'startMin', 'startMax', 'startLabel', 'startKnown', 'startWhen', 'startOpen', 'startVia', 'startFrom',
    'end', 'endMin', 'endMax', 'endLabel', 'endKnown', 'endWhen', 'endOpen', 'endVia'] };
  function derive(d) {
    const links = [];
    const journeys = []; // facts of a journey type that name a start or an end place: { f, t, w, owner }
    const taken = []; // places a fact gives to the people in a role marked "they go there too": { to, mv }
    for (const m of d.markers) {
      const facts = m.facts || [];
      const W = new Map(facts.map(f => [f.id, when(f)]));
      const dated = facts.filter(f => W.get(f.id).date && dayOf(W.get(f.id).date) != null);
      const begins = dated.filter(f => (typeOf(d, f) || {}).begins).sort((a, b) => dayOf(W.get(a.id).date) - dayOf(W.get(b.id).date));
      const endVal = f => { const t = typeOf(d, f), w = W.get(f.id); return t && t.hasEnd ? (w.dateEnd || w.date) : w.date; };
      const endRange = f => { const t = typeOf(d, f), w = W.get(f.id); return t && t.hasEnd && w.dateEnd ? { min: w.endMin, max: w.endMax } : { min: w.min, max: w.max }; };
      const endsList = facts.filter(f => { const t = typeOf(d, f); if (!t || !t.ends) return false; const v = endVal(f); return v && dayOf(v) != null; });
      endsList.sort((a, b) => dayOf(endVal(b)) - dayOf(endVal(a)));
      const b = begins[0] || facts.find(f => (typeOf(d, f) || {}).begins) || null;
      const e = endsList[0] || facts.find(f => (typeOf(d, f) || {}).ends) || null;
      m.start = b ? (W.get(b.id).date || '') : '';
      m.startMin = b ? (W.get(b.id).min || '') : ''; m.startMax = b ? (W.get(b.id).max || '') : '';
      m.startLabel = b ? factLabel(d, b) : '';
      m.startKnown = b ? W.get(b.id).known : true; m.startWhen = b ? said1(W.get(b.id)) : '';
      m.end = e ? (endVal(e) || '') : '';
      m.endMin = e ? (endRange(e).min || '') : ''; m.endMax = e ? (endRange(e).max || '') : '';
      m.endLabel = e ? factLabel(d, e) : '';
      { const ew = e && W.get(e.id), eu = !!(e && (typeOf(d, e) || {}).hasEnd && ew.dateEnd); m.endKnown = e ? (eu ? ew.knownEnd : ew.known) : true; m.endWhen = e ? (eu ? said2(ew) : said1(ew)) : '';
        // 29.2: a Begins that is not known and has no earliest ("before …") does not say when the marker began, and
        // an Ends that is not known and has no latest ("after …") does not say when it ended. start / end then hold
        // the one date there is, and these flags tell the map (presence, Store.visibleAt) that the marker may be
        // there on the open side of that date. Absent when not so.
        if (b && m.start && !W.get(b.id).known && !W.get(b.id).lo) m.startOpen = true; else delete m.startOpen;
        if (e && m.end && !m.endKnown && !(eu ? ew.hiEnd : ew.hi)) m.endOpen = true; else delete m.endOpen; }
      m.moves = [];
      for (const f of facts) {
        const t = typeOf(d, f);
        if (t && t.journey) journeys.push({ f, t, w: W.get(f.id), owner: m }); // every journey: one with no start, end or stops may still be the longer journey of another
        let where = f.where;
        if (!where && t && t.placeFrom) { const p = (f.participants || []).find(x => x.roleId === t.placeFrom); if (p) where = { kind: 'marker', markerId: p.markerId }; }
        if (!where) continue;
        const w = W.get(f.id);
        const mv = { id: f.id, ends: !!(t && t.ends), dateEndKnown: t && t.hasEnd ? w.knownEnd : true, dateKnown: w.known, when: said1(w), whenEnd: t && t.hasEnd ? said2(w) : '', date: w.date, dateMin: w.min, dateMax: w.max, dateEnd: t && t.hasEnd ? w.dateEnd : '', dateEndMin: t && t.hasEnd ? w.endMin : '', dateEndMax: t && t.hasEnd ? w.endMax : '',
          lat: null, lng: null, coords: null, atMarkerId: null, label: f.placeLabel || '', note: f.note || '', sourceId: f.sourceId || null, page: f.page || '', factLabel: factLabel(d, f), confidence: f.confidence || '', reason: f.reason || '' };
        if (where.kind === 'point') { mv.lat = where.lat; mv.lng = where.lng; }
        else if (where.kind === 'area' || where.kind === 'route') { mv.coords = where.coords; mv.extent = where.extent || null; mv.rough = where.rough || []; mv.extentRough = where.extentRough || []; }
        else if (where.kind === 'marker') { mv.atMarkerId = where.markerId; if (!mv.label) { const o = d.markers.find(x => x.id === where.markerId); mv.label = o ? o.name : ''; } }
        else continue;
        m.moves.push(mv);
        // a role marked "they go there too": everyone named in it is at the same place over the same dates
        if (t) for (const p of f.participants || []) {
          const role = t.roles.find(r => r.id === p.roleId);
          if (!role || !role.goes || !p.markerId || p.markerId === m.id || p.markerId === mv.atMarkerId) continue;
          if (taken.some(x => x.to === p.markerId && x.mv.id === mv.id)) continue; // named twice in one fact
          taken.push({ to: p.markerId, mv: Object.assign({}, mv, { sharedFrom: m.id }) });
        }
      }
      m.moves.sort((a, b) => (dayOf(a.date) ?? -Infinity) - (dayOf(b.date) ?? -Infinity));
      for (const f of facts) {
        const t = typeOf(d, f); if (!t) continue;
        for (const p of f.participants || []) {
          const role = t.roles.find(r => r.id === p.roleId); if (!role || !role.tieTypeId || !p.markerId) continue;
          if (!d.markers.some(x => x.id === p.markerId) || !d.linkTypes.some(x => x.id === role.tieTypeId)) continue;
          const toOther = role.direction !== 'other-to-this';
          const w = W.get(f.id);
          links.push({ id: `${f.id}|${role.id}|${p.markerId}`, typeId: role.tieTypeId, fromId: toOther ? m.id : p.markerId, toId: toOther ? p.markerId : m.id,
            startKnown: w.known, startWhen: said1(w), endKnown: w.knownEnd, endWhen: t.hasEnd ? said2(w) : '', label: f.label || '', start: w.date || '', startMin: w.min || '', startMax: w.max || '', end: t.hasEnd ? (w.dateEnd || '') : '', endMin: t.hasEnd ? (w.endMin || '') : '', endMax: t.hasEnd ? (w.endMax || '') : '',
            note: f.note || '', sourceId: f.sourceId || null, page: f.page || '', factId: f.id, ownerId: m.id, roleName: role.name, confidence: f.confidence || '', reason: f.reason || '' });
        }
      }
    }
    if (taken.length) { // every marker's own places are in: now the places others take them to
      const byId = new Map(d.markers.map(x => [x.id, x])), touched = new Set();
      for (const x of taken) { const o = byId.get(x.to); if (o) { o.moves.push(x.mv); touched.add(o); } }
      for (const o of touched) o.moves.sort((a, b) => (dayOf(a.date) ?? -Infinity) - (dayOf(b.date) ?? -Infinity));
    }
    const covered = journeys.length ? deriveJourneys(d, journeys) : new Set(); // "<factId>|<markerId>": placed by the longer journey instead
    deriveSiblings(d, links);
    deriveMirrors(d, covered);
    deriveMemberFacts(d, links); // 20.2, before the places: a group's Ends may come from the group above it
    deriveMembers(d, links); // last: it reads every marker's finished places and its Begins / Ends
    d.links = links;
  }

  // ---------- facts that apply to the members (20.2) ----------
  // A fact type ticked "applies to its members" (t.toMembers): a fact of it on a group is a fact of everyone who is
  // a member of the group on the fact's date (the "Member of" tie, at any depth), except those the fact names in
  // f.except (marker ids). Leaving out a member group leaves out those who are members only through it. A fact
  // with no date reaches every member. Where a member is does not count (a split, 20.3, is still a member).
  //  * Each reached member gets a line in `mirrors` (id "member|<factId>|<memberId>", `member: true`, `viaGroup` =
  //    the group they are a member of on the way down), so it shows wherever a mirrored fact shows.
  //  * A type that begins / ends the marker begins / ends the member too, unless a fact of the member's own is of
  //    a type that begins / ends it (own facts are kept; so is a birth taken from a parent's fact). The earliest
  //    Begins and the latest Ends of the group facts count, as with a marker's own. `startVia` / `endVia` = the
  //    group; absent when not so.
  // Nothing is stored. f.except also takes a member out of the places the fact gives the group (deriveMembers).
  const memberIndex = (d, links) => { // group id -> the membership ties that point at it
    const types = tieIds(d, 'Member of'), idx = new Map();
    for (const l of links) if (types.has(l.typeId) && l.fromId !== l.toId) { if (!idx.has(l.toId)) idx.set(l.toId, []); idx.get(l.toId).push(l); }
    return idx;
  };
  function reached(idx, gid, f) { // Map(member id -> the group they are a member of, on the way down from gid)
    const w = when(f), lo = w.date ? dayOf(w.date) : null, hi = w.date ? Dates.toDays(w.date, true) : null;
    const exc = new Set(f.except || []), out = new Map();
    const walk = g => {
      for (const l of idx.get(g) || []) {
        const id = l.fromId;
        if (id === gid || out.has(id) || exc.has(id)) continue;
        if (lo != null) { const a = l.start ? dayOf(l.start) : null, b = l.end ? Dates.toDays(l.end, true) : null; if ((a != null && a > hi) || (b != null && b < lo)) continue; } // not a member on that date
        out.set(id, g);
        walk(id);
      }
    };
    walk(gid);
    return out;
  }
  function deriveMemberFacts(d, links) {
    for (const m of d.markers) { delete m.startVia; delete m.endVia; }
    const ticked = new Set(d.factTypes.filter(t => t.toMembers).map(t => t.id));
    if (!ticked.size) return;
    const idx = memberIndex(d, links);
    if (!idx.size) return;
    const byId = new Map(d.markers.map(m => [m.id, m]));
    const B = new Map(), E = new Map(); // member id -> the group facts that would begin / end it
    const note = (map, id, x) => { if (!map.has(id)) map.set(id, []); map.get(id).push(x); };
    for (const G of d.markers) {
      if (!idx.has(G.id)) continue;
      for (const f of G.facts || []) {
        if (!ticked.has(f.typeId)) continue;
        const t = typeOf(d, f), w = when(f);
        let place = f.placeLabel || '';
        if (!place && f.where && f.where.kind === 'marker') { const o = byId.get(f.where.markerId); place = o ? o.name : ''; }
        else if (!place && f.where && f.where.kind === 'point') place = `${(+f.where.lat).toFixed(2)}, ${(+f.where.lng).toFixed(2)}`;
        else if (!place && f.where && f.where.coords) place = `${f.where.coords.length}-point ${f.where.kind}`;
        for (const [mid, via] of reached(idx, G.id, f)) {
          const M = byId.get(mid); if (!M) continue;
          const vg = byId.get(via);
          M.mirrors.push({ id: `member|${f.id}|${mid}`, member: true, viaGroup: via, word: via === G.id ? 'As a member of' : `As a member of ${vg ? vg.name : '?'}, a member of`, roleId: null, markerId: G.id, factId: f.id, factTitle: factLabel(d, f), birth: false,
            date: w.date || '', dateMin: w.min || '', dateMax: w.max || '', dateEnd: t.hasEnd ? (w.dateEnd || '') : '', dateEndMin: t.hasEnd ? (w.endMin || '') : '', dateEndMax: t.hasEnd ? (w.endMax || '') : '',
            when: whenLabel(w, !!t.hasEnd), known: w.known, open: !w.known && !w.lo,
            startAt: t.journey ? f.startAt || null : null, endAt: t.journey ? f.endAt || null : null, stops: t.journey && f.stops ? f.stops : null, joinAt: null, leaveAt: null, partOf: t.journey && f.partOf || null, covered: false, placed: false,
            place, details: Object.assign({}, f.details || {}), note: f.note || '', sourceId: f.sourceId || null, page: f.page || '', confidence: f.confidence || '', reason: f.reason || '' });
          if (t.begins) note(B, mid, { f, t, w, G });
          if (t.ends) note(E, mid, { f, t, w, G });
        }
      }
    }
    const ownHas = (M, key) => (M.facts || []).some(f => (typeOf(d, f) || {})[key]);
    for (const [mid, list] of B) {
      const M = byId.get(mid);
      if (M.start || ownHas(M, 'begins')) continue;
      const x = list.filter(y => y.w.date && dayOf(y.w.date) != null).sort((a, b) => dayOf(a.w.date) - dayOf(b.w.date))[0];
      if (!x) continue;
      M.start = x.w.date; M.startMin = x.w.min || ''; M.startMax = x.w.max || ''; M.startLabel = factLabel(d, x.f);
      M.startKnown = x.w.known; M.startWhen = said1(x.w); M.startVia = x.G.id;
      if (!x.w.known && !x.w.lo) M.startOpen = true; else delete M.startOpen;
    }
    const val = x => (x.t.hasEnd ? (x.w.dateEnd || x.w.date) : x.w.date);
    for (const [mid, list] of E) {
      const M = byId.get(mid);
      if (ownHas(M, 'ends')) continue;
      const x = list.filter(y => val(y) && dayOf(val(y)) != null).sort((a, b) => dayOf(val(b)) - dayOf(val(a)))[0];
      if (!x) continue;
      const eu = !!(x.t.hasEnd && x.w.dateEnd);
      M.end = val(x); M.endMin = (eu ? x.w.endMin : x.w.min) || ''; M.endMax = (eu ? x.w.endMax : x.w.max) || ''; M.endLabel = factLabel(d, x.f);
      M.endKnown = eu ? x.w.knownEnd : x.w.known; M.endWhen = eu ? said2(x.w) : said1(x.w); M.endVia = x.G.id;
      if (!M.endKnown && !(eu ? x.w.hiEnd : x.w.hi)) M.endOpen = true; else delete M.endOpen;
    }
  }

  // ---------- members follow their group (20.1) ----------
  // While a marker is a member of a group, the group's places are its places too. A membership is a tie of the
  // type "Member of", whichever fact type and side made it ("Member of" on the person, a fact such as "Members"
  // on the group): the member is the tie's "from" end. One tie is one spell (its From and Until; none = all time;
  // ties that overlap count as one spell), cut to the group's own Begins and Ends when it has them.
  // Each place of the group that falls inside a spell is copied onto the member (id "<moveId>~in~<groupId>~<n>",
  // `viaGroup` = the group, `srcFact` = the fact it comes from, `sharedFrom` = the marker that fact is on). The
  // copies are never stored. How a member's own places and the group's are weighed (20.3, his answer of 24 Dec 2026):
  //  * a split: a dated place of the member's own, somewhere other than where the group is that day, takes the
  //    member away from the group until he says otherwise: that place's Until (a copy of the group's place of
  //    that day follows it), or the From of a membership tie dated after it. No copy is made in between;
  //  * not a split: an own place with no date (it hands over to the group's first dated place, as any place
  //    does); an own place that is the group's place of that day; an own place from a fact that places the group
  //    too (both travel on one journey). But when the group's part of such a journey goes on after the member's
  //    has stopped ("leaves at"), the member is split from the group's first place they are not at;
  //  * a conflict: an own place and a copy begin on the same day (or neither has a date) at different places.
  //    The confidence of the own place's fact is set against that of the membership tie (high, reasonable, not
  //    graded, low, none). Own higher: a split. Tie higher: the own place is taken out of `moves` (`overruled`).
  //    Equal: nothing is chosen. It goes into `d.placeConflicts`, the own place gets `track: 'own'` and the
  //    copies made while it stands get `track: 'grp:<groupId>'`, all with `unsure: true`. Moves on different
  //    tracks do not end one another (map.js `locationsAt`, ui.js `whereRows`), so the member is drawn at both;
  //    a move with no track ends both. A group that is not a pin gives no conflict: the own place is taken;
  //  * a journey's start place ("from the beginning") is not copied to a member whom a place of their own
  //    puts somewhere before the journey sets out;
  //  * someone the group's fact itself places (a role ticked "they go there too", the pin the fact is on) gets no
  //    copy from that fact: the fact's own rules ("joins at", "leaves at", "part of") have already placed them;
  //  * at a spell's Until the copy ends (its `dateEnd`): the member drops off the group's pin and is not drawn
  //    until a place of its own or the next spell says where it is;
  //  * left out of a fact (its Except box, f.except, 20.2): left behind from the day that fact first places the
  //    group, until a membership From dated after it (a block, as for a split). The copy of where the group was
  //    before simply goes on. An undated place of such a fact (a journey's start) is not copied at all.
  // A group that is not a pin (a country drawn as an area) does not move: its members are "at / inside" it for the
  // spell. Only a pin is carried. Groups inside groups: a group's own groups are done first, so its finished
  // places reach its members. Memberships that run in a circle (A in B, B in A) are all left out.
  function deriveMembers(d, links) {
    d.placeConflicts = []; // a member at two places at the same time (20.3); derived, like d.links
    const types = tieIds(d, 'Member of');
    if (!types.size) return;
    const byId = new Map(d.markers.map(m => [m.id, m]));
    const groupsOf = new Map(); // member id -> Map(group id -> its membership ties)
    for (const l of links) {
      if (!types.has(l.typeId) || l.fromId === l.toId) continue;
      const M = byId.get(l.fromId), G = byId.get(l.toId);
      if (!M || !G || M.kind !== 'pin') continue;
      if (!groupsOf.has(M.id)) groupsOf.set(M.id, new Map());
      const gs = groupsOf.get(M.id);
      if (!gs.has(G.id)) gs.set(G.id, []);
      gs.get(G.id).push(l);
    }
    if (!groupsOf.size) return;
    const above = (from, to, seen) => { // is `to` one of the groups `from` belongs to, at any depth?
      if (from === to) return true;
      if (seen.has(from)) return false;
      seen.add(from);
      for (const g of (groupsOf.get(from) || new Map()).keys()) if (above(g, to, seen)) return true;
      return false;
    };
    const circle = [];
    for (const [mid, gs] of groupsOf) for (const gid of gs.keys()) if (above(gid, mid, new Set())) circle.push([mid, gid]);
    for (const [mid, gid] of circle) groupsOf.get(mid).delete(gid);

    const NEG = -Infinity, POS = Infinity;
    // one end of a stay: { day, date, min, max, known, said }; null = no date (from the beginning / no end)
    const pt = (date, min, max, known, said, end) => { if (!date) return null; const day = end ? Dates.toDays(date, true) : dayOf(date); return day == null ? null : { day, date, min: min || date, max: max || date, known: known !== false, said: said || '' }; };
    const startOf = mv => pt(mv.date, mv.dateMin, mv.dateMax, mv.dateKnown, mv.when);
    const endOf = mv => pt(mv.dateEnd, mv.dateEndMin, mv.dateEndMax, mv.dateEndKnown, mv.whenEnd, true);
    const asStart = p => (p ? { date: p.date, dateMin: p.min, dateMax: p.max, dateKnown: p.known, when: p.said } : { date: '', dateMin: '', dateMax: '', dateKnown: true, when: '' });
    const asEnd = p => (p ? { dateEnd: p.date, dateEndMin: p.min, dateEndMax: p.max, dateEndKnown: p.known, whenEnd: p.said } : { dateEnd: '', dateEndMin: '', dateEndMax: '', dateEndKnown: true, whenEnd: '' });
    const dayS = p => (p ? p.day : NEG), dayE = p => (p ? p.day : POS);
    const dayM = mv => (mv.date ? dayOf(mv.date) ?? NEG : NEG); // where a place stands in the list (no date = from the beginning)
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const hasPlace = mv => !!mv.atMarkerId || !!(mv.coords && mv.coords.length) || (mv.lat != null && mv.lng != null && mv.lat !== '' && mv.lng !== '');
    const named = new Map(); // fact id -> the markers the fact itself places: the marker it is on, everyone in a role ticked "they go there too"
    const isJourney = new Set(); // the ids of the facts of a journey type
    const exc = new Map(); // fact id -> the markers its Except box names (20.2)
    for (const m of d.markers) for (const f of m.facts || []) {
      const t = typeOf(d, f), s = new Set([m.id]);
      if (t) for (const p of f.participants || []) { const r = t.roles.find(x => x.id === p.roleId); if (r && r.goes && p.markerId) s.add(p.markerId); }
      named.set(f.id, s);
      if (t && t.journey) isJourney.add(f.id);
      if (f.except && f.except.length) exc.set(f.id, new Set(f.except));
    }

    const RANK = { high: 4, reasonable: 3, '': 2, low: 1, none: 0 }; // confidence, with "not graded" in the middle
    const rank = c => (RANK[c || ''] != null ? RANK[c || ''] : 2);
    const pointOf = mv => { // a point to compare two places by: its own, or that of the pin it is at
      if (mv.lat != null && mv.lat !== '' && mv.lng != null && mv.lng !== '') return [+mv.lat, +mv.lng];
      const o = mv.atMarkerId && byId.get(mv.atMarkerId);
      const q = o && o.kind === 'pin' && o.moves.find(x => !x.viaGroup && x.lat != null && x.lat !== '' && x.lng != null && x.lng !== '');
      return q ? [+q.lat, +q.lng] : null;
    };
    const samePlace = (a, b) => {
      if (a.atMarkerId && a.atMarkerId === b.atMarkerId) return true;
      const ca = !!(a.coords && a.coords.length), cb = !!(b.coords && b.coords.length);
      if (ca || cb) return ca && cb && JSON.stringify(a.coords) === JSON.stringify(b.coords);
      const p = pointOf(a), q = pointOf(b);
      return !!(p && q) && Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6;
    };
    const sameTrack = (a, b) => !a.track || !b.track || a.track === b.track;
    const placeSaid = mv => { const o = mv.atMarkerId && byId.get(mv.atMarkerId); return o ? o.name : mv.coords && mv.coords.length ? 'on the way' + (mv.label ? ' (' + mv.label + ')' : '') : mv.label || `${(+mv.lat).toFixed(2)}, ${(+mv.lng).toFixed(2)}`; };
    const factOf = mv => mv.srcFact || mv.journeyOf || mv.id;

    const copies = (M, G, ls, own) => {
      const lifeA = G.start && !G.startOpen ? pt(G.start, G.startMin, G.startMax, G.startKnown, G.startWhen) : null;
      const lifeB = G.end && !G.endOpen ? pt(G.end, G.endMin, G.endMax, G.endKnown, G.endWhen, true) : null;
      let spells = [];
      for (const l of ls) {
        let A = pt(l.start, l.startMin, l.startMax, l.startKnown, l.startWhen), B = pt(l.end, l.endMin, l.endMax, l.endKnown, l.endWhen, true);
        if (lifeA && dayS(lifeA) > dayS(A)) A = lifeA;
        if (lifeB && dayE(lifeB) < dayE(B)) B = lifeB;
        if (dayS(A) <= dayE(B)) spells.push({ A, B });
      }
      spells.sort((p, q) => cmp(dayS(p.A), dayS(q.A)));
      spells = spells.reduce((acc, s) => { // spells that overlap are one spell
        const last = acc[acc.length - 1];
        if (last && dayS(s.A) <= dayE(last.B)) { if (dayE(s.B) > dayE(last.B)) last.B = s.B; } else acc.push(s);
        return acc;
      }, []);
      // every From of a membership says "with the group from here": it ends a split, also inside a longer spell
      const joins = ls.map(l => pt(l.start, l.startMin, l.startMax, l.startKnown, l.startWhen)).filter(Boolean).sort((a, b) => a.day - b.day);
      const gIds = new Set(G.moves.map(g => g.id)), ownIds = new Set(own.map(o => o.id));
      const mine = own.filter(o => !gIds.has(o.id) && !o.overruled); // not the places a shared fact gives to both
      const mineDated = mine.filter(o => o.date && dayOf(o.date) != null).sort((a, b) => dayM(a) - dayM(b));
      // the group's stays: each place from its date to its own Until, else to the group's next dated place
      const segs = [], left = new Map(); // left: fact id -> the day it first places the group, for a member it leaves out
      if (G.kind === 'pin') {
        const gm = G.moves.filter(hasPlace).sort((a, b) => cmp(dayM(a), dayM(b)));
        gm.forEach((g, i) => {
          if (g.ends || g.atMarkerId === M.id) return; // where the group ended is not a stay; the group at the member itself
          const src = factOf(g);
          let out = false; // left out of this fact (20.2)
          if (named.has(src) && named.get(src).has(M.id)) return;
          if (exc.has(src) && exc.get(src).has(M.id)) { // named in its Except box: a dated stay is kept for the block below to cut, so that someone who rejoins during it is there
            if (!(g.date && dayOf(g.date) != null)) return;
            left.set(src, Math.min(left.has(src) ? left.get(src) : POS, dayM(g)));
            out = true;
          }
          if (g.journeyStart) { // the start of a journey is for someone nothing else places before it sets out
            const from = Math.min(...gm.filter(x => x !== g && factOf(x) === src && x.date).map(dayM));
            if (own.some(o => dayM(o) <= from)) return;
          }
          const e = endOf(g), nx = e ? null : gm.slice(i + 1).find(x => x.date && dayOf(x.date) != null && sameTrack(x, g));
          segs.push({ g, src, s: startOf(g), e, en: e ? e.day : nx ? dayOf(nx.date) : POS, out });
        });
      } else if (ls.length) {
        const l = ls[0];
        segs.push({ src: null, s: null, e: null, en: POS, g: { id: G.id, ends: false, dateEndKnown: true, dateKnown: true, when: '', whenEnd: '', date: '', dateMin: '', dateMax: '', dateEnd: '', dateEndMin: '', dateEndMax: '',
          lat: null, lng: null, coords: null, atMarkerId: G.id, label: G.name, note: '', sourceId: l.sourceId || null, page: l.page || '', factLabel: '', confidence: l.confidence || '', reason: l.reason || '' } });
      }
      let pieces = []; // each stay of the group, cut to a spell: { sg, x, xP, y, yP, kind }
      for (const sp of spells) for (const sg of segs) {
        const x = Math.max(dayS(sg.s), dayS(sp.A)), xP = dayS(sg.s) >= dayS(sp.A) ? sg.s : sp.A;
        const inside = sg.en <= dayE(sp.B); // the stay ends before the spell does
        const y = inside ? sg.en : dayE(sp.B), kind = inside ? (sg.e ? 'own' : 'next') : 'spell', yP = inside ? sg.e : sp.B;
        if (x > y || (x === y && kind === 'next')) continue;
        pieces.push({ sg, x, xP, y, yP, kind });
      }
      // the member's own places: which split them from the group, which are in conflict with it
      const tieAt = day => ls.filter(l => { const a = l.start ? dayOf(l.start) : null, b = l.end ? Dates.toDays(l.end, true) : null; return (a == null || a <= day) && (b == null || day <= b); })
        .sort((p, q) => rank(q.confidence) - rank(p.confidence))[0] || ls[0];
      const blocks = []; // { d, e, eP, sP, conf }: no copy from d to e; conf = nothing chosen, the copies there are unsure
      for (const o of mine) {
        const od = dayM(o), eOwn = endOf(o);
        const starts = pieces.filter(p => p.x === od && !p.drop && !p.sg.out && !samePlace(p.sg.g, o)); // the group says another place from the same day
        let verdict = 'own';
        if (starts.length && G.kind === 'pin') {
          const tie = tieAt(od), a = rank(o.confidence), b = rank(tie.confidence);
          verdict = a > b ? 'own' : b > a ? 'group' : 'both';
          if (verdict === 'both') {
            const g = starts[0].sg.g;
            d.placeConflicts.push({ key: `place|${M.id}|${G.id}|${o.id}`, memberId: M.id, groupId: G.id, date: o.date || '', when: o.when || '',
              own: { markerId: o.sharedFrom || M.id, factId: o.journeyOf || o.id, label: o.factLabel || '', place: placeSaid(o), sourceId: o.sourceId || null, page: o.page || '', confidence: o.confidence || '', reason: o.reason || '' },
              grp: { markerId: g.sharedFrom || G.id, factId: starts[0].sg.src, label: g.factLabel || '', place: placeSaid(g) },
              tie: { markerId: tie.ownerId, factId: tie.factId, sourceId: tie.sourceId || null, page: tie.page || '', confidence: tie.confidence || '', reason: tie.reason || '' } });
            o.track = 'own'; o.unsure = true;
          }
        }
        if (verdict === 'group') { o.overruled = G.id; continue; }
        if (!isFinite(od) && !eOwn) { // no date and no Until: it hands over to the group's first dated place
          for (const p of starts) { if (verdict === 'both') p.conf = true; else p.drop = true; }
          continue;
        }
        if (!eOwn && !starts.length && segs.some(sg => dayS(sg.s) <= od && od < sg.en && samePlace(sg.g, o))) continue; // where the group is: together
        const join = joins.find(j => j.day > od);
        let e = eOwn ? eOwn.day : join ? join.day : POS, eP = eOwn || join || null;
        if (verdict === 'both') { const o2 = mineDated.find(x => dayM(x) > od && dayM(x) < e); if (o2) { e = dayM(o2); eP = startOf(o2); } } // unsure only until their next own place
        if (od <= e) blocks.push({ d: od, e, eP, sP: startOf(o), conf: verdict === 'both' });
      }
      // a traveller on the group's own journey who is not there when the group goes on ("leaves at" a stop)
      for (const F of new Set(own.filter(o => gIds.has(o.id)).map(o => o.journeyOf || o.id))) {
        if (!isJourney.has(F)) continue;
        const last = Math.max(...own.filter(o => (o.journeyOf || o.id) === F).map(dayM));
        const on = G.moves.filter(g => (g.journeyOf || g.id) === F && !ownIds.has(g.id) && dayM(g) > last).map(dayM);
        if (!on.length) continue;
        const dd = Math.min(...on), join = joins.find(j => j.day > dd);
        blocks.push({ d: dd, e: join ? join.day : POS, eP: join || null, sP: null, conf: false });
      }
      // left out of a fact of the group (20.2): left behind, until a later membership From
      for (const dd of left.values()) { const join = joins.find(j => j.day > dd); blocks.push({ d: dd, e: join ? join.day : POS, eP: join || null, sP: null, conf: false }); }
      blocks.sort((a, b) => cmp(a.d, b.d));
      for (const b of blocks) pieces = pieces.flatMap(p => {
        if (p.drop || b.e <= p.x || b.d >= p.y) return [p];
        const r = [];
        if (b.d > p.x) r.push(Object.assign({}, p, { y: b.d, yP: null, kind: 'away' }));
        if (b.conf) r.push(Object.assign({}, p, { conf: true }, b.d > p.x ? { x: b.d, xP: b.sP } : {}, b.e < p.y ? { y: b.e, yP: null, kind: 'away' } : {}));
        if (b.e < p.y) r.push(Object.assign({}, p, { x: b.e, xP: b.eP, conf: false }));
        return r;
      });
      const out = [];
      let n = 0;
      for (const p of pieces) {
        if (p.drop) continue;
        const c = Object.assign({}, p.sg.g, asStart(p.xP), asEnd(p.kind === 'own' || p.kind === 'spell' ? p.yP : null),
          { id: `${p.sg.g.id}~in~${G.id}~${n++}`, viaGroup: G.id, srcFact: p.sg.src, sharedFrom: p.sg.g.sharedFrom || G.id });
        if (p.conf) { c.track = 'grp:' + G.id; c.unsure = true; }
        out.push(c);
      }
      // a copy that begins on the same day at the same place as a place of their own: the two agree, said once
      return out.filter(c => !own.some(o => dayM(o) === dayM(c) && samePlace(o, c)));
    };

    const done = new Set();
    const place = M => {
      if (done.has(M.id)) return;
      done.add(M.id);
      const gs = groupsOf.get(M.id);
      if (!gs || !gs.size) return;
      const own = M.moves.filter(hasPlace), add = [];
      for (const [gid, ls] of gs) { const G = byId.get(gid); place(G); add.push(...copies(M, G, ls, own)); } // the group's own groups first
      if (own.some(o => o.overruled)) M.moves = M.moves.filter(mv => !mv.overruled); // the membership is graded above it
      if (!add.length) return;
      M.moves.push(...add);
      M.moves.sort((a, b) => cmp(dayM(a), dayM(b)));
    };
    for (const m of d.markers) place(m);
  }

  // ---------- journeys ----------
  // A fact whose type is ticked "a journey" can name a start place and an end place (f.startAt / f.endAt, marker
  // ids). Its travellers are then at the start before it, wherever the fact itself puts them during it (the
  // route), and at the end place after it, with no fact or tie of their own. Travellers: everyone in a role
  // ticked "they go there too", and the marker the fact is on when that is a pin (a route or an area does not
  // travel along itself). The places are added to each traveller's moves with ids "<factId>~start" and
  // "<factId>~end" and are never stored.
  //  * The arrival is dated by the fact's Until (its From when there is no Until) and carries that date's window.
  //  * A traveller's own dated place after From and up to the arrival means they left the party: their stay on the
  //    route stops there and they get no arrival from the journey.
  //  * The start place is given only to a traveller whom nothing else places before From.
  //  * A journey with no date and no window places nobody at its start or end.
  // Places along the way (f.stops, section 19): at a stop the travellers are there from its arrived date to its left
  // date ("<factId>~at~<stopId>") and on the route between stops. For that, a traveller's copy of the route is
  // cut into legs ("<factId>~leg0", "~leg1", …); the route marker's own move stays whole, so the line is drawn
  // for the whole journey. A stop with no arrived date or window places nobody; a stop with no left date lasts
  // until the next dated place. With no route drawn they stay at each place until they reach the next.
  // ---------- one journey after another (28.1, 28.2) ----------
  // For one traveller, a journey that sets out from the place where another of their journeys arrives comes after
  // it. Returns the pairs [{ a, b, who }]: a before b, each { m, f, t } (marker, fact, fact type), `who` the ids
  // of the travellers who make a to its end and b from its start ("leaves at" / "joins at" a stop takes one out).
  // Not said:
  //  * when the dates already known say the opposite for certain (a arrives after b has set out: a way back);
  //  * where the places do not tell which came first (there and back with nothing before or after it);
  //  * between a journey and the longer one it is part of.
  // Which came first is read off all of a traveller's journeys together (28.4, orderOf below), so that there and
  // back (Negev to Egypt, Egypt to Negev) is in order when a journey before or after it settles it.
  // Used by deriveJourneys below (which start is "from the beginning") and by Relations (the limit the app keeps).
  // It is asked on every change, and its answer changes only with the journeys, so the last one is kept.
  let orderMemo = { sig: null, pairs: [] };
  function journeyOrder(d) {
    const list = [];
    for (const m of d.markers) for (const f of m.facts || []) {
      const t = typeOf(d, f);
      if (!t || !t.journey || t.hasDate === false || (!f.startAt && !f.endAt)) continue;
      const toEnd = new Set(), fromStart = new Set();
      if (m.kind === 'pin') { toEnd.add(m.id); fromStart.add(m.id); }
      for (const p of f.participants || []) {
        const r = t.roles.find(x => x.id === p.roleId); if (!r || !r.goes || !p.markerId) continue;
        if (!p.leaveAt) toEnd.add(p.markerId);
        if (!p.joinAt) fromStart.add(p.markerId);
      }
      list.push({ m, f, t, toEnd, fromStart });
    }
    const sig = JSON.stringify(list.map(j => [j.m.id, j.f.id, j.f.startAt || '', j.f.endAt || '', [...j.toEnd].sort(), [...j.fromStart].sort(), j.f.partOf ? j.f.partOf.factId : '', j.t.hasEnd ? 1 : 0,
      j.f.date || '', j.f.dateMin || '', j.f.dateMax || '', j.f.dateEnd || '', j.f.dateEndMin || '', j.f.dateEndMax || '']));
    if (orderMemo.sig !== sig) orderMemo = { sig, pairs: orderPairs(list) };
    return orderMemo.pairs.map(p => ({ a: list[p.a], b: list[p.b], who: p.who }));
  }
  // The pairs as places in `list`: [{ a, b, who }]. Each traveller's journeys are put in order on their own
  // (orderOf); a pair holds for the travellers it came out for.
  function orderPairs(list) {
    // a certainly arrives after b has set out, going by what is known (not by what limits worked out)
    const certainAfter = (a, b) => {
      const arr = a.t.hasEnd ? (a.f.dateEndMin || a.f.dateEnd) : (a.f.dateMin || a.f.date), dep = b.f.dateMax || b.f.date;
      return !!(arr && dep) && Dates.toDays(arr) != null && Dates.toDays(dep, true) != null && Dates.toDays(arr) > Dates.toDays(dep, true);
    };
    const partRel = (a, b) => !!((a.f.partOf && a.f.partOf.factId === b.f.id) || (b.f.partOf && b.f.partOf.factId === a.f.id));
    const everyone = new Set();
    for (const j of list) { for (const x of j.toEnd) everyone.add(x); for (const x of j.fromStart) everyone.add(x); }
    const found = new Map(), done = new Map(); // 'a|b' -> who; and the answer for one set of journeys, worked out once
    for (const T of everyone) {
      let mine = [];
      list.forEach((j, i) => { if (j.toEnd.has(T) || j.fromStart.has(T)) mine.push(i); });
      // a short journey that is part of a longer one T also makes: the longer one places T
      mine = mine.filter(i => { const p = list[i].f.partOf; return !(p && mine.some(k => k !== i && list[k].f.id === p.factId)); });
      if (mine.length < 2) continue;
      const key = mine.map(i => i + (list[i].toEnd.has(T) ? 'e' : '') + (list[i].fromStart.has(T) ? 's' : '')).join(',');
      if (!done.has(key)) done.set(key, orderOf(mine.map(i => list[i]), T, certainAfter, partRel).map(([x, y]) => [mine[x], mine[y]]));
      for (const [a, b] of done.get(key)) { const k = a + '|' + b; if (!found.has(k)) found.set(k, new Set()); found.get(k).add(T); }
    }
    const edges = [...found].map(([k, who]) => { const [a, b] = k.split('|').map(Number); return { a, b, who }; });
    // two travellers may be led to opposite orders: what then lies on a loop says nothing
    const next = new Map();
    for (const e of edges) { if (!next.has(e.a)) next.set(e.a, []); next.get(e.a).push(e.b); }
    const reaches = (from, to) => { const seen = new Set([from]), todo = [from]; while (todo.length) { const x = todo.pop(); for (const y of next.get(x) || []) { if (y === to) return true; if (!seen.has(y)) { seen.add(y); todo.push(y); } } } return false; };
    return edges.filter(e => !reaches(e.b, e.a));
  }
  // The order of one traveller's journeys `js`, as pairs of places in js: x before y, for journeys where y sets out
  // from the place where x arrives. A traveller is in one place at a time, so their journeys stand in a row, and
  // the row to believe is the one with the fewest breaks: places where one journey ends and the next sets out
  // from somewhere else (a journey not entered). A pair is said only when x comes before y in every such row.
  // So Bethel to Negev, Negev to Egypt, Egypt to Negev, Negev to Bethel can only be made in that order, though it
  // is there and back twice over; Negev to Egypt and Egypt to Negev alone could be made either way round, and
  // nothing is said. What is certainly later by its known dates is kept later. Where that cannot be worked out
  // (more than 28 journeys, or too many rows to tell apart) the plain rule stands in: every such pair that does
  // not lie on a loop.
  function orderOf(js, T, certainAfter, partRel) {
    const k = js.length;
    const link = (x, y) => x !== y && !!js[x].f.endAt && js[x].f.endAt === js[y].f.startAt && js[x].toEnd.has(T) && js[y].fromStart.has(T) && !partRel(js[x], js[y]);
    const plain = () => {
      const es = [];
      for (let x = 0; x < k; x++) for (let y = 0; y < k; y++) if (link(x, y) && !certainAfter(js[x], js[y])) es.push([x, y]);
      const reach = (from, to) => { const seen = new Set([from]), todo = [from]; while (todo.length) { const a = todo.pop(); for (const [p, q] of es) if (p === a) { if (q === to) return true; if (!seen.has(q)) { seen.add(q); todo.push(q); } } } return false; };
      return es.filter(([x, y]) => !reach(y, x));
    };
    if (k > 28) return plain(); // (the journeys already made are kept as the bits of one number)
    const must = [], to = []; // must[x]: the journeys that come before x for certain; to[x]: the journeys that can follow x with no break
    for (let x = 0; x < k; x++) {
      let a = 0, b = 0;
      for (let y = 0; y < k; y++) { if (x !== y && certainAfter(js[x], js[y])) a |= 1 << y; if (link(x, y)) b |= 1 << y; }
      must.push(a); to.push(b);
    }
    // A state is (the journeys made, the last one); F is the fewest breaks to reach it. States are taken in the
    // order of their breaks and no further than the fewest breaks a whole row needs, so only the beginnings of
    // rows that can still be the best are ever looked at: a handful for a life told end to end.
    const full = (1 << k) - 1, F = new Map(), buckets = [[]], KEY = (made, last) => made * 32 + last;
    const put = (made, last, c) => { const q = KEY(made, last), o = F.get(q); if (o !== undefined && o <= c) return; F.set(q, c); (buckets[c] || (buckets[c] = [])).push(q); };
    for (let x = 0; x < k; x++) if (!must[x]) put(1 << x, x, 0);
    let best = -1;
    for (let c = 0; c < buckets.length && best < 0; c++) {
      const bk = buckets[c] || [];
      for (let i = 0; i < bk.length; i++) {
        const q = bk[i]; if (F.get(q) !== c) continue;
        const last = q % 32, made = (q - last) / 32;
        if (made === full) { best = c; continue; }
        for (let nx = 0; nx < k; nx++) {
          if ((made & (1 << nx)) || (must[nx] & made) !== must[nx]) continue;
          put(made | (1 << nx), nx, c + ((to[last] >> nx) & 1 ? 0 : 1));
        }
        if (F.size > 200000) return plain(); // too many rows to tell apart (many journeys that do not join up)
      }
    }
    if (best < 0) return plain(); // known dates that contradict each other: no row fits
    // G: the fewest breaks still to come from a state; a state lies on a best row when F + G is the fewest of all
    const bits = v => { let n = 0; while (v) { v &= v - 1; n++; } return n; };
    const states = [...F].filter(([, c]) => c <= best).map(([q, c]) => { const last = q % 32, made = (q - last) / 32; return { q, made, last, c, n: bits(made) }; }).sort((a, b) => b.n - a.n);
    const G = new Map(), onRow = new Set();
    for (const st of states) {
      let g = st.made === full ? 0 : Infinity;
      if (st.made !== full) for (let nx = 0; nx < k; nx++) {
        if ((st.made & (1 << nx)) || (must[nx] & st.made) !== must[nx]) continue;
        const h = G.get(KEY(st.made | (1 << nx), nx)); if (h === undefined) continue;
        const v = h + ((to[st.last] >> nx) & 1 ? 0 : 1); if (v < g) g = v;
      }
      if (g === Infinity) continue;
      G.set(st.q, g);
      if (st.made !== full && st.c + g === best) onRow.add(st.made);
    }
    const can = new Uint8Array(k * k); // can[x * k + y]: x comes before y in some row with the fewest breaks
    for (const made of onRow) for (let x = 0; x < k; x++) if (made & (1 << x)) for (let y = 0; y < k; y++) if (!(made & (1 << y))) can[x * k + y] = 1;
    const out = [];
    for (let x = 0; x < k; x++) for (let y = 0; y < k; y++) if (link(x, y) && !can[y * k + x]) out.push([x, y]);
    return out;
  }

  function deriveJourneys(d, journeys) {
    const byId = new Map(d.markers.map(x => [x.id, x]));
    const dayOfMove = mv => (mv.date ? dayOf(mv.date) : null);
    for (const j of journeys) {
      const { f, t, w, owner } = j;
      const ids = new Set();
      j.part = new Map(); // who makes which part (19.2): marker id -> the participant, with joinAt / leaveAt (stop ids)
      if (owner.kind === 'pin') ids.add(owner.id);
      for (const p of f.participants || []) { const r = t.roles.find(x => x.id === p.roleId); if (r && r.goes && p.markerId) { if (!ids.has(p.markerId)) j.part.set(p.markerId, p); ids.add(p.markerId); } }
      j.travellers = [...ids].map(x => byId.get(x)).filter(Boolean);
      j.everyone = ids;
      j.from = w.date ? dayOf(w.date) : null;
      // the stops that have an arrival to go by, in the order entered (pos = its place among all the stops)
      j.pos = new Map((f.stops || []).filter(s => s.kind === 'stop').map((s, k) => [s.id, k]));
      j.stops = (f.stops || []).filter(s => s.kind === 'stop').map(s => {
        const sw = when(s), o = s.at.kind === 'marker' ? byId.get(s.at.markerId) : null;
        return sw.date && dayOf(sw.date) != null && (o || s.at.kind === 'point') ? { s, sw, o, pos: j.pos.get(s.id) } : null;
      }).filter(Boolean);
      // the part one traveller makes: jp = the stop they join at (-1 = the start), lp = the stop they leave at (Infinity = the end)
      j.span = T => { const p = j.part.get(T.id) || {}; return { jp: p.joinAt && j.pos.has(p.joinAt) ? j.pos.get(p.joinAt) : -1, lp: p.leaveAt && j.pos.has(p.leaveAt) ? j.pos.get(p.leaveAt) : Infinity }; };
      j.arr = t.hasEnd && w.dateEnd ? { date: w.dateEnd, min: w.endMin, max: w.endMax, known: w.knownEnd, said: said2(w) } : { date: w.date, min: w.min, max: w.max, known: w.known, said: said1(w) };
      if (!(t.hasEnd && w.dateEnd) && j.stops.length) { // no Until to go by: they arrive when they leave the last stop
        const last = j.stops[j.stops.length - 1].sw;
        j.arr = last.dateEnd ? { date: last.dateEnd, min: last.endMin, max: last.endMax, known: last.knownEnd, said: said2(last) } : { date: last.date, min: last.min, max: last.max, known: last.known, said: said1(last) };
      }
      j.arrDay = j.arr.date ? dayOf(j.arr.date) : null;
      j.base = { lat: null, lng: null, coords: null, note: '', sourceId: f.sourceId || null, page: f.page || '', factLabel: factLabel(d, f),
        confidence: f.confidence || '', reason: f.reason || '', journeyOf: f.id };
    }
    // A short journey that is part of a longer one (f.partOf, 19.3): a traveller the longer journey also names is
    // placed by the longer one alone. Their copy of the short journey's own place is taken away here, before
    // anything is judged, so it is not mistaken for a place of their own (which would mean "left the party").
    const byFact = new Map(journeys.map(j => [j.f.id, j])), covered = new Set();
    for (const j of journeys) j.up = j.f.partOf && j.f.partOf.factId !== j.f.id ? byFact.get(j.f.partOf.factId) || null : null;
    for (const j of journeys) { let a = j.up; for (let n = 0; a && a !== j && n < 50; n++) a = a.up; if (a === j) j.up = null; } // A part of B part of A: the link is ignored
    for (const j of journeys) {
      if (!j.up) continue;
      j.travellers = j.travellers.filter(T => {
        for (let a = j.up, n = 0; a && n < 50; a = a.up, n++) {
          if (!a.everyone.has(T.id)) continue;
          const k = T.moves.findIndex(mv => mv.id === j.f.id); if (k >= 0) T.moves.splice(k, 1);
          covered.add(j.f.id + '|' + T.id);
          return false;
        }
        return true;
      });
    }
    // Which of a traveller's journeys comes first is not read off the dates where the places say it (28.1): a date
    // known only as a window is placed at its middle, and two middles can stand in the wrong order. Judged by
    // them alone, the later journey gave its start "from the beginning", the first journey's own start was
    // dropped, and the later journey's route could pass for the traveller leaving the first party.
    const pairs = journeyOrder(d);
    const brings = (k, j, T) => pairs.some(p => p.a.f === k.f && p.b.f === j.f && p.who.has(T.id)); // k brought T to where j sets out
    const afterMemo = new Map();
    const comesAfter = (j, T) => { // the journeys T makes after j, going by the places: their fact ids
      const mk = j.f.id + '|' + T.id; if (afterMemo.has(mk)) return afterMemo.get(mk);
      const seen = new Set(), todo = [j.f];
      while (todo.length) { const a = todo.pop(); for (const p of pairs) if (p.a.f === a && p.who.has(T.id) && p.b.f !== j.f && !seen.has(p.b.f.id)) { seen.add(p.b.f.id); todo.push(p.b.f); } }
      afterMemo.set(mk, seen); return seen;
    };
    // the journeys T makes before or after j: their routes are not places of T's own (which would read as "left the party")
    const inLine = (j, T) => { const s = new Set(comesAfter(j, T)); for (const k of journeys) if (k !== j && comesAfter(k, T).has(j.f.id)) s.add(k.f.id); return s; };
    const touched = new Set();
    const give = (T, owner, mv) => { if (T.id !== owner.id) mv.sharedFrom = owner.id; T.moves.push(mv); touched.add(T); };
    // arrivals: judged against the places every marker has before any journey adds a start or an end
    const snap = new Map(d.markers.map(m => [m.id, m.moves.slice()]));
    const span = (a, b) => ({ dateEndKnown: b ? b.known !== false : true, dateKnown: a ? a.known !== false : true, when: a ? a.said || '' : '', whenEnd: b ? b.said || '' : '', date: a ? a.date : '', dateMin: a ? a.min || a.date : '', dateMax: a ? a.max || a.date : '', dateEnd: b ? b.date : '', dateEndMin: b ? b.min || b.date : '', dateEndMax: b ? b.max || b.date : '' });
    for (const j of journeys) {
      const { f, w, owner } = j, end = f.endAt && byId.get(f.endAt);
      if (j.stops.length) { // places along the way
        for (const T of j.travellers) {
          const { jp, lp } = j.span(T);
          const joined = jp < 0 ? null : j.stops.find(st => st.pos === jp);
          const since = jp < 0 ? j.from : joined ? dayOf(joined.sw.date) : null; // the day their own part of the journey begins
          const left = j.arrDay == null ? null : snap.get(T.id).filter(mv => { if (mv.id === f.id || inLine(j, T).has(mv.id)) return false; const x = dayOfMove(mv); return x != null && x <= j.arrDay && (x === j.arrDay || (since != null && x > since)); })
            .sort((a, b) => dayOfMove(a) - dayOfMove(b))[0];
          const rt = T.moves.find(mv => mv.id === f.id); // their copy of the fact's own place (the route), when it has one
          if (jp > lp) { if (rt) T.moves.splice(T.moves.indexOf(rt), 1); continue; } // "joins at" comes after "leaves at": the journey places them nowhere
          const seq = [];
          let cur = { date: w.date, min: w.min, max: w.max, known: w.known, said: said1(w) }, n = 0; // where the party last set out: the journey's From, then each stop's Left
          for (const st of j.stops) {
            const arr = { date: st.sw.date, min: st.sw.min, max: st.sw.max, known: st.sw.known, said: said1(st.sw) };
            const lft = st.sw.dateEnd ? { date: st.sw.dateEnd, min: st.sw.endMin, max: st.sw.endMax, known: st.sw.knownEnd, said: said2(st.sw) } : null;
            // the leg into this stop is theirs if they joined before it and have not left; the stay is theirs from the
            // stop they join at to the stop they leave at, where it has no end (they stay until their own next location)
            if (rt && cur && st.pos > jp && st.pos <= lp) seq.push(Object.assign({}, rt, span(cur, arr), { id: f.id + '~leg' + n++, journeyOf: f.id, journeyLeg: true }));
            if (st.pos >= jp && st.pos <= lp && (!st.o || st.o.id !== T.id)) seq.push(Object.assign({}, j.base, span(arr, rt && st.pos !== lp ? lft : null), { id: f.id + '~at~' + st.s.id, journeyStop: st.s.id },
              st.o ? { atMarkerId: st.o.id, label: st.o.name } : { lat: st.s.at.lat, lng: st.s.at.lng, label: st.s.label || '' }));
            cur = lft;
          }
          if (rt && cur && lp === Infinity) seq.push(Object.assign({}, rt, span(cur, rt.dateEnd ? { date: rt.dateEnd, min: rt.dateEndMin, max: rt.dateEndMax, said: rt.whenEnd, known: rt.dateEndKnown } : null), { id: f.id + '~leg' + n++, journeyOf: f.id, journeyLeg: true }));
          let list = seq;
          if (left) { // they left the party: nothing of the journey after their own place begins
            const cut = dayOfMove(left);
            list = seq.filter(mv => { const x = dayOfMove(mv); return x == null || x < cut; });
            for (const mv of list) if (mv.dateEnd && dayOf(mv.dateEnd) > cut) { mv.dateEnd = left.date; mv.whenEnd = left.when || ''; mv.dateEndKnown = left.dateKnown !== false; mv.dateEndMin = left.dateMin || left.date; mv.dateEndMax = left.dateMax || left.date; }
          }
          if (rt) T.moves.splice(T.moves.indexOf(rt), 1); // the legs stand in for the whole route
          for (const mv of list) give(T, owner, mv);
          if (left || !end || T.id === end.id || j.arrDay == null || lp !== Infinity) continue;
          give(T, owner, Object.assign({}, j.base, { id: f.id + '~end', dateKnown: j.arr.known !== false, when: j.arr.said || '', date: j.arr.date, dateMin: j.arr.min || j.arr.date, dateMax: j.arr.max || j.arr.date,
            dateEnd: '', dateEndMin: '', dateEndMax: '', atMarkerId: end.id, label: end.name, journeyEnd: true }));
        }
        continue;
      }
      if (!end || j.arrDay == null) continue;
      for (const T of j.travellers) {
        if (T.id === end.id) continue;
        const left = snap.get(T.id).filter(mv => { if (mv.id === f.id || inLine(j, T).has(mv.id)) return false; const x = dayOfMove(mv); return x != null && x <= j.arrDay && (x === j.arrDay || (j.from != null && x > j.from)); })
          .sort((a, b) => dayOfMove(a) - dayOfMove(b))[0];
        if (left) { // they left the party: the stay on the route stops when their own place begins
          const rt = T.moves.find(mv => mv.id === f.id);
          if (rt && rt.dateEnd && dayOfMove(left) < dayOf(rt.dateEnd)) { rt.dateEnd = left.date; rt.whenEnd = left.when || ''; rt.dateEndKnown = left.dateKnown !== false; rt.dateEndMin = left.dateMin || left.date; rt.dateEndMax = left.dateMax || left.date; }
          continue;
        }
        give(T, owner, Object.assign({}, j.base, { id: f.id + '~end', dateKnown: j.arr.known !== false, when: j.arr.said || '', date: j.arr.date, dateMin: j.arr.min || j.arr.date, dateMax: j.arr.max || j.arr.date,
          dateEnd: '', dateEndMin: '', dateEndMax: '', atMarkerId: end.id, label: end.name, journeyEnd: true }));
      }
    }
    // starts: only for a traveller whom nothing else (an own place, another journey's arrival) places before From
    // Someone who joins at a stop starts from that stop instead, judged against the day the party arrives there.
    for (const j of journeys) {
      const { f, owner } = j, start = f.startAt && byId.get(f.startAt);
      for (const T of j.travellers) {
        const { jp, lp } = j.span(T);
        if (jp > lp) continue;
        let at = start, pt = null, day = j.from;
        if (jp >= 0) { const st = j.stops.find(x => x.pos === jp); if (!st) continue; at = st.o; pt = st.o ? null : st.s; day = dayOf(st.sw.date); }
        if ((!at && !pt) || day == null || (at && T.id === at.id)) continue;
        if (jp < 0 && at && journeys.some(k => brings(k, j, T))) continue; // another journey brought them to this start
        const later = comesAfter(j, T);
        const placed = T.moves.some(mv => { if (mv.id === f.id || mv.journeyOf === f.id || later.has(mv.id) || later.has(mv.journeyOf)) return false; const x = dayOfMove(mv); return !mv.date || (x != null && x <= day); });
        if (placed) continue;
        give(T, owner, Object.assign({}, j.base, { id: f.id + '~start', date: '', dateMin: '', dateMax: '', dateEnd: '', dateEndMin: '', dateEndMax: '', journeyStart: true },
          at ? { atMarkerId: at.id, label: at.name } : { lat: pt.at.lat, lng: pt.at.lng, label: pt.label || '' }));
      }
    }
    // (two journeys placed at the same moment: their moves stand in the order of the journeys, 28.2)
    const jOf = mv => mv.journeyOf || (byFact.has(mv.id) ? mv.id : null);
    for (const o of touched) o.moves.sort((a, b) => {
      const c = (dayOf(a.date) ?? -Infinity) - (dayOf(b.date) ?? -Infinity); if (c) return c;
      const ja = jOf(a), jb = jOf(b); if (!ja || !jb || ja === jb || !byFact.has(ja) || !byFact.has(jb)) return 0;
      return comesAfter(byFact.get(ja), o).has(jb) ? -1 : comesAfter(byFact.get(jb), o).has(ja) ? 1 : 0;
    });
    return covered;
  }

  // ---------- a short journey that is part of a longer one ----------
  // Which dates of the short journey (fS) are which dates of the long one (fL). Places are matched by marker, in
  // order: the short journey's start with the long one's start or one of its stops (it sets out when the long
  // one leaves there), its stops with later stops, its end with a later stop or the end. Where an end has no
  // match it must only fall inside the long journey. Returns [{ a, b, same, dir, what, at, sStop, lStop }]:
  // slot `a` of the short fact and slot `b` of the long fact are the same moment (same), or a is not before b
  // (dir 'after') or not after b (dir 'before'). relations.js turns these into limits; nothing is stored.
  function partLinks(fS, tS, fL, tL) {
    const out = [];
    if (!fS || !fL || !tS || !tL || !tS.journey || !tL.journey || tS.hasDate === false || tL.hasDate === false) return out;
    const stops = f => (f.stops || []).filter(s => s.kind === 'stop');
    const L = [{ at: 'start', markerId: fL.startAt || null }, ...stops(fL).map(s => ({ at: 'stop', markerId: s.at.kind === 'marker' ? s.at.markerId : null, stop: s })), { at: 'end', markerId: fL.endAt || null }];
    const sFrom = 'fact:' + fS.id, sUntil = tS.hasEnd ? 'fact:' + fS.id + ':end' : null;
    const lFrom = 'fact:' + fL.id, lUntil = tL.hasEnd ? 'fact:' + fL.id + ':end' : null;
    const find = (markerId, from, ok) => { if (!markerId) return -1; for (let k = from; k < L.length; k++) if (L[k].markerId === markerId && ok(L[k])) return k; return -1; };
    let c = -1; // the long journey's place matched last
    let k = find(fS.startAt, 0, p => p.at !== 'end');
    if (k >= 0) { c = k; out.push({ a: sFrom, b: L[k].at === 'start' ? lFrom : 'fact:' + L[k].stop.id + ':end', same: true, what: 'from', at: L[k].at, lStop: L[k].stop || null }); }
    else out.push({ a: sFrom, b: lFrom, same: false, dir: 'after', what: 'from' });
    for (const s of stops(fS)) {
      k = s.at.kind === 'marker' ? find(s.at.markerId, c + 1, p => p.at === 'stop') : -1;
      if (k < 0) continue;
      c = k;
      out.push({ a: 'fact:' + s.id, b: 'fact:' + L[k].stop.id, same: true, what: 'stop', at: 'stop', sStop: s, lStop: L[k].stop });
      out.push({ a: 'fact:' + s.id + ':end', b: 'fact:' + L[k].stop.id + ':end', same: true, what: 'stop-left', at: 'stop', sStop: s, lStop: L[k].stop });
    }
    if (sUntil) {
      k = find(fS.endAt, c + 1, p => p.at !== 'start');
      if (k >= 0 && (L[k].at === 'stop' || lUntil)) out.push({ a: sUntil, b: L[k].at === 'end' ? lUntil : 'fact:' + L[k].stop.id, same: true, what: 'until', at: L[k].at, lStop: L[k].stop || null });
      else if (lUntil) out.push({ a: sUntil, b: lUntil, same: false, dir: 'before', what: 'until' });
    }
    return out;
  }

  // ---------- mirrored facts ----------
  // A fact that names another marker in a role shows on that marker too: Isaac's Born fact (Father: Abraham)
  // gives Abraham "Born · Son: Isaac"; Abel's Died fact (Killed by: Cain) gives Cain "Died · Killed: Abel".
  // The heading is the original fact's name; the word comes from the role's "On their marker as" box
  // (male/female/unknown forms separated by slashes, judged by the sex of the marker the fact is on).
  // Mirrors are derived from the original fact (never stored), so there is one place to type and correct.
  const ROLE_WORDS = {
    'ft_born:father': 'Son/Daughter/Child', 'ft_born:mother': 'Son/Daughter/Child', 'ft_had_child:child': 'Father/Mother/Parent',
    'ft_married:spouse': 'Husband/Wife/Spouse', 'ft_founded:founder': 'Founded', 'ft_ruled_by:ruler': 'Ruled', 'ft_written:author': 'Wrote',
    'ft_signed:document': 'Signatory', 'ft_present:event': 'Present', 'ft_member:org': 'Member',
  };
  function defaultMirrorWord(t, r) { return ROLE_WORDS[t.id + ':' + r.id] || t.name; }
  function mirrorWordFor(t, r, ownerSex) {
    const spec = (r.mirrorWord || '').trim() || defaultMirrorWord(t, r);
    const parts = spec.split('/').map(x => x.trim()).filter(Boolean);
    if (parts.length < 2) return spec;
    if (ownerSex === 'male') return parts[0];
    if (ownerSex === 'female') return parts[1];
    return parts[2] || spec;
  }
  function deriveMirrors(d, covered) {
    const parentTypes = tieIds(d, 'Parent of');
    const byId = new Map(d.markers.map(m => [m.id, m]));
    for (const m of d.markers) m.mirrors = [];
    for (const owner of d.markers) {
      const sex = sexOf(owner);
      for (const f of owner.facts || []) {
        const t = typeOf(d, f); if (!t) continue;
        const w = when(f);
        for (const p of f.participants || []) {
          const r = t.roles.find(x => x.id === p.roleId); if (!r || r.mirror === false) continue;
          const other = byId.get(p.markerId); if (!other || other === owner) continue;
          let place = f.placeLabel || '';
          if (!place && f.where && f.where.kind === 'marker') { const o = byId.get(f.where.markerId); place = o ? o.name : ''; }
          else if (!place && f.where && f.where.kind === 'point') place = `${(+f.where.lat).toFixed(2)}, ${(+f.where.lng).toFixed(2)}`;
          else if (!place && f.where && f.where.coords) place = `${f.where.coords.length}-point ${f.where.kind}`;
          other.mirrors.push({ id: `mirror|${f.id}|${r.id}|${other.id}`, word: mirrorWordFor(t, r, sex), roleId: r.id, markerId: owner.id, factId: f.id, factTitle: factLabel(d, f),
            birth: parentTypes.has(r.tieTypeId) && r.direction !== 'other-to-this', // the owner is the parent: this is the child's birth
            date: w.date || '', dateMin: w.min || '', dateMax: w.max || '', dateEnd: t.hasEnd ? (w.dateEnd || '') : '', dateEndMin: t.hasEnd ? (w.endMin || '') : '', dateEndMax: t.hasEnd ? (w.endMax || '') : '',
            when: whenLabel(w, !!t.hasEnd), known: w.known, // the date in words (a window when no date is known)
            open: !w.known && !w.lo,                        // not known and no earliest: only "before …" (29.2)
            startAt: t.journey ? f.startAt || null : null, endAt: t.journey ? f.endAt || null : null, // a journey's start and end place
            stops: t.journey && f.stops ? f.stops : null,                                              // and the places along its way
            joinAt: t.journey && p.joinAt || null, leaveAt: t.journey && p.leaveAt || null,            // the part of it this marker makes (stop ids)
            partOf: t.journey && f.partOf || null,                                                     // the longer journey it is part of
            covered: !!(covered && covered.has(f.id + '|' + other.id)),                                // …which places this marker instead
            placed: !!(r.goes && !(covered && covered.has(f.id + '|' + other.id)) && (f.where || t.placeFrom || (t.journey && (f.startAt || f.endAt || (f.stops || []).some(s => s.kind === 'stop'))))),   // the fact also puts this marker at its place
            place, details: Object.assign({}, f.details || {}), note: f.note || '', sourceId: f.sourceId || null, page: f.page || '', confidence: f.confidence || '', reason: f.reason || '' });
        }
      }
    }
    // A parent's dated Had child fact is the child's birth when the child has no dated Begins of its own.
    for (const m of d.markers) {
      if (m.start) continue;
      const births = m.mirrors.filter(x => x.birth && x.date && dayOf(x.date) != null).sort((a, b) => dayOf(a.date) - dayOf(b.date));
      if (!births.length) continue;
      const b = births[0];
      m.start = b.date; m.startMin = b.dateMin || b.date; m.startMax = b.dateMax || b.date;
      m.startLabel = 'Born'; m.startFrom = b.markerId; m.startKnown = b.known !== false; m.startWhen = b.when || '';
      if (b.open) m.startOpen = true;
    }
  }

  function defaultTypeIdsFor(category) {
    if (!category) return [];
    if (category.factTypeIds && category.factTypeIds.length) return category.factTypeIds;
    const key = Object.keys(DEFAULTS_BY_CATEGORY).find(k => category.name.toLowerCase().includes(k));
    return key ? DEFAULTS_BY_CATEGORY[key] : [];
  }

  return { ensureSeeds, migrateV2, derive, WORKED_OUT, BUILT_IN, tieIds, spareTies, otherTie, reachedBy: (d, gid, f) => reached(memberIndex(d, d.links || []), gid, f), partLinks, journeyOrder, when, whenText, whenLabel, factLabel, defaultTypeIdsFor, sexOf, siblingWord, defaultMirrorWord, mirrorWordFor, TIE_DEFAULTS };
})();
