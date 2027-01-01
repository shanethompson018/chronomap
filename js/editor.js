/* Marker editor. On a PC (wide screen, mouse, E-ink mode off: body.ed-side, set by app.js) it is a drawer at the
 * right-hand side and the tab stays visible beside it. On a tablet it is its own full-screen view, and while the
 * map is needed (placing a point, drawing, looking at a position) the view is parked: hidden with the work kept,
 * and it comes back by itself when the map step ends, or from the "Back to editing" button.
 * Marker editor, as it was first described: a right-hand drawer. Edits a draft copy of the marker (name, shape, facts, fields, images,
 * citations) and saves it in one go. Time gaps are saved immediately because they join two markers. */
window.Editor = (() => {
  const { h, esc } = UI;
  let drawer, draft = null, id = null, isNew = false;
  let openFacts = new Set(); // fact ids whose full card is open (the rest show as one summary line)
  let savedSnapshot = '';    // the draft as last opened or saved, to know whether closing would lose anything
  const CALC = ['calcMin', 'calcMax', 'calcEndMin', 'calcEndMax', 'calcAt', 'calcEndAt']; // windows worked out from ties: the solver's, not the editor's
  const snapshot = (d = draft) => JSON.stringify(d, (k, v) => (CALC.includes(k) ? undefined : v));
  const isDirty = () => !!draft && snapshot() !== savedSnapshot;
  // The saved marker as the editor last saw it (31.1): `base` is a copy of it and `seen` its text. Where the draft
  // differs from `base` it is his own unsaved change; where the saved marker differs from `base` something else
  // changed it (a sync, a time gap, "Use this"), and takeIn() brings that into the draft. Without this Save wrote the
  // whole draft back over what a sync had brought: facts from the other device were deleted on every device, and
  // facts removed there came back.
  let base = null, seen = '', arrived = false; // arrived: a sync is what changed it, and the form does not show it yet
  let shown = null, deaf = false; // the draft the form on screen was built from; deaf: that form is being taken down (render)
  const copyOf = m => tidy(JSON.parse(JSON.stringify(m)));
  function setBase(m) { base = m ? copyOf(m) : null; seen = m ? Store.plainText(m, true) : ''; savedSnapshot = m ? snapshot(base) : ''; arrived = false; }
  const slim = d => d && Object.assign({}, d, { moves: undefined, mirrors: undefined }); // worked out from the facts: no need to keep them twice more
  // An unsaved edit is kept in this browser as it is typed, so that it survives the app being stopped in the
  // background. It is removed when the marker has been saved somewhere (31.5), or the editor is closed.
  const DRAFT_KEY = 'chronomap.draft';
  let pendingDraft = (() => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch (e) { return null; } })(); // read once, at start-up
  let draftTimer = null, noRoom = false; // noRoom: the edit being typed could not be kept, and he has been told
  let unstored = null; // { id, base }: a marker whose last save is stored nowhere, or not yet (31.5), and what was stored of it before. The copy kept here is then all there is of that save
  let draftAt = 0, draftSays = ''; // the time of the last change in the kept copy (always later than the one before, even if the clock is set back), and what the copy says
  let edit = null, goesOn = []; // the name of the edit that is kept, and the kept ones that it goes on from, each with its time. By the name Store knows which ones were saved: a crash can bring back a kept copy from before that (31.7)
  function editSaved() { goesOn.concat(edit === null ? [] : [[edit, draftAt]]).forEach(e => Store.savedEdit(...e)); newEdit(); }
  const newEdit = () => { edit = null; goesOn = []; };
  function persistDraft() {
    clearTimeout(draftTimer); draftTimer = null;
    if (pendingDraft) return; // start-up has not yet decided what to do with the one found
    // `only`: the last save is nowhere but in this window (or still on its way). What is stored of the marker is then older
    // than that save, or not there at all: at the next start everything since then counts as his own change.
    const room = Store.room(), only = room.kept === 'window' || room.busy, typed = !!draft && isDirty();
    if (!only) unstored = null;
    const copy = typed ? draft : unstored && Store.marker(unstored.id);
    const was = !copy ? null : unstored && unstored.id === copy.id ? unstored.base : base;
    try {
      const says = copy ? JSON.stringify(slim(copy)) : '';
      // (only written once more, at a reload say: it keeps its time, or an old copy would pass for newer than what was saved since)
      if (copy && says !== draftSays) draftAt = Math.max(Date.now(), draftAt + 1);
      draftSays = says;
      if (copy && edit === null) edit = Store.uid();
      if (copy) localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: draftAt, edit, goesOn, id: copy.id, isNew: isNew || only, draft: slim(copy), base: slim(was), news: typed ? news : null, openFacts: [...openFacts] }));
      else if (!room.busy) { localStorage.removeItem(DRAFT_KEY); newEdit(); }
      noRoom = false;
    } catch (e) {
      if (noRoom || !copy) return;
      noRoom = true;
      UI.toast('There is no room left to keep what you are typing in case the app is closed. Press Save soon.', 'error');
      Log.add('warn', 'an unsaved marker edit could not be kept: ' + e.message);
    }
  }
  const persistSoon = () => { if (!draftTimer) draftTimer = setTimeout(persistDraft, 800); };
  // Start-up: put back the edit that was open when the app last stopped.
  function resume() {
    const sv = pendingDraft, old = sv && Store.marker(sv.id), room = Store.room();
    // The markers on the screen are not the newest, or cannot be (31.5): it waits for the next start.
    if (room.notice === 'unread' || (room.shut && sv && (sv.base ? !old || sv.base.updatedAt > old.updatedAt : !old && !sv.isNew))) return false;
    pendingDraft = null;
    if (!sv && !draft) Store.savedEdit('', Date.now()); // nothing waits: a kept copy without a name (from before 31.7) that a crash brings back later was saved or dropped
    if (!sv || !sv.draft || draft) { persistDraft(); return false; }
    // Saved since: after a crash an older kept copy can be on the disk still, beside newer data in the spare store (31.5). (One
    // that he dropped is offered once more then: better that than words that are lost, as another window may still have it.)
    // Here it gets a name of its own: the window it comes from may still be open, and go on with it. Until something is typed
    // it is the same edit as that one.
    const mine = [sv.edit || '', sv.at || 0], before = sv.goesOn || [];
    if ([mine, ...before.filter(e => e[1] >= mine[1])].some(e => Store.wasSaved(...e))) { persistDraft(); return false; }
    draftAt = mine[1]; edit = null; goesOn = before.concat([mine]).slice(-20);
    // The marker is not there: it has been deleted since, or the data has gone back to an older state that does not know it yet
    // (31.13). In that case the edit is all there is of it, and is offered as a new marker.
    if (!sv.isNew && !old && Store.isDeleted('markers', sv.id)) { persistDraft(); return false; }
    id = sv.id; isNew = !old; openFacts = new Set(sv.openFacts || []);
    draft = tidy(sv.draft); news = sv.news || null;
    setBase(null);
    if (!isNew) {
      // The saved marker may have moved on since that edit was kept (a sync just before the app was stopped).
      const m = copyOf(Store.marker(id));
      // (Or back: then what the edit began with is newer than the saved marker, and would make every fact that is missing there
      // look as if it had been removed on the other device. 31.13)
      const was = sv.base && !(sv.base.updatedAt > m.updatedAt) ? sv.base : null;
      base = tidy(was || (draft.updatedAt === m.updatedAt ? m : inBoth(draft, m))); arrived = true;
      takeIn();
      if (!isDirty()) { draft = null; id = null; news = null; editSaved(); persistDraft(); return false; } // it had been saved after all
    }
    draftSays = JSON.stringify(slim(draft));
    parked = false;
    safeRender();
    drawer.classList.remove('hidden');
    syncView();
    UI.toast(`Your unsaved changes to "${draft.name || 'the marker'}" were kept. Press Save to keep them, or Close to drop them.`);
    Log.add('info', 'put back an unsaved marker edit from the session that stopped');
    return true;
  }
  // An edit kept by a version from before 31.1 has no `base`. The saved marker serves, if it is still the one that
  // edit was made on (the same time stamp). If not, what he had changed cannot be told from what has arrived since,
  // and `base` is only what the two have in common: a fact, a person or a filled box that only the saved marker has
  // counts as arrived (better one to remove again than one lost), and where both hold something else he is told.
  function inBoth(mine, saved) {
    const same = (x, y) => (x && x.id ? !!y && y.id === x.id : Store.plainText(x) === Store.plainText(y)), list = Array.isArray(mine) ? mine : [];
    if (Array.isArray(saved)) return saved.filter(x => list.some(y => same(x, y))).map(x => (x && x.id ? inBoth(list.find(y => same(x, y)), x) : x));
    if (saved && mine && typeof saved === 'object' && typeof mine === 'object') return Object.fromEntries(Object.keys(saved).map(k => [k, inBoth(mine[k], saved[k])]).filter(([, v]) => v !== undefined));
    return same(mine, saved) ? saved : undefined;
  }
  const SECTIONS_KEY = 'chronomap.editorSections';
  function sectionState() { try { return JSON.parse(localStorage.getItem(SECTIONS_KEY)) || {}; } catch (e) { return {}; } }
  function setSectionOpen(key, open) { const st = sectionState(); st[key] = open; try { localStorage.setItem(SECTIONS_KEY, JSON.stringify(st)); } catch (e) { /* ignore */ } }

  // ---------- the view: shown, parked, or closed ----------
  let parked = false, unparkTimer = null, pill = null;
  const full = () => !document.body.classList.contains('ed-side'); // full-screen view (tablet) or side drawer (PC)
  const touch = () => { try { return window.matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } };
  function syncView() {
    const open = !!draft && !drawer.classList.contains('hidden');
    if (open && window.App && App.fitDrawer) App.fitDrawer(); // on a PC the drawer ends above the time bar
    if (!open) parked = false;
    drawer.classList.toggle('parked', open && parked);
    document.body.classList.toggle('editing', open && !parked && full());
    // The way back, unless the form comes back by itself when its own step on the map ends. While a new marker is being drawn it is in
    // the yellow bar, which lies where this button would be, and the button is only there on the other tabs (31.16).
    const back = open && parked && !(stepOn() && MapView.isPicking()) ? `✏️ Back to editing ${draft.name || 'the marker'}` : '';
    pill.classList.toggle('hidden', !back); pill.classList.toggle('in-bar', MapView.isPicking());
    if (back) pill.textContent = back;
    MapView.wayBack(back, () => unpark());
    persistSoon(); // opened, parked or closed: the kept copy follows
  }
  // Hide the editor with the work kept, to use or look at the map or another tab.
  let scrolled = 0; // how far down he was in it: a form that is built anew while it is hidden (a sync, a step that ends) would come back at its top (31.16)
  function park() { // a side drawer never needs to step aside
    if (!draft || !full()) return;
    clearTimeout(unparkTimer);
    if (!parked) scrolled = drawer.querySelector('.drawer-body')?.scrollTop || 0;
    parked = true; syncView();
  }
  // Bring it back; "soon" waits a moment so that one map step handing over to the next does not flash the editor.
  function unpark(soon) {
    if (!draft || !parked) return;
    clearTimeout(unparkTimer);
    const go = () => {
      if (!parked || (stepOn() && MapView.isPicking())) return; // (only its own step keeps it away: a drawing for a new marker waits behind it, 31.16)
      parked = false; syncView();
      const b = drawer.querySelector('.drawer-body'); if (b) b.scrollTop = scrolled;
    };
    if (soon) unparkTimer = setTimeout(go, 80); else go();
  }
  // The layout has changed (App.fitLayout): a drawer beside the tab on a PC, else the whole screen.
  function fit() { if (!drawer) return; if (parked && !full()) unpark(); else syncView(); }
  function peekMap() { App.showTab('map'); park(); }

  function init() {
    drawer = document.getElementById('drawer');
    pill = document.getElementById('editor-pill');
    pill.addEventListener('click', () => unpark());
    new MutationObserver(syncView).observe(drawer, { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persistDraft(); });
    window.addEventListener('pagehide', persistDraft);
    document.addEventListener('chrono-room', () => { if (unstored && Store.room().kept !== 'window') persistDraft(); }); // room after all: it is stored by now
    // on a touch screen the box being typed in stays in view above the on-screen keyboard
    const keepInView = el => { if (el && drawer.contains(el) && el.matches('input, textarea, select') && touch()) el.scrollIntoView({ block: 'center' }); };
    drawer.addEventListener('focusin', e => { const el = e.target; setTimeout(() => { if (document.activeElement === el) keepInView(el); }, 350); });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', () => keepInView(document.activeElement));
    for (const t of ['input', 'change']) drawer.addEventListener(t, e => { if (deaf) e.stopImmediatePropagation(); }, true);
    drawer.addEventListener('input', onInput);
    drawer.addEventListener('change', onInput);
    for (const t of ['pointerdown', 'keydown', 'input']) document.addEventListener(t, () => { lastUse = Date.now(); }, true);
    Store.subscribe(evt => {
      if (!draft) return;
      // A sync has put the other device's changes in place: keep editing, and take in what it changed in this marker,
      // unless the marker vanished. (The solver runs inside a sync, so its events come through here too.)
      if (Store.isApplyingSync()) {
        const m = Store.marker(id);
        if (isNew) {
          // Its save was stored nowhere here (31.5), or a crash has swallowed it, but it had reached Drive. From now on
          // this is an ordinary edit of that marker: Save would add it twice, and Close would delete it everywhere.
          if (!m) return;
          isNew = false; base = tidy(draft.updatedAt === m.updatedAt ? copyOf(m) : inBoth(draft, copyOf(m))); seen = ''; arrived = true; takeInSoon();
        } else if (!m) { UI.toast('This marker was deleted on another device', 'error'); leave(); }
        else if (Store.plainText(m, true) !== seen) { arrived = true; takeInSoon(); }
        return;
      }
      if (evt.type === 'all') { leave(); return; }
      if (evt.type === 'source' || evt.type === 'photo' || evt.type === 'photos' || evt.type === 'factType' || evt.type === 'linkType') render();
      if (evt.type === 'relation' || evt.type === 'relations') syncDraftFromStore(true);
      if (evt.type === 'marker' && evt.id === id) {
        if (evt.deleted) leave();
        else if (!heldBack() && takeIn()) render(); // a date set outside the form ("Use this" in the conflicts window)
      }
    });
  }

  // ---------- keeping up with the saved marker (31.1) ----------
  // Bring what changed in the saved marker into the draft, beside his unsaved changes (Store.joinMarker). True when
  // there was something; the caller then rebuilds the form at once, because its boxes are tied to the facts by number.
  function takeIn() {
    const m = !isNew && draft ? Store.marker(id) : null;
    if (!m) return false;
    if (Store.plainText(m, true) === seen) { arrived = false; return false; }
    const sync = arrived, r = Store.joinMarker(base, draft, m, { own: !sync });
    draft = tidy(r.marker); setBase(m);
    if (sync) tell(r);
    return true;
  }
  // A step that ends by writing into a fact it knows by its number in the list: a place or an outline on the map, the
  // edges dialog, any dialog over the whole page. The numbers may not shift under it. (The picture overlay's dialog
  // at the side stays open while he works in the form, and holds no numbers. A drawing for a new marker has nothing to
  // do with this one: if Save waited for it, and its Finish for Save, he could do neither. 31.16)
  const onMap = () => stepOn() || !!document.querySelector('.ed-edges');
  const midStep = () => onMap() || !!document.querySelector('.modal-overlay:not(.side-modal)');
  // What a sync brought waits for a step on the map to end, and then a time gap saved during that step waits with it:
  // the two can only come in together. (Without a sync a time gap shows at once; it moves no fact up or down.)
  const heldBack = () => arrived && onMap();
  // After a sync the form is rebuilt only when nobody is working in it: not during such a step, not within a moment
  // of a tap or a key, not while a box is being typed in on a touch screen (the keyboard would close), not while a
  // list may be hanging open, and not while a box holds text that is not in the draft yet. Save does not wait: it
  // takes it in itself.
  let waiting = null, lastUse = 0;
  function inUse() {
    if (midStep() || Date.now() - lastUse < 900) return true;
    const el = document.activeElement;
    if (!el || !drawer.contains(el) || !el.matches('input, textarea, select')) return false;
    return touch() || el.matches('select, [type="color"]') || !boxName(el);
  }
  function takeInSoon() {
    clearTimeout(waiting);
    waiting = setTimeout(() => {
      if (!draft || !arrived) return; // closed meanwhile, or Save has taken it in
      if (inUse()) { takeInSoon(); return; }
      const putBack = cursor();
      if (takeIn()) { safeRender(); putBack(); }
    }, 500);
  }
  // A box's name that still finds it when facts have moved up or down; '' when its text would not survive a rebuild
  // letter for letter (a half-typed latitude, a search for a marker, a list of tags ending in a comma).
  function boxName(el) {
    const path = el.dataset.field != null ? ['fields', el.dataset.field] : el.dataset.bind ? el.dataset.bind.split('.') : null;
    if (!path || path[0] === 'tags') return '';
    let o = draft; const name = [];
    for (const p of path) { const x = o == null ? undefined : o[p]; name.push(Array.isArray(o) && x ? x.id || Store.plainText(x) : p); o = x; } // (a citation has no id: what it says)
    return String(o ?? '') === el.value ? name.join(' ') : '';
  }
  // Where the cursor is, as a function that puts it back in the rebuilt form.
  function cursor() {
    const el = document.activeElement, name = el && drawer.contains(el) ? boxName(el) : '';
    if (!name) return () => {};
    const from = el.selectionStart, to = el.selectionEnd;
    return () => {
      const again = [...drawer.querySelectorAll('[data-bind], [data-field]')].find(x => boxName(x) === name);
      if (!again) return;
      again.focus({ preventScroll: true });
      if (from != null) again.setSelectionRange(from, to);
    };
  }

  // What a sync brought to the marker being edited, said above the form until he puts it away or closes the marker:
  // `came` and `both` are lines of words, `saved` is set once Save has been pressed.
  let news = null;
  const MARKER_WORDS = { name: 'Name', kind: 'Shape', categoryId: 'Category', color: 'Colour', icon: 'Icon', summary: 'Summary', description: 'Notes', sex: 'Sex', tellApart: 'Tell apart as',
    fields: 'Fields', fieldSources: 'Fields', fieldGrades: 'Fields', tags: 'Tags', citations: 'Sources', sources: 'Source notes', photoId: 'Picture', photoIds: 'Images' };
  const FACT_WORDS = { typeId: 'fact type', label: 'label', where: 'place', note: 'note', sourceId: 'source', confidence: 'confidence', participants: 'people', except: 'Except', details: 'details',
    stops: 'places along the way', startAt: 'Starts at', endAt: 'Ends at', partOf: 'part of a longer journey', noRules: 'date rules' };
  function partWord(e) {
    const t = e.fact && Store.factType(e.fact.typeId);
    if (e.part === 'date') return e.stop ? 'Arrived' : t && t.hasEnd ? 'From' : 'date';
    if (e.part === 'dateEnd') return e.stop ? 'Left' : 'Until';
    if (e.stop) return e.part === 'kind' ? 'stop or place passed' : 'place';
    const w = (e.fact ? FACT_WORDS : MARKER_WORDS)[e.part] || '';
    return e.name ? `${e.part === 'details' ? 'detail' : 'Field'} ${e.name}` : w;
  }
  // One side of a box that was changed on both devices, in words.
  function valueWords(e, v) {
    const [a, b, c] = v, nameOf = k => { const o = Store.marker(k); return o ? Store.displayName(o) : ''; };
    const quote = x => (x == null || x === '' ? 'empty' : `“${x}”`);
    const when = (d, lo, hi) => (lo && hi ? Dates.formatRange(d, lo, hi) : [d ? Dates.formatInput(d) : '', lo ? 'not before ' + Dates.formatInput(lo) : '', hi ? 'not after ' + Dates.formatInput(hi) : ''].filter(Boolean).join(', '));
    if (e.part === 'date' || e.part === 'dateEnd') return when(a, b, c) || 'empty';
    if (e.stop && e.part === 'kind') { const came = when(b, c, v[3]), left = when(v[4], v[5], v[6]); return a === 'pass' ? 'a place passed' : 'a stop' + (came ? `, arrived ${came}` : '') + (left ? `, left ${left}` : ''); }
    if (e.part === 'where' || e.part === 'at') {
      if (!a) return 'no place';
      const where = a.kind === 'marker' ? nameOf(a.markerId) : a.kind === 'point' ? `${a.lat ?? '?'}, ${a.lng ?? '?'}` : `${a.kind === 'area' ? 'an outline of' : 'a route of'} ${(a.coords || []).length} corners`;
      return b ? `${b} (${where})` : where;
    }
    if (e.part === 'sourceId' || e.part === 'fieldSources') { const id2 = e.part === 'sourceId' ? a : a && a.sourceId, page = e.part === 'sourceId' ? b : a && a.page, s2 = Store.source(id2); return [s2 ? s2.title : '', page].filter(Boolean).join(', ') || 'empty'; }
    if (e.part === 'confidence' || e.part === 'fieldGrades') { const g = e.part === 'confidence' ? { confidence: a, reason: b } : a || {}; return g.confidence ? g.confidence + (g.reason ? ` (${g.reason})` : '') : 'empty'; }
    if (e.part === 'typeId') return (Store.factType(a) || {}).name || 'empty';
    if (e.part === 'categoryId') return (Store.category(a) || {}).name || 'none';
    if (e.part === 'photoId') return a ? quote((Store.photo(a) || {}).title) : 'none';
    if (e.part === 'kind') return { pin: 'Point', area: 'Area', path: 'Route' }[a] || quote(a);
    if (e.part === 'startAt' || e.part === 'endAt') return nameOf(a) || 'empty';
    if (e.part === 'partOf') return a ? nameOf(a.markerId) : 'none';
    if (e.part === 'noRules') return a ? 'not followed' : 'followed';
    if (e.part === 'participants') return 'another part of the journey';
    return quote(a);
  }
  function tell(r) {
    const facts = new Map(), own = [], both = [];
    const shown = (list, x) => (list || []).find(y => y.id === x.id) || x; // a fact or a stop is named as the form shows it
    const title = e => Store.factTitle(shown(r.marker.facts, e.fact)), stop = e => Store.stopName(shown(shown(r.marker.facts, e.fact).stops, e.stop));
    for (const e of r.came) {
      if (!e.fact) { const w = partWord(e); if (w && !own.includes(w)) own.push(w); continue; }
      const x = facts.get(e.fact.id) || { title: title(e), parts: [] }; facts.set(e.fact.id, x);
      const w = e.what || (e.stop ? FACT_WORDS.stops : partWord(e)); if (w && !x.parts.includes(w)) x.parts.push(w);
    }
    const came = [...[...facts.values()].filter(x => x.parts.length).map(x => `${x.title} (${x.parts.join(', ')})`), ...own];
    for (const e of r.both) {
      const who = e.one && e.one.markerId ? Store.marker(e.one.markerId) : null;
      const what = [e.fact ? title(e) : '', e.stop ? stop(e) : '', who ? Store.displayName(who) : '', e.gone && e.name ? partWord(e) : ''].filter(Boolean).join(', ');
      if (e.order) both.push(`${what}, ${FACT_WORDS.stops}: put in another order on the other device. The order here stays.`);
      else if (e.gone === 'there') both.push(`${what}: removed on the other device. You changed it here, so it is still here; remove it if it should go.${e.blank ? ' Its reckoned date is blank now, because the time gap was removed with it.' : ''}`);
      else if (e.gone === 'here') both.push(`${what}: changed on the other device. You removed it here, so it stays removed.`);
      else {
        const w = partWord(e); if (!w) continue;
        const said = (what ? what + ', ' : '') + w, x = valueWords(e, e.mine), y = valueWords(e, e.now);
        both.push(!e.tied ? `${said}: ${x} here, ${y} on the other device.` : `${said}: you typed ${x}; ${y === 'empty' ? 'it is now marked undeterminable' : `a time gap now works it out as ${y}`}.`);
      }
    }
    if (!came.length && !both.length) return; // only things the app works out by itself
    Log.add('info', `a sync changed the marker being edited: ${came.length} change(s) taken in, ${both.length} changed on both devices`);
    news = { came: [...(news ? news.came : []), ...came], both: [...(news ? news.both : []), ...both] };
  }
  function renderNews() {
    if (!news) return null;
    const bar = h('div', { class: 'ed-news' },
      h('div', {},
        news.came.length ? h('div', {}, h('strong', {}, 'From your other device: '), news.came.join('; ') + '.') : null,
        news.both.length ? h('div', {}, h('strong', {}, '⚠ Changed on both devices:'), ...news.both.map(x => h('div', {}, x)),
          h('div', { class: 'muted' }, news.saved ? 'What was here is what has been saved.' : 'Save keeps what is here. Closing without saving keeps what the other device has.')) : null),
      h('button', { type: 'button', class: 'small', title: 'Put this message away', onclick: () => { news = null; bar.remove(); persistSoon(); } }, 'OK'));
    return bar;
  }

  // Any error while building the form would otherwise leave the drawer silently closed.
  function safeRender() {
    try { render(); }
    catch (e) { console.error(e); UI.toast('Could not open the editor: ' + e.message, 'error'); throw e; }
  }
  function blankMarker() {
    return { id: Store.uid(), name: 'New marker', kind: 'pin', categoryId: null, color: '', icon: '', summary: '', description: '', sex: '', tellApart: '',
      fields: {}, fieldSources: {}, fieldGrades: {}, facts: [], sources: '', citations: [], tags: [], photoId: null, photoIds: [], pinned: [], undetermined: [], derived: {} };
  }
  function tidy(d) {
    d.facts = d.facts || []; d.citations = d.citations || []; d.fields = d.fields || {}; d.fieldSources = d.fieldSources || {}; d.fieldGrades = d.fieldGrades || {};
    d.pinned = d.pinned || []; d.undetermined = d.undetermined || []; d.derived = d.derived || {}; d.photoIds = d.photoIds || [];
    d.facts.forEach(f => { f.participants = f.participants || []; f.details = f.details || {}; });
    return d;
  }
  // ---------- a step outside the form: on the map, or the edges dialog (31.6) ----------
  // Such a step ends by writing into one fact of the marker. Meanwhile facts can be added and removed in the form, and
  // another marker can be opened in it. So the fact is found again by its name and not by its number, and only in the
  // marker the step was started from. Opening another marker, or closing the editor, ends the step, and asks first if
  // that would lose something.
  let step = null; // { on: does it still go on, work: what he would lose, in words, or '', doing: what he is at, end }
  function toFact(i, put) { // `put` gets the fact and what the step has to give; false: it has no place for it any more
    const marker = id, fact = draft.facts[i].id;
    return (...got) => {
      const f = draft && id === marker ? draft.facts.find(x => x.id === fact) : null;
      if (!f || put(f, ...got) === false) { UI.toast('What this was for is no longer there, so nothing was changed', 'error'); return; }
      render();
    };
  }
  function onTheMap(start, doing = 'drawing') {
    if (!mayTakeMap()) return;
    App.showTab('map'); start();
    const no = MapView.stepNo();
    step = { on: () => !!no && MapView.stepNo() === no, work: MapView.pickHasWork, doing, end: MapView.cancelPick };
    syncView(); // (the yellow bar came before this was known to be a step of the form's own, which needs no way back)
  }
  // (The picture can have been taken off the map since the form was built. Then that is what he is told, and nothing on the map ends.)
  const onPicture = start => (Overlay.isActive() ? onTheMap(start) : start());
  const stepOn = () => !!step && step.on();
  function endStep() { const s = step; step = null; if (s && s.on()) s.end(); }
  const nameHere = () => draft && draft.name || 'the marker being edited';
  // These three only ask (true: go on), so that what needs two answers touches nothing before it has both.
  const askStep = () => !(stepOn() && step.work()) || confirm(`You are still ${step.doing} for "${nameHere()}" on the map. Stop and lose ${step.work()}?`);
  const askMap = () => askStep() && MapView.askStop(); // (what is being drawn for a new marker is no step of the editor: MapView asks about that)
  const askDiscard = (then = '', keep = '') => confirm(`"${draft.name || 'The marker being edited'}" ${isNew ? 'is not saved yet. Discard it' : 'has unsaved changes. Discard them'}${then}?${keep}`);
  function mayEndStep() { if (!askStep()) return false; endStep(); return true; }
  // The map is wanted for something else, by the form or by another tool of the map: whatever is being drawn there ends (31.16).
  function mayTakeMap() { if (!askMap()) return false; endStep(); MapView.cancelPick(); return true; }
  // What an import would lose here, in words (31.8); '' when nothing. (An import closes the editor: see Store.subscribe.)
  function unsaved() {
    const name = `"${nameHere()}"`;
    return isDirty() ? `the unsaved changes to ${name}` : stepOn() && step.work() ? `${step.work()} for ${name} on the map` : '';
  }
  // The editor is closed, whatever closed it.
  function leave() { draft = null; id = null; isNew = false; drawer.classList.add('hidden'); endStep(); }

  // Opening a marker while another has unsaved changes asks first (the editor may be parked out of sight).
  function mayReplace() {
    if (!(isDirty() ? askDiscard() : askStep())) return false;
    endStep(); return true;
  }
  const stay = () => { if (stepOn()) App.showTab('map'); else unpark(); }; // after a "no": back to what he was at
  // A point, an area or a route for a new marker opens here when it is finished, in place of what is open now. When he was asked about
  // unsaved changes only then, a "no" cost him the whole drawing. So every tool asks before he begins (`mayStart`), and MapView once
  // more at the end, in case he has typed something since (`mayOpen`). False: he said no, and all is as it was (31.16).
  // `what`: what he wants to do with the new marker. ("Change border here" starts at a marker that is there, and has none.)
  function mayStart(what) {
    const lost = isDirty();
    if (!askMap() || (lost && !mayDrop(what, `${isNew ? 'it' : 'them'}, so that you can save "${nameHere()}" first.`))) return false;
    endStep(); MapView.cancelPick();
    if (lost) cancel(true); // (a marker without unsaved changes stays open beside the map until the other one takes its place)
    return true;
  }
  // `again`: how he ends the step once more after a "no"; `drawn`: whether there is a drawing that is kept. The step is left to MapView.
  function mayOpen(what, again, drawn) {
    const lost = isDirty();
    if (!(lost ? mayDrop(what, `${drawn ? 'both' : isNew ? 'it' : 'them'}: save "${nameHere()}" first, then ${again}.`) : askStep())) return false;
    endStep();
    if (lost) cancel(true);
    return true;
  }
  function mayDrop(what, kept) {
    if (what ? askDiscard(` and ${what}`, `\n\nCancel keeps ${kept}`) : askDiscard()) return true;
    stay(); return false;
  }
  // slot: a date to go to (from the conflicts panel): its fact is opened and its date box marked
  function open(markerId, slot) {
    const m = Store.marker(markerId); if (!m) return;
    if (draft && !isNew && id === markerId) { unpark(); showSlot(slot); return; } // already being edited: just show it
    if (!mayReplace()) { stay(); return; }
    clearTimeout(unparkTimer); parked = false;
    id = markerId; isNew = false;
    draft = copyOf(m); setBase(m); news = null; newEdit();
    openFacts = new Set(); flagSlot = null;
    safeRender();
    drawer.classList.remove('hidden');
    syncView();
    if (slot) showSlot(slot);
    else if (!touch()) drawer.querySelector('[data-bind="name"]')?.focus(); // on a tablet this would pop the keyboard up at once
  }
  let flagSlot = null; // the date box the conflicts panel pointed at: marked until another marker is opened
  function showSlot(slot) {
    if (!slot || !draft) return;
    const fid = String(slot).replace(/^fact:/, '').replace(/:end$/, '');
    const f = (draft.facts || []).find(x => x.id === fid || (x.stops || []).some(s => s.id === fid)); // a stop's date is inside its journey fact
    if (!f) return;
    flagSlot = slot; openFacts.add(f.id); safeRender();
    const el = drawer.querySelector('.field.flagged'); if (el) el.scrollIntoView({ block: 'center' });
  }
  // A new marker lives only in the draft until it is saved (so cancelling leaves nothing behind).
  function openNew(data = {}) {
    if (!mayReplace()) { stay(); return; }
    clearTimeout(unparkTimer); parked = false;
    draft = tidy(Object.assign(blankMarker(), JSON.parse(JSON.stringify(data))));
    draft.facts.forEach(f => { f.id = f.id || Store.uid(); });
    openFacts = new Set(draft.facts.map(f => f.id));
    id = draft.id; isNew = true;
    setBase(null); news = null; newEdit();
    applyCategoryFields();
    // An outline that he has drawn counts as unsaved at once: Close asks, and it is kept if the app is closed (31.16).
    savedSnapshot = draft.facts.some(f => f.where && f.where.coords && f.where.coords.length) ? '' : snapshot();
    safeRender();
    drawer.classList.remove('hidden');
    syncView();
    const name = drawer.querySelector('[data-bind="name"]');
    if (name) { name.focus(); name.select(); }
  }
  function isOpen() { return !!draft; }
  function cancel(force = false) {
    if (!force && !(isDirty() ? confirm(isNew ? 'Close without saving this new marker?' : 'Close without saving your changes?') : mayEndStep())) return;
    leave(); drawer.innerHTML = '';
  }
  function save() {
    if (arrived && midStep()) { UI.toast('Finish or cancel the step on the map first, then press Save', 'error'); return; }
    // What a sync changed in this marker and the form does not show yet comes in first (31.1): the draft is about to
    // replace the saved marker whole, and a fact it does not hold is recorded as removed.
    const came = takeIn();
    const bad = [];
    if (!draft.name.trim()) bad.push('Name is required');
    draft.facts.forEach(f => {
      const t = Store.factType(f.typeId), title = f.label || (t ? t.name : 'fact');
      for (const k of ['date', 'dateMin', 'dateMax', 'dateEnd', 'dateEndMin', 'dateEndMax']) if (!Dates.isValid(f[k])) bad.push(`${title}: "${f[k]}" is not a date I understand`);
      for (const s of Store.stopsOf(f)) for (const k of ['date', 'dateMin', 'dateMax', 'dateEnd', 'dateEndMin', 'dateEndMax']) if (!Dates.isValid(s[k])) bad.push(`${title}, stop at ${Store.stopName(s)}: "${s[k]}" is not a date I understand`);
      if ((f.dateMin && !f.dateMax) || (!f.dateMin && f.dateMax)) { /* one-sided limit: allowed */ }
    });
    if (bad.length) { if (came) safeRender(); UI.toast(bad[0], 'error'); return; }
    if (news) news.saved = true;
    draft.name = draft.name.trim();
    draft.tags = (Array.isArray(draft.tags) ? draft.tags : String(draft.tags).split(',')).map(s => String(s).trim()).filter(Boolean);
    persistDraft(); // the last words typed too, in case the save finds no room (31.5)
    editSaved(); // (before the save: the copy of it in the spare store has to know)
    const wasNew = isNew, data = draft, before = unstored && unstored.id === data.id ? unstored.base : base;
    draft = null; isNew = false; // the store event must not be taken for an outside change
    const cur = wasNew ? null : Store.marker(data.id);
    data.facts.forEach(f => {
      const sf = cur && cur.facts.find(x => x.id === f.id); CALC.forEach(k => { if (sf && sf[k]) f[k] = sf[k]; else delete f[k]; });
      (f.stops || []).forEach(s => { const ss = sf && (sf.stops || []).find(x => x.id === s.id); CALC.forEach(k => { if (ss && ss[k]) s[k] = ss[k]; else delete s[k]; }); });
    });
    const saved = wasNew ? Store.addMarker(data) : Store.updateMarker(data.id, data);
    Room.say('Saved');
    // stay open on the saved marker: derived dates, mirrored lines and time gaps refresh in place
    const scroll = drawer.querySelector('.drawer-body')?.scrollTop || 0;
    id = saved.id; draft = copyOf(saved); setBase(saved);
    unstored = { id, base: before }; // until the next line knows better
    Store.settled().then(persistDraft); // the kept copy goes as soon as the save is safe: found at the next start it would be an edit from before this Save
    safeRender();
    const body = drawer.querySelector('.drawer-body'); if (body) body.scrollTop = scroll;
  }
  function remove() {
    if (isNew) { cancel(); return; }
    if (!confirm(`Delete "${draft.name}" and all of its facts?`)) return;
    const d = id; savedSnapshot = '';
    leave(); drawer.innerHTML = '';
    Store.deleteMarker(d);
  }

  // ---------- two-way binding for simple text boxes ----------
  function onInput(e) {
    const el = e.target;
    persistSoon();
    if (!draft || !el.isConnected) return; // an element-level handler may already have re-rendered
    if (el.dataset.field != null) { draft.fields[el.dataset.field] = el.value; return; }
    const path = el.dataset.bind; if (!path) return;
    let val = el.type === 'checkbox' ? el.checked : el.value;
    const parts = path.split('.');
    let obj = draft;
    for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
    const key = parts[parts.length - 1];
    if ((key === 'lat' || key === 'lng') && val !== '' && isNaN(+val)) {
      const p = UI.parseLatLng(val); // a whole position pasted into one box ("31.7683, 35.2137" or degrees) fills both
      if (p) { obj.lat = p.lat; obj.lng = p.lng; if (e.type === 'change') render(); return; }
    }
    if (key === 'lat' || key === 'lng') val = val === '' ? null : (isNaN(+val) ? obj[key] : +val);
    obj[key] = val;
    if (path === 'categoryId' && e.type === 'change') { applyCategoryFields(); render(); }
    if (path === 'kind' && e.type === 'change') render();
  }
  function applyCategoryFields() {
    const cat = Store.category(draft.categoryId);
    if (!cat) return;
    for (const f of cat.fields) if (!(f in draft.fields)) draft.fields[f] = '';
  }

  // Time gaps, anchors and undeterminable marks are saved at once, and the solver may move this marker's dates while
  // the editor is open: bring that into the draft. A date a time gap works out, or did until now, takes the saved
  // value (its box could not be typed in), or Save would write the old date back as if it were typed.
  function syncDraftFromStore(rerender) {
    if (isNew || !draft || !Store.marker(id)) return;
    if (!heldBack()) takeIn();
    if (rerender) render();
  }

  // A date box with its time-gap controls: ⛓ relate, 🔒 anchor, a caption when the date is reckoned, and an
  // "approximate" tick box that opens earliest / latest boxes (the main box is then the most-likely date).
  const approxOpen = new Set(); // slots whose earliest/latest boxes are shown
  function dateField(label, bind, slot, value, placeholder, approx) {
    const ref = { kind: 'marker', id, slot };
    const inStore = !isNew && Store.refExists(ref);
    const st = inStore ? Relations.slotState(ref) : null;
    const reckoned = !!(st && st.derived && !st.pinned);
    const undet = !!(st && st.undetermined);
    const hasRange = approx && !!(approx.min || approx.max);
    // limits on the ends of this date: what its ties work out, and which tie governs each end
    const win = inStore && approx ? Relations.windowOf(ref) : null;
    const hasWin = !!(win && (win.minTies.length || win.maxTies.length || win.auto)); // ties on an end, or the order of a journey's stops
    const open = hasRange || approxOpen.has(slot) || hasWin;
    const endChain = part => h('button', { type: 'button', class: 'small icon', disabled: !inStore,
      title: !inStore ? 'Save the marker first, then this end can be tied to another date' : (part === 'min' ? 'Tie the earliest end to another date: "not before…"' : 'Tie the latest end to another date: "not after…"'),
      onclick: () => Relations.pick(ref, { part, onDone: () => syncDraftFromStore(true) }) }, '⛓');
    const tiedHint = (v, by) => (by && v ? `${Dates.formatInput(v)} (tied)` : 'YYYY');
    const input = h('input', { type: 'text', 'data-bind': bind, value: undet ? '' : (value ?? ''), placeholder: undet ? 'undeterminable' : (open ? 'most likely (optional)' : placeholder),
      readonly: reckoned || undet, class: reckoned ? 'derived-input' : '', title: reckoned ? 'Reckoned from a time gap. Anchor it (🔒) to type a date here.' : '' });
    let approxRow = null, approxTick = null;
    if (approx && !undet) {
      approxTick = h('input', { type: 'checkbox', checked: open, title: hasWin ? 'The earliest and latest boxes stay open while an end is tied to another date' : 'Approximate: give the earliest and latest it could be', disabled: reckoned || hasWin, onchange: e => { if (e.target.checked) approxOpen.add(slot); else { approxOpen.delete(slot); const f = approx.obj || draft.facts[approx.i]; if (approx.end) { f.dateEndMin = ''; f.dateEndMax = ''; } else { f.dateMin = ''; f.dateMax = ''; } } render(); } });
      if (open) approxRow = h('div', { class: 'approx-rows' }, h('div', { class: 'row approx-row' }, // earliest and latest each on a line of their own
        h('span', { class: 'approx-label' }, 'earliest'),
        h('input', { type: 'text', 'data-bind': approx.minBind, value: approx.min || '', placeholder: tiedHint(win && win.E, win && win.eBy), readonly: reckoned, class: reckoned ? 'derived-input' : '', title: 'The earliest it can be. Type a date, or tie this end to another date with ⛓.' }),
        h('div', { class: 'narrow' }, endChain('min'))), h('div', { class: 'row approx-row' },
        h('span', { class: 'approx-label' }, 'latest'),
        h('input', { type: 'text', 'data-bind': approx.maxBind, value: approx.max || '', placeholder: tiedHint(win && win.L, win && win.lBy), readonly: reckoned, class: reckoned ? 'derived-input' : '', title: 'The latest it can be. Type a date, or tie this end to another date with ⛓.' }),
        h('div', { class: 'narrow' }, endChain('max'))));
    }
    const chain = h('button', { type: 'button', class: 'small icon', disabled: !inStore, title: !inStore ? 'Save the marker first, then you can tie this date to another date' : 'Ties: place this date from another date ("130 years after Adam was born"), or limit it ("not before…", "not after…")',
      onclick: () => Relations.pick(ref, { onDone: () => syncDraftFromStore(true) }) }, '⛓');
    const pin = st && (st.related || st.pinned) ? h('button', { type: 'button', class: 'small icon' + (st.pinned ? ' src-on' : ''),
      title: st.pinned ? 'Anchor: other dates are reckoned from this one. Click to release it.' : 'Make this date the anchor, so the related dates are reckoned from it',
      onclick: () => { Store.setPinned(ref, !st.pinned); syncDraftFromStore(true); } }, '🔒') : null;
    const restore = undet ? h('button', { type: 'button', class: 'small', title: 'Stop treating this date as undeterminable', onclick: () => { Store.setUndetermined(ref, false); syncDraftFromStore(true); } }, 'Restore') : null;
    let caption = null;
    if (reckoned) caption = h('div', { class: 'rel-caption' }, '⛓ reckoned from ' + Relations.describeDerived(ref) + (st.range && st.range.min !== st.range.max ? ` → ${Dates.formatRange(st.range.date, st.range.min, st.range.max)}` : ''));
    // a date in a chain of time gaps none of whose dates is known yet: say so, or the empty box explains nothing
    else if (inStore && !undet && !value && Relations.undetermined().has(Store.refKey(ref))) caption = h('div', { class: 'rel-caption' }, '⛓ A time gap ties this date to others, and none of them has a date yet. Type a date in one of them and the rest follow.');
    // what the ties on the ends work out: one line per end, naming the tie that governs it
    let winCaption = null;
    if (hasWin && !undet) {
      const more = n => (n > 1 ? ` (and ${n - 1} more)` : '');
      const lines = [], left = win.left.length, count = ties => ties.filter(r => !win.left.includes(r)).length;
      const nMin = count(win.minTies), nMax = count(win.maxTies);
      if (win.E && win.eBy) lines.push(`⛓ earliest ${Dates.formatInput(win.E)}: ${Relations.governText(win.eBy)}${more(nMin)}`);
      else if (nMin) lines.push(`⛓ earliest: ${nMin} tie${nMin > 1 ? 's' : ''}, waiting for the other date${nMin > 1 ? 's' : ''}`);
      if (win.L && win.lBy) lines.push(`⛓ latest ${Dates.formatInput(win.L)}: ${Relations.governText(win.lBy)}${more(nMax)}`);
      else if (nMax) lines.push(`⛓ latest: ${nMax} tie${nMax > 1 ? 's' : ''}, waiting for the other date${nMax > 1 ? 's' : ''}`);
      if (left) lines.push(`⛓ ${left} tie${left > 1 ? 's' : ''} on this date left out for now: ${left > 1 ? 'they go' : 'it goes'} round in a circle (see ⚠ Conflicts)`); // 31.2
      const a = Dates.parse(win.E), b = Dates.parse(win.L);
      if (a && b && !win.conflict && b.y - a.y > 0) lines.push(`window ${b.y - a.y} year${b.y - a.y === 1 ? '' : 's'}`);
      winCaption = h('div', { class: 'rel-caption' }, ...lines.map(t => h('div', {}, t)));
    }
    // a date in conflict says what clashes, in the panel's own words, and "Show" opens the panel at that entry
    const note = st && st.conflict ? Relations.conflictNote(ref) : null;
    if (note) caption = h('div', { class: 'rel-caption conflict' }, '⚠ ' + note.text + ' ', h('a', { class: 'mlink', style: { color: 'inherit', cursor: 'pointer', textDecoration: 'underline' }, onclick: e => { e.preventDefault(); Relations.showConflicts(note.key); } }, 'Show'));
    if (undet) caption = h('div', { class: 'rel-caption' }, 'Marked undeterminable: not placed on the timeline.');
    return h('label', { class: 'field' + (slot === flagSlot ? ' flagged' : '') }, label,
      h('div', { class: 'row date-main', style: { gap: '4px' } }, input, approxTick ? h('div', { class: 'narrow approx-tick', title: approxTick.title }, approxTick, h('span', { onclick: e => { e.preventDefault(); if (!approxTick.disabled) approxTick.click(); } }, 'range')) : null, h('div', { class: 'narrow' }, chain), pin ? h('div', { class: 'narrow' }, pin) : null, restore ? h('div', { class: 'narrow' }, restore) : null),
      approxRow, winCaption, caption);
  }

  // ---------- rendering ----------
  // A section: heading row that opens/closes it (remembered per device; long sections start closed), a count,
  // and a ⓘ whose hint shows on hover or on tap.
  function section(title, opts, ...kids) {
    const { key = title.toLowerCase(), hint = '', count = null } = opts || {};
    const st = sectionState();
    const open = key in st ? !!st[key] : !(count != null && count > 8);
    const head = h('h3', { class: 'ed-head', title: open ? 'Close this section' : 'Open this section' },
      h('span', { class: 'ed-arrow' }, open ? '▾' : '▸'), h('span', { class: 'ed-title' }, title),
      count != null ? h('span', { class: 'ed-count' }, `(${count})`) : null);
    if (hint) {
      const pop = h('div', { class: 'hint-pop' }, hint);
      const info = h('button', { type: 'button', class: 'ed-info', title: hint, onclick: e => { e.stopPropagation(); pop.classList.toggle('open'); } }, 'ⓘ');
      head.append(h('span', { class: 'ed-info-wrap' }, info, pop));
    }
    head.addEventListener('click', () => { setSectionOpen(key, !open); render(); });
    const body = h('div', { class: 'ed-body' + (open ? '' : ' hidden') }, ...kids);
    return h('div', { class: 'ed-section' + (open ? '' : ' closed') }, head, body);
  }
  const field = (label, input) => h('label', { class: 'field' }, label, input);
  const row = (...kids) => h('div', { class: 'ed-row' }, ...kids);
  const txt = (bind, value, extra = {}) => h('input', Object.assign({ type: 'text', 'data-bind': bind, value: value ?? '' }, extra));

  function render() {
    const m = draft;
    const scroll = drawer.querySelector('.drawer-body')?.scrollTop || 0;
    // Chrome sends a last `change` from the box being typed in as it is taken off the page. Once the draft is not the
    // one that form showed, its numbers may mean other facts: the text of one note would land in the next one's.
    deaf = shown !== draft; drawer.innerHTML = ''; deaf = false; shown = draft;
    const cat = Store.category(m.categoryId);

    const catSel = UI.select([['', '— none —'], ...Store.categories().map(c => [c.id, `${c.icon} ${c.name}`]), ['__new', '+ New category…']], m.categoryId || '', { 'data-bind': 'categoryId' });
    catSel.addEventListener('change', e => {
      if (e.target.value === '__new') {
        const name = prompt('Name of the new category:');
        if (name && name.trim()) { const c = Store.addCategory({ name: name.trim(), color: '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0') }); draft.categoryId = c.id; }
        else draft.categoryId = m.categoryId;
        applyCategoryFields(); render();
      }
    });
    const colorInput = h('input', { type: 'color', value: m.color || Store.displayColor(m), 'data-bind': 'color', title: 'Override colour' });
    const colorReset = h('button', { type: 'button', class: 'small', title: 'Use the category colour', onclick: () => { draft.color = ''; render(); } }, m.color ? 'Use category colour' : 'Category colour ✓');

    const saved = Store.marker(draft.id);
    const mirrorCount = saved && saved.mirrors ? saved.mirrors.length : 0;
    const filledFields = Object.values(m.fields || {}).filter(v => v !== '' && v != null).length;
    const body = h('div', { class: 'drawer-body' },
      section('Basics', { key: 'basics' },
        h('div', { class: 'ed-top' },
          renderPortrait(),
          h('div', { class: 'ed-top-fields' },
            field('Name', txt('name', m.name)),
            row(field('Shape', UI.select([['pin', '📍 Point'], ['area', '⬠ Area'], ['path', '➡️ Route']], m.kind, { 'data-bind': 'kind' })),
                field('Category', catSel)))),
        row(field('Colour', row(h('div', { class: 'narrow' }, colorInput), colorReset)),
            field('Icon (emoji)', txt('icon', m.icon, { placeholder: cat ? cat.icon : '📍', maxlength: 4 }))),
        row(field('Summary (one line)', txt('summary', m.summary)),
            field('Sex (for brother/sister wording)', UI.select([['', '— not said —'], ['male', 'Male'], ['female', 'Female']], m.sex || '', { 'data-bind': 'sex', title: 'Used only to word derived sibling ties as brother or sister' }))),
        field('Tell apart as (used only when another marker shares the name)', txt('tellApart', m.tellApart, { placeholder: (!isNew && Store.marker(m.id) && Store.tagOf(Object.assign({}, Store.marker(m.id), { tellApart: '' }))) || 'e.g. son of Cain — filled in from the father, birth year or category when blank' })),
      ),
      section('Facts', { key: 'facts', count: m.facts.length + mirrorCount, hint: 'Everything that happened: when, where, with whom, and the source. Begins/Ends, locations and ties all follow from the facts. Click a line to open or close its card.' },
        h('div', { id: 'ed-facts' }, renderFacts()),
        renderAddFact()),
      ...renderWhere23(m),
      section('Fields', { key: 'fields', count: filledFields, hint: 'Undated details (occupation, tribe, nationality…). Press ＋ beside a field for sub-fields, 📖 for its source.' },
        h('div', { id: 'ed-fields' }, renderFields()),
        h('button', { type: 'button', class: 'small', onclick: () => { const k = prompt('Field name:'); if (k && k.trim() && !(k.trim() in draft.fields)) { draft.fields[k.trim()] = ''; render(); } } }, '+ Add field'),
        field('Tags (comma separated)', txt('tags', Array.isArray(m.tags) ? m.tags.join(', ') : m.tags)),
        field('Notes', h('textarea', { 'data-bind': 'description', rows: 4 }, m.description)),
      ),
      section('Images', { key: 'images', count: m.photoIds.length, hint: 'Extra pictures shown in the bubble. Every image lives in the library and can carry its own sources.' },
        renderGallery()),
      section('Sources', { key: 'sources', count: m.citations.length, hint: cat && cat.sourceId && Store.source(cat.sourceId)
          ? `Default source for ${cat.name}: ${Store.sourceLabel(cat.sourceId)}. Add citations below when this marker draws on something else; each fact can also cite its own source.`
          : 'Citations for the marker as a whole. Each fact can also cite its own source and page.' },
        h('div', { id: 'ed-cites' }, renderCitations()),
        h('button', { type: 'button', class: 'small', onclick: () => { draft.citations.push({ sourceId: null, page: '', note: '' }); render(); } }, '+ Add citation'),
        field('Source notes (free text)', h('textarea', { 'data-bind': 'sources', rows: 2, placeholder: 'Anything about the evidence that does not fit a citation' }, m.sources)),
      ),
      section('Time gaps', { key: 'gaps', count: isNew ? 0 : Store.relationsFor(id).length, hint: 'A time gap ties one of this marker\'s dates to another date by a fixed gap. Anchors (🔒) are the fixed dates; the rest are reckoned from them.' },
        h('div', { id: 'ed-relations' }, renderRelations())),
    );
    drawer.append(
      h('div', { class: 'drawer-head' }, h('h2', {}, isNew ? 'New marker' : 'Edit marker'), h('span', { class: 'spacer' }),
        h('button', { class: 'small ed-min', title: 'Hide the editor to look at the map or another tab. Your work is kept, and a button brings you back.', onclick: () => park() }, '▁ Minimise'),
        h('button', { class: 'primary small', onclick: save }, 'Save'),
        h('button', { class: 'icon-btn', title: 'Close', onclick: () => cancel() }, '✕')),
      renderNews() || '',
      body,
      h('div', { class: 'drawer-foot' },
        h('button', { class: 'primary', onclick: save }, 'Save'),
        h('button', { onclick: () => cancel(), title: 'Close the editor (asks first if there are unsaved changes)' }, 'Close'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'danger', onclick: remove }, 'Delete')),
    );
    body.scrollTop = scroll;
    persistSoon();
  }

  // ---------- facts ----------
  function factTypeOptions() {
    const all = Store.factTypes();
    const defaults = Facts.defaultTypeIdsFor(Store.category(draft.categoryId)).filter(idv => all.some(t => t.id === idv));
    const rest = all.filter(t => !defaults.includes(t.id)).sort((a, b) => a.name.localeCompare(b.name));
    return { defaults: defaults.map(idv => all.find(t => t.id === idv)), rest };
  }
  function typeSelect(current, onChange) {
    const { defaults, rest } = factTypeOptions();
    const sel = h('select');
    const add = (group, list) => { const og = h('optgroup', { label: group }); list.forEach(t => og.append(h('option', { value: t.id, selected: t.id === current }, t.name))); if (list.length) sel.append(og); };
    if (defaults.length) { add('Usual for this category', defaults); add('All fact types', rest); }
    else rest.forEach(t => sel.append(h('option', { value: t.id, selected: t.id === current }, t.name)));
    sel.append(h('option', { value: '__new' }, '+ New fact type…'));
    sel.addEventListener('change', () => {
      if (sel.value === '__new') { DataTab.editFactType(null, t => { if (t) onChange(t.id); else render(); }); return; }
      onChange(sel.value);
    });
    return sel;
  }
  function sortedFactIndexes() {
    return draft.facts.map((f, i) => ({ f, i })).sort((a, b) => {
      const da = a.f.date ? Dates.toDays(a.f.date) : null, db = b.f.date ? Dates.toDays(b.f.date) : null;
      if (da == null && db == null) return a.i - b.i;
      if (da == null) return 1; if (db == null) return -1;
      return da - db || a.i - b.i;
    }).map(x => x.i);
  }
  function renderFacts() {
    if (!draft.facts.length) return [h('p', { class: 'muted' }, 'No facts yet. Add one below: Born, Died, Located at, Took place…'), ...renderMirrors()];
    const out = [];
    let sawUndated = false;
    for (const i of sortedFactIndexes()) {
      const f = draft.facts[i];
      if (!sawUndated && !f.date && out.length) { sawUndated = true; out.push(h('div', { class: 'ed-sep' }, 'undated')); }
      else if (!f.date) sawUndated = true;
      out.push(openFacts.has(f.id) ? renderFact(i) : renderFactLine(i));
    }
    return [...out, ...renderMirrors()];
  }
  // One line per closed fact: "1 Jan 1901 BC · Born · Father: Abraham · Beersheba"; click to open the card.
  function renderFactLine(i) {
    const f = draft.facts[i];
    const t = Store.factType(f.typeId);
    const bits = [];
    const w = Facts.when(f);
    const whenLabel = Facts.whenLabel(w, !!(t && t.hasEnd)); // the date, or its window when no date is known
    if (whenLabel) bits.push(whenLabel);
    const who = (f.participants || []).map(p => { const o = Store.marker(p.markerId); const r = t && t.roles.find(x => x.id === p.roleId); const part = t && t.journey ? UI.partText(f.stops, p) : ''; return o ? `${r ? r.name : 'with'}: ${Store.displayName(o)}${part ? ` (${part})` : ''}` : ''; }).filter(Boolean).join(', ');
    let place = f.placeLabel || '';
    if (!place && f.where && f.where.kind === 'marker') place = (Store.marker(f.where.markerId) || {}).name || '';
    else if (!place && f.where && f.where.kind === 'point') place = `${(+f.where.lat).toFixed(2)}, ${(+f.where.lng).toFixed(2)}`;
    else if (!place && f.where && f.where.coords) place = `${f.where.coords.length}-point ${f.where.kind}`;
    const trip = t && t.journey ? UI.journeyText(f) : '';
    const line = h('div', { class: 'fact-line', title: 'Open this fact', onclick: () => { openFacts.add(f.id); render(); } },
      h('span', { class: 'ed-arrow' }, '▸'),
      bits.length ? h('span', { class: 'muted' }, bits.join(' ') + ' · ') : null,
      h('strong', {}, f.label || (t ? t.name : 'Fact')),
      who ? ' · ' + who : '', place ? ' · ' + place : '', trip ? ' · ' + trip : '',
      f.confidence ? h('span', { html: ' ' + UI.gradeBadgeHTML(f.confidence, f.reason) }) : null);
    return line;
  }
  // Facts typed on other markers that name this one (Son: Isaac from Isaac's Born fact). Read-only here.
  function renderMirrors() {
    const saved = Store.marker(draft.id);
    const list = saved && saved.mirrors ? saved.mirrors : [];
    if (!list.length) return [];
    return [h('p', { class: 'hint', style: { marginTop: '10px' } }, 'From other markers (edit them there):'),
      ...list.map(mi => {
        const o = Store.marker(mi.markerId); if (!o) return null;
        const when = mi.when ? mi.when + ' · ' : ''; // the date, or its window: never the middle of a window
        return h('div', { class: 'card fact-card mirror-card' },
          h('div', { class: 'row' },
            h('span', {}, when, h('strong', {}, mi.factTitle), ' · ', h('strong', {}, mi.word + ': '), o.name, mi.place ? ' · ' + mi.place : '', UI.journeyText(mi) ? ' · ' + UI.journeyText(mi) : '', UI.partText(mi.stops, mi) ? ' · ' + UI.partText(mi.stops, mi) : '', h('span', { class: 'muted' }, ` · from ${o.name}'s ${mi.factTitle} fact${mi.member ? ', which applies to its members' : mi.placed ? ', which also places this marker' : mi.covered ? '; the longer journey it is part of places this marker' : ''}`)),
            h('button', { type: 'button', class: 'small narrow', title: `Open ${o.name} to edit that fact`, onclick: () => open(o.id) }, '✏️ ' + o.name)));
      }).filter(Boolean)];
  }
  function renderFact(i) {
    const f = draft.facts[i];
    const t = Store.factType(f.typeId) || { name: 'Fact', hasDate: true, hasEnd: false, place: 'any', roles: [], details: [] };
    const card = h('div', { class: 'card fact-card' });
    // title row
    card.append(row(
      h('button', { type: 'button', class: 'small narrow ed-close-fact', title: 'Close this fact (keeps it)', onclick: () => { openFacts.delete(f.id); render(); } }, '▾'),
      typeSelect(f.typeId, v => { draft.facts[i].typeId = v; render(); }),
      h('input', { type: 'text', 'data-bind': `facts.${i}.label`, value: f.label, placeholder: `label (default: ${t.name})`, title: 'Optional wording shown instead of the type name, e.g. "Created" for Adam' }),
      h('button', { type: 'button', class: 'small narrow', title: 'Remove this fact', onclick: () => { if (confirm(`Remove the fact "${Store.factTitle(f)}"?`)) { draft.facts.splice(i, 1); render(); } } }, '✕')));
    // dates
    if (t.hasDate !== false) {
      const dates = [dateField(t.hasEnd ? 'From' : 'When', `facts.${i}.date`, 'fact:' + f.id, f.date, 'YYYY-MM-DD, 1776, 44 BC', { i, end: false, min: f.dateMin, max: f.dateMax, minBind: `facts.${i}.dateMin`, maxBind: `facts.${i}.dateMax` })];
      if (t.hasEnd) dates.push(dateField('Until', `facts.${i}.dateEnd`, 'fact:' + f.id + ':end', f.dateEnd, 'optional', { i, end: true, min: f.dateEndMin, max: f.dateEndMax, minBind: `facts.${i}.dateEndMin`, maxBind: `facts.${i}.dateEndMax` }));
      const copyBtn = h('button', { type: 'button', class: 'small', title: 'Use the date shown on the map time slider', onclick: () => { const tt = MapView.time(); if (tt != null) { draft.facts[i].date = Dates.iso(tt); render(); } } }, '⏱');
      card.append(h('div', { class: 'ed-row date-row' }, ...dates, h('div', { class: 'narrow', style: { alignSelf: 'flex-end', paddingBottom: '2px' } }, copyBtn)));
    }
    // where
    if (t.place !== 'none') card.append(renderWhere(i, t));
    if (t.journey) card.append(renderJourney(i));
    // roles
    for (const role of t.roles) card.append(renderRole(i, role));
    // 27.1: the fact type's date rules, in words, and the tick that lets this one fact off them
    const ruled = t.hasDate !== false ? t.roles.filter(r => r.rules && r.rules.length) : [];
    if (ruled.length) {
      const off = h('input', { type: 'checkbox', checked: !!f.noRules, onchange: e => { if (e.target.checked) draft.facts[i].noRules = true; else delete draft.facts[i].noRules; render(); } });
      card.append(h('div', { class: 'fact-rules' + (f.noRules ? ' off' : '') },
        h('div', { class: 'fact-rules-list' }, `Date rules of the ${t.name} fact type (Library → Fact types): ` + ruled.flatMap(r => r.rules.filter(u => u.at !== 'until' || t.hasEnd).map(u => Relations.ruleText(u, t.hasEnd, 'the ' + r.name))).join('; ') + '.'),
        h('label', { title: 'Tick this when the rules do not fit this one fact. The rules stay on the fact type and go on holding for every other fact of this type.' }, off, ' does not follow its type\'s date rules')));
    }
    { const ex = renderExcept(i, t); if (ex) card.append(ex); } // 20.2
    // details
    const detailKeys = [...new Set([...(t.details || []), ...Object.keys(f.details || {})])];
    if (detailKeys.length || true) {
      const rows = detailKeys.map(k => h('div', { class: 'kv-row' },
        h('input', { type: 'text', class: 'k', value: k, disabled: true }),
        (() => {
          if (t.id === 'ft_named' && k === 'Kind') { const e = UI.select(Store.NAME_KINDS.map(x => [x, x]), f.details[k] || 'nickname', { class: 'v' }); e.addEventListener('change', () => { draft.facts[i].details[k] = e.value; }); return e; }
          const e = h('input', { type: 'text', class: 'v', value: f.details[k] || '', placeholder: t.id === 'ft_named' && k === 'Name' ? 'the other name, e.g. Abraham' : k }); e.addEventListener('input', () => { draft.facts[i].details[k] = e.value; }); return e; })(),
        h('button', { type: 'button', class: 'small', title: 'Remove detail', onclick: () => { delete draft.facts[i].details[k]; render(); } }, '✕')));
      card.append(h('div', { class: 'fact-details' }, ...rows,
        h('button', { type: 'button', class: 'small', onclick: () => { const k = prompt('Detail name (e.g. Cause, Outcome, Age):'); if (k && k.trim()) { draft.facts[i].details[k.trim()] = draft.facts[i].details[k.trim()] || ''; render(); } } }, '+ Detail')));
    }
    // note + source
    card.append(row(h('input', { type: 'text', 'data-bind': `facts.${i}.note`, value: f.note, placeholder: 'note: the wording, what happened, why' })));
    card.append(row(UI.sourceSelect({ value: f.sourceId, onChange: v => { draft.facts[i].sourceId = v; render(); }, noneLabel: '— source —' }),
      h('input', { type: 'text', 'data-bind': `facts.${i}.page`, value: f.page, placeholder: 'page / verse', style: { flex: '0 0 40%' } })));
    card.append(row(h('div', { class: 'narrow', style: { minWidth: '190px' } }, UI.confidenceSelect(f.confidence, v => { draft.facts[i].confidence = v; render(); })),
      f.confidence ? h('input', { type: 'text', 'data-bind': `facts.${i}.reason`, value: f.reason, placeholder: 'why this grade: ambiguity, cross-references, circumstantial evidence…' }) : h('span', { class: 'muted', style: { fontSize: 'calc(11px * var(--fs))', alignSelf: 'center' } }, 'confidence: your own grade, never taken from the source')));
    return card;
  }
  function renderWhere(i, t) {
    const f = draft.facts[i];
    const w = f.where;
    const allowed = t.place === 'any' ? ['point', 'area', 'route', 'marker'] : t.place === 'point' ? ['point', 'marker'] : t.place === 'area' ? ['area', 'marker'] : ['route', 'marker'];
    const names = { point: 'a point', area: 'an area outline', route: 'a route', marker: 'at / inside another marker' };
    const kindSel = UI.select([['', 'no place'], ...allowed.map(k => [k, names[k]])], w ? w.kind : '');
    kindSel.addEventListener('change', () => {
      const k = kindSel.value;
      draft.facts[i].where = !k ? null : k === 'point' ? { kind: 'point', lat: null, lng: null } : k === 'marker' ? { kind: 'marker', markerId: null } : { kind: k, coords: [] };
      render();
    });
    const parts = [h('div', { class: 'narrow', style: { minWidth: '150px' } }, kindSel)];
    if (w && w.kind === 'point') {
      parts.push(h('input', { type: 'text', 'data-bind': `facts.${i}.where.lat`, value: w.lat ?? '', placeholder: 'lat', title: 'Latitude in decimal degrees (south is negative). A whole position pasted here, such as 31.7683, 35.2137 or 31\u00b046\u2032N 35\u00b013\u2032E, fills both boxes.' }), h('input', { type: 'text', 'data-bind': `facts.${i}.where.lng`, value: w.lng ?? '', placeholder: 'lng', title: 'Longitude in decimal degrees (west is negative). A whole position pasted here fills both boxes.' }),
        h('div', { class: 'narrow' }, h('button', { type: 'button', class: 'small', onclick: () => onTheMap(() => MapView.pickPoint(toFact(i, (x, ll) => { x.where = { kind: 'point', lat: +ll.lat.toFixed(5), lng: +ll.lng.toFixed(5) }; }), `Click on the map to place "${Store.factTitle(f)}"`)) }, '📍 Place on map')),
        w.lat != null && w.lat !== '' ? h('div', { class: 'narrow' }, h('button', { type: 'button', class: 'small', title: 'Drag the pin to a new place; nothing changes until you press Done', onclick: () => onTheMap(() => MapView.movePoint({ lat: w.lat, lng: w.lng }, toFact(i, (x, ll) => { x.where = { kind: 'point', lat: +ll.lat.toFixed(5), lng: +ll.lng.toFixed(5) }; UI.toast('Pin moved in the editor. Press Save to keep it.'); }), `Drag "${Store.factTitle(f)}" to its new place (or click the map), then press Done`), 'moving a pin') }, '✥ Move pin')) : null,
        h('div', { class: 'narrow' }, h('button', { type: 'button', class: 'small', disabled: w.lat == null, title: 'Move the map to this place', onclick: () => { peekMap(); MapView.showPosition({ lat: w.lat, lng: w.lng }, 'pin'); } }, '🎯')));
    } else if (w && (w.kind === 'area' || w.kind === 'route')) {
      const has = !!(w.coords && w.coords.length);
      const earlier = !has && w.kind === 'area' ? borderBefore(i) : null; // 28.3: a border change need not be drawn from nothing
      const fromPicture = toFact(i, (x, coords, rough) => { x.where = Object.assign({}, x.where, { kind: w.kind, coords, rough: w.kind === 'area' ? rough : [] }); UI.toast('Outline drafted from the picture. Press Save to keep it.'); });
      parts.push(h('span', { class: 'muted' }, has ? `${w.coords.length} corners` : 'not drawn yet'),
        has ? h('div', { class: 'narrow' }, h('button', { type: 'button', class: 'small', title: 'Drag, add or delete corners and simplify; nothing changes until you press Done', onclick: () => startEdit(i, 'coords') }, w.kind === 'area' ? '✥ Edit border' : '✥ Edit route')) : null,
        h('div', { class: 'narrow' }, h('button', { type: 'button', class: 'small', title: has ? 'Throw the outline away and click a new one' : 'Click the corners on the map', onclick: () => onTheMap(() => MapView.drawShape(w.kind === 'area' ? 'area' : 'path', [], toFact(i, (x, coords) => { x.where = Object.assign({}, x.where, { kind: w.kind, coords: coords.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]), rough: [] }); }))) }, has ? '↺ Redraw' : '✏️ Draw on map')),
        earlier ? h('div', { class: 'narrow' }, h('button', { type: 'button', class: 'small', title: `Copy the outline of ${earlier.said} into this fact and open it, so only the corners that moved need dragging. That border stays as it was.`, onclick: () => startFromBorder(i, earlier.k) }, '⧉ Start from the border before this date')) : null,
        window.Overlay && Overlay.isActive() ? h('div', { class: 'narrow' }, h('button', { type: 'button', class: 'small', title: 'Click inside a tinted region of the overlaid picture; its outline becomes this shape', onclick: () => onPicture(() => Overlay.fill(fromPicture)) }, '⬚ Fill from picture')) : null,
        window.Overlay && Overlay.isActive() ? h('div', { class: 'narrow' }, h('button', { type: 'button', class: 'small', title: 'Click a drawn line on the overlaid picture; the app follows it', onclick: () => onPicture(() => Overlay.trace(fromPicture)) }, '〰 Trace from picture')) : null,
        h('div', { class: 'narrow' }, h('button', { type: 'button', class: 'small', disabled: !(w.coords && w.coords.length), title: 'Move the map to this shape', onclick: () => { peekMap(); MapView.showPosition({ coords: w.coords }, w.kind === 'area' ? 'area' : 'path'); } }, '🎯')));
    } else if (w && w.kind === 'marker') {
      parts.push(UI.markerSelect({ value: w.markerId, exclude: [id], placeholder: 'which marker (an area, a town, an event)…', onChange: v => { draft.facts[i].where = { kind: 'marker', markerId: v }; } }));
    }
    const line = row(...parts);
    const label = h('input', { type: 'text', 'data-bind': `facts.${i}.placeLabel`, value: f.placeLabel, placeholder: 'place name (e.g. Philadelphia)' });
    const roughRow = w && w.kind === 'area' && w.coords && w.coords.length >= 3 ? renderRoughBorder(i) : null;
    return h('div', { class: 'fact-where' }, line, w ? row(label) : null, roughRow);
  }
  // Rough borders: a "largest possible extent" outline and firm/rough marking of each edge.
  function renderRoughBorder(i) {
    const w = draft.facts[i].where;
    const rough = w.rough || [], hasExt = !!(w.extent && w.extent.length >= 3);
    const sum = [];
    if (rough.length) sum.push(`${rough.length} rough edge${rough.length > 1 ? 's' : ''}`);
    if (hasExt) sum.push(`extent: ${w.extent.length} points${w.extentRough && w.extentRough.length ? ` (${w.extentRough.length} rough)` : ''}`);
    return h('div', { class: 'row', style: { gap: '6px', marginTop: '4px', flexWrap: 'wrap' } },
      h('span', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))', flex: 'none' } }, sum.length ? sum.join(' · ') : 'all edges firm, no extent'),
      h('button', { type: 'button', class: 'small', title: 'Mark which edges of the outline are only guessed', onclick: () => roughEdgesDialog(i, 'coords') }, 'Firm / rough edges…'),
      hasExt ? h('button', { type: 'button', class: 'small', title: 'Drag, add or delete the extent\'s corners; nothing changes until you press Done', onclick: () => startEdit(i, 'extent') }, '✥ Edit extent') : null,
      h('button', { type: 'button', class: 'small', title: hasExt ? 'Throw the extent away and click a new one' : 'Draw a second outline: the furthest the territory might reach', onclick: () => onTheMap(() => MapView.drawShape('area', hasExt ? [] : w.coords, toFact(i, (x, coords) => {
        if (!x.where || x.where.kind !== w.kind) return false;
        x.where.extent = coords.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]); x.where.extentRough = [];
      }))) }, hasExt ? '↺ Redraw extent' : '⬠ Draw extent'),
      hasExt ? h('button', { type: 'button', class: 'small', onclick: () => roughEdgesDialog(i, 'extent') }, 'Extent edges…') : null,
      hasExt ? h('button', { type: 'button', class: 'small', title: 'Remove the extent outline', onclick: () => { delete draft.facts[i].where.extent; delete draft.facts[i].where.extentRough; render(); } }, '✕ extent') : null);
  }
  // Explicit edit mode for an outline: the corners become draggable on the map; Done writes the result into
  // the draft (and Save keeps it), Cancel changes nothing.
  function startEdit(i, which) {
    const w = draft.facts[i].where;
    const coords = which === 'extent' ? w.extent : w.coords, key = which === 'extent' ? 'extentRough' : 'rough';
    onTheMap(() => MapView.editShape(w.kind === 'area' ? 'area' : 'path', coords, toFact(i, (x, pts, rough) => {
      if (!x.where || x.where.kind !== w.kind) return false;
      if (which === 'extent') x.where.extent = pts; else x.where.coords = pts;
      x.where[key] = rough;
      UI.toast('Outline updated in the editor. Press Save to keep it.');
    }), { rough: w[key] || [] }));
  }
  // "Start from the border before this date" (28.3), for a border change added in the editor: the same idea as
  // "Change border here" below, from the fact's side. The border this fact's own would follow is the latest outline
  // of this marker dated on or before this fact's date (one with no date counts as the earliest); while this fact
  // has no date yet, the latest outline there is. Returns { k, said } (its place in draft.facts, and its words).
  function borderBefore(i) {
    const dateOf = x => Facts.when(x).date, dayOf = x => { const d = dateOf(x); return d ? Dates.toDays(d) : null; };
    const mine = dayOf(draft.facts[i]);
    let best = null;
    draft.facts.forEach((x, k) => {
      if (k === i || !x.where || x.where.kind !== 'area' || !(x.where.coords && x.where.coords.length >= 3)) return;
      const d = dayOf(x), v = d == null ? -Infinity : d;
      if (mine != null && v > mine) return;
      if (!best || v >= best.v) best = { k, v, date: dateOf(x) };
    });
    return best && { k: best.k, said: best.date ? `the border of ${Dates.formatInput(best.date)}` : 'the earlier border' };
  }
  function startFromBorder(i, k) {
    const src = draft.facts[k]; if (!src || !src.where || !mayTakeMap()) return;
    draft.facts[i].where = JSON.parse(JSON.stringify(src.where)); // the outline, its rough edges and its extent; the earlier fact keeps its own
    render();
    UI.toast('Border copied: drag the corners that moved, press Done, then Save');
    startEdit(i, 'coords');
  }
  // "Change border here": copy the border in force at the slider's date into a new dated fact and open it for
  // editing, so only the corners that moved need dragging. The earlier border stays as it was.
  function changeBorderHere(markerId) {
    const m = Store.marker(markerId); if (!m) return;
    const tt = MapView.time();
    if (tt == null) { UI.toast('Untick "Show all times" and move the slider to the date of the new border first', 'error'); return; }
    const mv = Store.positionAt(m, tt);
    if (!mv || !(mv.coords && mv.coords.length)) { UI.toast('No border is in force at this date', 'error'); return; }
    if (!(draft && !isNew && id === markerId ? mayTakeMap() : mayStart())) return; // (it can be open already, with a drawing for it)
    open(markerId);
    let i = draft.facts.findIndex(f => f.id === mv.id);
    const src = i >= 0 ? draft.facts[i] : null;
    if (!src || Dates.toDays(src.date) !== tt) {
      const where = JSON.parse(JSON.stringify(src && src.where ? src.where : { kind: 'area', coords: mv.coords, extent: mv.extent || undefined, rough: mv.rough || [], extentRough: mv.extentRough || [] }));
      draft.facts.push({ id: Store.uid(), typeId: src ? src.typeId : 'ft_border', label: '', date: Dates.iso(tt), dateEnd: '', where, placeLabel: src ? src.placeLabel : '', participants: [], details: {}, note: '', sourceId: null, page: '', confidence: '', reason: '' });
      i = draft.facts.length - 1;
      render();
      UI.toast(`New border dated ${Dates.format(tt)}: drag the corners that moved, press Done, then Save`);
    }
    startEdit(i, 'coords');
  }
  function roughEdgesDialog(i, which) {
    const w = draft.facts[i].where;
    const coords = which === 'extent' ? w.extent : w.coords;
    const key = which === 'extent' ? 'extentRough' : 'rough';
    if (!mayEndStep()) return;
    const set = new Set(w[key] || []), ticked = () => [...set].sort((a, b) => a - b).join(), before = ticked();
    const done = toFact(i, x => { if (!x.where || x.where.kind !== w.kind) return false; x.where[key] = [...set].sort((a, b) => a - b); });
    peekMap();
    MapView.showVertexNumbers(coords);
    MapView.showPosition({ coords }, 'area');
    const boxes = coords.map((c, k) => {
      const cb = h('input', { type: 'checkbox', checked: set.has(k) });
      cb.addEventListener('change', () => { if (cb.checked) set.add(k); else set.delete(k); });
      return h('label', { style: { display: 'inline-flex', gap: '4px', alignItems: 'center', padding: '3px 10px 3px 0' } }, cb, `${k + 1} → ${((k + 1) % coords.length) + 1}`);
    });
    const body = h('div', { class: 'ed-edges' },
      h('p', { class: 'hint' }, 'The outline\'s corners are numbered on the map. Tick the edges that are only guessed (they draw dashed with a soft band); leave firm edges unticked (coast, river, treaty line).'),
      h('div', {}, ...boxes),
      h('div', { class: 'row', style: { marginTop: '10px' } },
        h('button', { class: 'small', onclick: () => { boxes.forEach(b => { b.querySelector('input').checked = true; }); coords.forEach((_, k) => set.add(k)); } }, 'All rough'),
        h('button', { class: 'small', onclick: () => { boxes.forEach(b => { b.querySelector('input').checked = false; }); set.clear(); } }, 'All firm'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'primary', onclick: () => { m.close(); done(); } }, 'Done'),
        h('button', { onclick: () => m.close() }, 'Cancel')));
    const m = UI.modal({ title: which === 'extent' ? 'Edges of the extent outline' : 'Edges of the border', body, width: '420px', side: true, onClose: () => { MapView.hideVertexNumbers(); unpark(); } });
    step = { on: () => m.box.isConnected, work: () => (ticked() !== before ? 'what you have ticked' : ''), doing: 'marking the edges', end: m.close };
  }
  // "Starts at" / "Ends at" on a fact whose type is ticked "a journey" (Library, Fact types). Whoever travels
  // (this marker when it is a pin, and everyone in a role ticked "they go there too") is at the start place
  // before the fact's dates and at the end place after them: Facts.deriveJourneys works that out.
  // Between the two boxes: the places along the way, in the order travelled (f.stops). Each row is a marker or a
  // point picked on the map, and is either a stop (Arrived and Left dates, with limits and ties like any date) or
  // a place passed (no dates). Travellers are at a stop between its two dates and on the route between stops.
  function renderJourney(i) {
    const f = draft.facts[i], w = Facts.when(f);
    const box = (label, key, ph) => h('div', { class: 'field' }, label,
      UI.markerSelect({ value: f[key] || null, exclude: [id], placeholder: ph, onChange: v => { if (v) draft.facts[i][key] = v; else delete draft.facts[i][key]; } }));
    const stops = f.stops || [];
    const setStops = list => { if (list.length) draft.facts[i].stops = list; else delete draft.facts[i].stops; render(); };
    const blankStop = at => ({ id: Store.uid(), kind: 'stop', at, label: '', date: '', dateMin: '', dateMax: '', dateEnd: '', dateEndMin: '', dateEndMax: '' });
    const shift = (k, by) => { const list = stops.slice(); const [x] = list.splice(k, 1); list.splice(k + by, 0, x); setStops(list); };
    const point = ll => ({ kind: 'point', lat: +ll.lat.toFixed(5), lng: +ll.lng.toFixed(5) });
    const rows = stops.map((s, k) => {
      const here = s.at.kind === 'marker'
        ? UI.markerSelect({ value: s.at.markerId, exclude: [id], placeholder: 'which place…', onChange: v => { if (v) { draft.facts[i].stops[k].at = { kind: 'marker', markerId: v }; render(); } } })
        : h('input', { type: 'text', 'data-bind': `facts.${i}.stops.${k}.label`, value: s.label || '', placeholder: `name of this point (${(+s.at.lat).toFixed(2)}, ${(+s.at.lng).toFixed(2)})`, title: 'A point picked on the map. Give it a name if it has one.' });
      const kindSel = UI.select([['stop', 'a stop'], ['pass', 'a place passed']], s.kind, { title: 'A stop has Arrived and Left dates and the travellers stay there. A place passed is only on the way: no dates, no stay.' });
      kindSel.addEventListener('change', () => { draft.facts[i].stops[k].kind = kindSel.value; render(); });
      const btn = (label, title, fn, off) => h('button', { type: 'button', class: 'small narrow', title, disabled: !!off, onclick: fn }, label);
      const head = row(h('span', { class: 'narrow muted journey-n' }, `${k + 1}.`), here, h('div', { class: 'narrow' }, kindSel),
        s.at.kind === 'point' ? btn('✥', 'Move this point: drag it or click the map, then press Done', () => onTheMap(() => MapView.movePoint({ lat: s.at.lat, lng: s.at.lng }, toFact(i, (x, ll) => {
          const at = (x.stops || []).find(y => y.id === s.id); if (!at) return false;
          at.at = point(ll); UI.toast('Point moved in the editor. Press Save to keep it.');
        }), 'Drag the point to its new place (or click the map), then press Done'), 'moving a pin')) : null,
        s.at.kind === 'point' ? btn('🎯', 'Move the map to this point', () => { peekMap(); MapView.showPosition({ lat: s.at.lat, lng: s.at.lng }, 'pin'); }) : null,
        btn('↑', 'Earlier on the way', () => shift(k, -1), k === 0), btn('↓', 'Later on the way', () => shift(k, 1), k === stops.length - 1),
        btn('✕', 'Remove this place from the journey', () => { const list = stops.slice(); list.splice(k, 1); setStops(list); }));
      const dates = s.kind !== 'stop' ? null : h('div', { class: 'ed-row date-row' },
        dateField('Arrived', `facts.${i}.stops.${k}.date`, 'fact:' + s.id, s.date, 'YYYY-MM-DD, 1776, 44 BC', { obj: s, end: false, min: s.dateMin, max: s.dateMax, minBind: `facts.${i}.stops.${k}.dateMin`, maxBind: `facts.${i}.stops.${k}.dateMax` }),
        dateField('Left', `facts.${i}.stops.${k}.dateEnd`, 'fact:' + s.id + ':end', s.dateEnd, 'optional', { obj: s, end: true, min: s.dateEndMin, max: s.dateEndMax, minBind: `facts.${i}.stops.${k}.dateEndMin`, maxBind: `facts.${i}.stops.${k}.dateEndMax` }));
      return h('div', { class: 'journey-stop' }, head, dates);
    });
    const adder = UI.markerSelect({ exclude: [id], placeholder: stops.length ? '+ another place: a marker…' : '+ a place on the way: a marker…', onChange: v => { if (v) setStops(stops.concat([blankStop({ kind: 'marker', markerId: v })])); } });
    const addPoint = h('button', { type: 'button', class: 'small', title: 'A place that has no marker: click it on the map', onclick: () => onTheMap(() => MapView.pickPoint(toFact(i, (x, ll) => { x.stops = (x.stops || []).concat([blankStop(point(ll))]); }), 'Click on the map where the journey stops or passes')) }, '📍 or a point on the map');
    return h('div', { class: 'fact-where fact-journey' },
      box('Starts at', 'startAt', 'where they set out from…'),
      h('div', { class: 'journey-places' },
        h('div', { class: 'journey-title' }, 'Places along the way', stops.length ? ', in the order they were reached' : ' (optional)'),
        ...rows, row(adder, h('div', { class: 'narrow' }, addPoint))),
      box('Ends at', 'endAt', 'where they arrive…'),
      renderPartOf(i),
      h('div', { class: 'muted', style: { fontSize: 'calc(11px * var(--fs))' } }, w.date || w.dateEnd || stops.length
        ? 'Whoever travels is at the start place before the journey, at each stop between its Arrived and Left dates, on the route between them, and stays at the end place afterwards, with no fact or tie of their own. A place passed has no dates and is recorded in the wording only. A dated place of their own during the journey means they left the party.'
        : 'Give the journey a date or limits first: until then nobody is placed at its start or its end.'));
  }
  // "Part of": this journey is a stretch of a longer one entered as another fact (f.partOf = { markerId, factId }).
  // It is chosen here, on the short one, so the order of entry does not matter. Facts.partLinks says which dates
  // the two then share; relations.js keeps them as limits and reports dates that disagree as a conflict.
  function renderPartOf(i) {
    const f = draft.facts[i], t = Store.factType(f.typeId);
    const factOf = p => { const m2 = p && Store.marker(p.markerId); return m2 ? (m2.facts || []).find(x => x.id === p.factId) || null : null; };
    const leadsHere = p => { for (let x = p, n = 0; x && n < 50; n++) { if (x.factId === f.id) return true; const f2 = factOf(x); x = f2 && f2.partOf; } return false; }; // a part of this one cannot be its longer journey
    const opts = [], parts = [];
    for (const m2 of Store.markers()) for (const f2 of m2.facts || []) {
      const t2 = Store.factType(f2.typeId); if (!t2 || !t2.journey || f2.id === f.id) continue;
      const name = `${m2.name} · ${f2.label || t2.name}`, trip = UI.journeyText({ startAt: f2.startAt, endAt: f2.endAt });
      if (f2.partOf && f2.partOf.factId === f.id) parts.push(name + (trip ? ` (${trip})` : ''));
      if (!(f2.partOf && leadsHere(f2.partOf))) opts.push([m2.id + '|' + f2.id, name + (trip ? ` (${trip})` : '')]);
    }
    const cur = f.partOf && factOf(f.partOf) ? f.partOf.markerId + '|' + f.partOf.factId : '';
    const sel = UI.select([['', opts.length ? '— not part of a longer journey —' : '— there is no other journey to choose —'], ...opts], cur, { title: 'When this journey is a stretch of a longer journey that is entered as its own fact (from another source), choose the longer journey here. Their dates then limit each other, and travellers named on both are placed once, by the longer journey.' });
    sel.addEventListener('change', () => { const [markerId, factId] = sel.value.split('|'); if (factId) draft.facts[i].partOf = { markerId, factId }; else delete draft.facts[i].partOf; render(); });
    const lines = [];
    const lf = cur ? factOf(f.partOf) : null;
    if (lf) {
      const nm = s => Store.stopName(s);
      for (const x of Facts.partLinks(f, t, lf, Store.factType(lf.typeId))) {
        if (x.what === 'from') lines.push(!x.same ? 'It sets out no earlier than the longer journey sets out.' : x.at === 'start' ? 'It sets out when the longer journey sets out (the same start place).' : `It sets out when the longer journey leaves ${nm(x.lStop)}.`);
        else if (x.what === 'stop') lines.push(`Its stop at ${nm(x.sStop)} is the longer journey's stop there.`);
        else if (x.what === 'until') lines.push(!x.same ? 'It arrives no later than the longer journey arrives.' : x.at === 'end' ? 'It arrives when the longer journey arrives (the same end place).' : `It arrives when the longer journey arrives at ${nm(x.lStop)}.`);
      }
      lines.push('Where the two give different dates, that is listed under ⚠ Conflicts; the app does not choose between them. Travellers named on both are placed once, by the longer journey.');
    }
    return h('div', { class: 'journey-partof' },
      h('div', { class: 'field' }, 'Part of a longer journey', sel),
      lines.length ? h('div', { class: 'rel-caption' }, ...lines.map(x => h('div', {}, x))) : null,
      parts.length ? h('div', { class: 'muted', style: { fontSize: 'calc(11px * var(--fs))', marginBottom: '6px' } }, 'Entered as part of this journey: ' + parts.join('; ') + '.') : null);
  }
  function renderRole(i, role) {
    const f = draft.facts[i];
    const mine = f.participants.map((p, idx) => ({ p, idx })).filter(x => x.p.roleId === role.id);
    // On a journey with stops, each traveller can make only part of it: "joins at" (the start or a stop) and
    // "leaves at" (a stop or the end). Stored on the participant as the stop's id; absent = the start / the end.
    const t = Store.factType(f.typeId), all = f.stops || [], stops = t && t.journey && role.goes ? Store.stopsOf(f) : [];
    const partRow = (p, idx) => {
      if (!stops.length) return null;
      const opts = stops.map(s => [s.id, `${all.indexOf(s) + 1}. ${Store.stopName(s)}`]);
      const cur = key => (stops.some(s => s.id === p[key]) ? p[key] : '');
      const sel = (key, first, title) => { const e = UI.select(key === 'joinAt' ? [['', first], ...opts] : [...opts, ['', first]], cur(key), { title }); e.addEventListener('change', () => { const q = draft.facts[i].participants[idx]; if (e.value) q[key] = e.value; else delete q[key]; render(); }); return e; };
      const wrong = cur('joinAt') && cur('leaveAt') && stops.findIndex(s => s.id === p.joinAt) > stops.findIndex(s => s.id === p.leaveAt);
      return h('div', { class: 'journey-part' },
        row(h('label', { class: 'field' }, 'joins at', sel('joinAt', 'the start', 'Where this traveller joins the party. Before the party arrives there, the journey does not place them.')),
          h('label', { class: 'field' }, 'leaves at', sel('leaveAt', 'the end', 'Where this traveller leaves the party. They stay there until their own next location.'))),
        wrong ? h('div', { class: 'rel-caption conflict' }, '⚠ They join after they leave, so the journey places them nowhere.') : null);
    };
    const items = mine.flatMap(({ p, idx }) => [row(
      UI.markerSelect({ value: p.markerId, exclude: [id], placeholder: `${role.name}…`, onChange: v => { if (v) draft.facts[i].participants[idx].markerId = v; } }),
      h('button', { type: 'button', class: 'small narrow', title: 'Remove', onclick: () => { draft.facts[i].participants.splice(idx, 1); render(); } }, '✕')), partRow(p, idx)]);
    const adder = UI.markerSelect({ exclude: [id, ...mine.map(x => x.p.markerId)], placeholder: mine.length ? `+ another ${role.name.toLowerCase()}…` : `${role.name}…`, onChange: v => { if (v) { draft.facts[i].participants.push({ roleId: role.id, markerId: v }); render(); } } });
    const tie = Store.linkType(role.tieTypeId);
    return h('div', { class: 'fact-role' }, h('div', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } }, role.name, tie ? h('span', { class: 'muted' }, ` · tie: ${tie.name}`) : h('span', { class: 'muted' }, ' · no tie type set'),
      role.goes ? h('span', { class: 'muted', title: 'Set in Library → Fact types. Everyone named here is placed where this fact is, over its dates.' }, ' · they go there too') : null), ...items, row(adder));
  }
  // 20.2: the members a fact does not apply to (f.except). Shown for a fact on a group (a marker others are a member
  // of) whose type is ticked "applies to its members", and for any fact that gives a group a place, because members
  // follow the group's places. A group here is the marker being edited, and for a place also everyone in a role
  // ticked "they go there too". Members are read from the saved ties; the fact's date from the draft.
  function renderExcept(i, t) {
    const f = draft.facts[i];
    const places = !!(f.where || t.placeFrom || t.journey);
    const groups = [];
    if (id && (t.toMembers || places)) groups.push(id);
    if (places) for (const p of f.participants) { const r = t.roles.find(x => x.id === p.roleId); if (r && r.goes && p.markerId && !groups.includes(p.markerId)) groups.push(p.markerId); }
    const cur = f.except || [];
    const all = new Map(), now = new Map(); // every member there ever is; those this fact reaches as it stands
    for (const g of groups) { for (const k of Store.reachedBy(g, {}).keys()) all.set(k, g); for (const k of Store.reachedBy(g, f).keys()) now.set(k, g); }
    groups.forEach(g => { all.delete(g); now.delete(g); });
    if (!all.size && !cur.length) return null;
    const nm = k => { const o = Store.marker(k); return o ? Store.displayName(o) : '?'; };
    const set = list => { if (list.length) draft.facts[i].except = list; else delete draft.facts[i].except; render(); };
    const opts = [...all.keys()].filter(k => !cur.includes(k)).map(k => [k, nm(k)]).sort((a, b) => a[1].localeCompare(b[1]));
    const adder = opts.length ? UI.select([['', cur.length ? '+ another member to leave out…' : 'leave out a member…'], ...opts], '') : null;
    if (adder) adder.addEventListener('change', () => { if (adder.value) set([...cur, adder.value]); });
    const names = [...now.keys()].map(nm).sort((a, b) => a.localeCompare(b));
    const said = names.length ? names.slice(0, 12).join(', ') + (names.length > 12 ? ` and ${names.length - 12} more` : '') : 'no one';
    const what = t.toMembers ? (places ? 'Applies to, and takes along' : 'Applies to') : 'Go there too, as members';
    return h('div', { class: 'fact-role fact-except' },
      h('div', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' }, title: 'Members of the group that this fact leaves out. Someone left out of a place stays where the group was, and is away from the group until a later "Member of" fact with a From date.' },
        'Except', h('span', { class: 'muted' }, t.toMembers ? ' · members this fact does not apply to' : ' · members who do not go: they stay where the group was')),
      ...cur.map(k => row(h('div', { style: { alignSelf: 'center' } }, nm(k)), h('button', { type: 'button', class: 'small narrow', title: 'Take out of the exceptions', onclick: () => set(cur.filter(x => x !== k)) }, '✕'))),
      adder ? row(adder) : null,
      h('div', { class: 'muted fact-except-who', style: { fontSize: 'calc(11px * var(--fs))' } }, `${what}${Facts.when(f).date ? '' : ' (no date: every member, whenever they were one)'}: ${said}.`));
  }
  function renderAddFact() {
    const sel = typeSelect(null, v => { addFact(v); });
    sel.value = '';
    sel.insertBefore(h('option', { value: '', selected: true }, '— choose what happened —'), sel.firstChild);
    return h('div', { class: 'row', style: { marginTop: '8px' } }, h('span', { class: 'muted', style: { flex: 'none' } }, '+ Add fact:'), sel);
  }
  function addFact(typeId) {
    const t = Store.factType(typeId); if (!t) return;
    const f = { id: Store.uid(), typeId, label: '', date: '', dateEnd: '', where: null, placeLabel: '', participants: [], details: {}, note: '', sourceId: null, page: '' };
    const tt = MapView.time();
    if (t.hasDate !== false && tt != null && t.id !== 'ft_born' && t.id !== 'ft_died') f.date = '';
    if (typeId === 'ft_named') f.details = { Name: '', Kind: 'nickname' };
    draft.facts.push(f);
    draft.facts.slice(-1).forEach(f => openFacts.add(f.id)); render();
    const cards = drawer.querySelectorAll('.fact-card');
    const last = cards[sortedFactIndexes().indexOf(draft.facts.length - 1)];
    if (last) { last.scrollIntoView({ block: 'center' }); const first = last.querySelector('input[type=text]:not([readonly])'); if (first) first.focus(); }
  }

  // ---------- portrait & images ----------
  function renderPortrait() {
    const p = draft.photoId && Store.photo(draft.photoId);
    const pickBtn = h('button', { type: 'button', class: 'small', onclick: async () => { const here = id, ids = await Photos.pick(); if (ids.length && draft && id === here) { draft.photoId = ids[0]; render(); } } }, p ? 'Change…' : '🖼️ Choose or upload…');
    return h('div', { class: 'ed-photo' },
      p ? h('div', { style: { cursor: 'zoom-in' }, onclick: () => Photos.view(p.id) }, Photos.thumbEl(p, 64)) : h('div', { class: 'photo-thumb missing', style: { width: '64px', height: '64px' } }, '👤'),
      h('div', {}, h('div', { class: 'row', style: { gap: '6px' } }, pickBtn,
        p ? h('button', { type: 'button', class: 'small', onclick: () => Photos.edit(p.id) }, 'Details') : null,
        p ? h('button', { type: 'button', class: 'small', onclick: () => { draft.photoId = null; render(); } }, 'Remove') : null),
        h('div', { class: 'muted', style: { fontSize: 'calc(11px * var(--fs))', marginTop: '4px' } }, p ? p.title : 'Shown on the map pin, in the graphs and in the bubble.')));
  }
  function renderGallery() {
    const items = draft.photoIds.map(pid => Store.photo(pid)).filter(Boolean).map(p => h('div', { class: 'g-item' },
      h('div', { style: { cursor: 'zoom-in' }, onclick: () => Photos.view(p.id), title: p.title }, Photos.thumbEl(p, 64)),
      h('button', { type: 'button', class: 'small', title: 'Remove from this marker', onclick: () => { draft.photoIds = draft.photoIds.filter(x => x !== p.id); render(); } }, '✕')));
    return h('div', {}, h('div', { class: 'ed-gallery' }, items),
      h('button', { type: 'button', class: 'small', style: { marginTop: '6px' }, onclick: async () => { const here = id, ids = await Photos.pick({ multi: true, exclude: draft.photoIds }); if (ids.length && draft && id === here) { draft.photoIds.push(...ids); render(); } } }, '+ Add images'));
  }

  // ---------- fields (a tree: "Born/Place" is the sub-field Place under Born) ----------
  function renderFields() {
    const keys = Object.keys(draft.fields);
    if (!keys.length) return h('p', { class: 'muted', style: { margin: '2px 0' } }, 'No fields. Fields come from the category, or add your own.');
    const tree = UI.fieldTree(draft.fields);
    const out = [];
    const walk = (node, depth) => {
      const k = node.key;
      const fs = draft.fieldSources[k] || { sourceId: null, page: '' };
      const graded = !!(draft.fieldGrades[k] && draft.fieldGrades[k].confidence);
      const srcRow = h('div', { class: 'kv-src' + (fs.sourceId || graded ? ' on' : ''), style: { marginLeft: `calc(34% + ${depth * 14}px)`, flexWrap: 'wrap' } },
        UI.sourceSelect({ value: fs.sourceId, noneLabel: '— source for this field —', onChange: v => {
          if (v) draft.fieldSources[k] = { sourceId: v, page: (draft.fieldSources[k] || {}).page || '' };
          else delete draft.fieldSources[k];
          render();
        } }),
        fs.sourceId ? h('input', { type: 'text', value: fs.page, placeholder: 'page / location', style: { flex: '0 0 30%' }, oninput: e => { draft.fieldSources[k].page = e.target.value; } }) : null,
        h('div', { class: 'narrow' }, UI.confidenceSelect((draft.fieldGrades[k] || {}).confidence, v => { if (v) draft.fieldGrades[k] = { confidence: v, reason: (draft.fieldGrades[k] || {}).reason || '' }; else delete draft.fieldGrades[k]; render(); })),
        (draft.fieldGrades[k] || {}).confidence ? h('input', { type: 'text', value: draft.fieldGrades[k].reason || '', placeholder: 'why this grade', style: { flex: '1 1 160px' }, oninput: e => { draft.fieldGrades[k].reason = e.target.value; } }) : null);
      out.push(h('div', { class: 'kv-block', style: { marginLeft: depth * 14 + 'px' } },
        h('div', { class: 'kv-row' },
          h('input', { type: 'text', class: 'k', value: (depth ? '↳ ' : '') + node.name, disabled: true, title: k }),
          h('input', { type: 'text', class: 'v', 'data-field': k, value: draft.fields[k] ?? '', placeholder: node.children.length ? '(optional summary)' : '' }),
          h('button', { type: 'button', class: 'small' + (fs.sourceId || graded ? ' src-on' : ''), title: fs.sourceId ? 'Source attached: ' + Store.sourceLabel(fs.sourceId) : 'Attach a source or a confidence grade to this field', onclick: () => { srcRow.classList.toggle('open'); } }, '📖'),
          h('button', { type: 'button', class: 'small', title: `Add a sub-field under "${node.name}"`, onclick: () => {
            const name = prompt(`Name of the sub-field under "${node.name}":`);
            if (!name || !name.trim()) return;
            const sub = k + '/' + name.trim().replace(/\//g, '-');
            if (!(sub in draft.fields)) draft.fields[sub] = '';
            render();
          } }, '＋'),
          h('button', { type: 'button', class: 'small', title: node.children.length ? 'Remove this field and its sub-fields' : 'Remove field', onclick: () => {
            if (node.children.length && !confirm(`Remove "${node.name}" and its ${node.children.length} sub-field(s)?`)) return;
            for (const kk of Object.keys(draft.fields)) if (kk === k || kk.startsWith(k + '/')) { delete draft.fields[kk]; delete draft.fieldSources[kk]; delete draft.fieldGrades[kk]; }
            render();
          } }, '✕')),
        srcRow));
      node.children.forEach(c => walk(c, depth + 1));
    };
    tree.forEach(n => walk(n, 0));
    return out;
  }

  // ---------- citations ----------
  function renderCitations() {
    if (!draft.citations.length) return h('p', { class: 'muted', style: { margin: '2px 0' } }, 'No citations yet.');
    return draft.citations.map((c, i) => h('div', { class: 'card' },
      row(UI.sourceSelect({ value: c.sourceId, onChange: v => { draft.citations[i].sourceId = v; render(); } }),
          h('input', { type: 'text', 'data-bind': `citations.${i}.page`, value: c.page, placeholder: 'page / chapter / location', style: { flex: '0 0 36%' } }),
          h('button', { type: 'button', class: 'small narrow', title: 'Remove citation', onclick: () => { draft.citations.splice(i, 1); render(); } }, '✕')),
      row(h('input', { type: 'text', 'data-bind': `citations.${i}.note`, value: c.note, placeholder: 'what this source says / how reliable it is' }))));
  }

  // ---------- where and when ----------
  // The same list as in the marker's information (UI.whereItems), so it can be read on any tab: every place a
  // point marker is, in order, with from, until and how long. It is worked out from what is saved (this
  // marker's facts and the journeys it travels on), so an edit shows here after Save.
  function renderWhere23(m) {
    if (m.kind !== 'pin') return [];
    const saved = isNew ? null : Store.marker(id);
    const items = saved ? UI.whereItems(saved, MapView.time(), { plain: true }) : [];
    return [section('Where and when', { key: 'where', count: items.length, hint: 'Every place this marker is, in order: from, until and how long, whether it comes from a fact of its own or from a journey it travels on. Worked out from what is saved; press Save to see a change here.' },
      items.length ? h('ul', { class: 'fact-list where-ed', html: items.join('') })
        : h('p', { class: 'muted' }, isNew ? 'Save the marker first.' : 'No places with dates yet. Give this marker a Located at fact, or name it as a traveller on a journey.'))];
  }

  // ---------- time gaps ----------
  function renderRelations() {
    if (isNew) return h('p', { class: 'hint' }, 'Save the marker first, then you can tie its dates to other dates ("130 years after Adam was born", "not before Sarai was born").');
    const rels = Store.relationsFor(id);
    const out = [];
    if (!rels.length) out.push(h('p', { class: 'muted' }, 'No time gaps yet.'));
    for (const r of rels) {
      const over = r.status === 'overruled';
      out.push(h('div', { class: 'tie-item' + (over ? ' overruled' : '') },
        h('span', { class: 'rel-badge chain' }, '⛓'),
        h('div', { class: 'grow' }, h('div', {}, Relations.describeRelation(r)),
          h('div', { class: 'sub' }, [over ? 'overruled' : Relations.isLeftOut(r.id) ? 'left out: in a circle' : null, r.note, r.sourceId && Store.source(r.sourceId) ? `📖 ${Store.source(r.sourceId).title}${r.page ? ', ' + r.page : ''}` : null].filter(Boolean).join(' · '))),
        h('button', { type: 'button', class: 'small', title: 'Edit this time gap: its length, after or before, the dates it joins, its source and note', onclick: () => Relations.pick(r.to, { edit: r.id, onDone: () => syncDraftFromStore(true) }) }, '✏️ Edit'),
        h('button', { type: 'button', class: 'small', title: over ? 'Use this time gap again' : 'Keep the record but leave it out of the maths', onclick: () => Store.updateRelation(r.id, { status: over ? 'active' : 'overruled' }) }, over ? 'Restore' : 'Overrule'),
        h('button', { type: 'button', class: 'small', title: 'Delete time gap', onclick: () => { if (confirm('Delete this time gap?')) Store.deleteRelation(r.id); } }, '✕')));
    }
    const slots = Store.slotsOfMarker(id);
    if (slots.length) {
      const sel = UI.select(slots.map(s => [Store.refKey(s.ref), s.label]), Store.refKey(slots[0].ref));
      out.push(h('div', { class: 'row', style: { marginTop: '8px' } }, h('span', { class: 'muted', style: { flex: 'none' } }, 'Relate'), sel,
        h('button', { type: 'button', class: 'small', style: { flex: 'none' }, onclick: () => { if (!sel.value) return; Relations.pick(Store.parseRefKey(sel.value), { onDone: () => syncDraftFromStore(true) }); } }, '⛓ to another date…')));
    } else out.push(h('p', { class: 'muted' }, 'Add a dated fact and save, then a time gap can be attached to it.'));
    return out;
  }

  return { init, open, openNew, mayStart, mayOpen, mayTakeMap, fit, cancel, isOpen, unsaved, isParked: () => !!draft && parked, changeBorderHere, park, unpark, resume };
})();
