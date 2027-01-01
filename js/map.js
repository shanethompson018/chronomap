/* Map tab: Leaflet map, time slider, marker layers, popups, pick/draw modes, sidebar list. */
window.MapView = (() => {
  const $ = id => document.getElementById(id);
  let map, baseLayers = {}, currentBase = null, tieLayer;
  const layers = new Map();          // 'markerId|moveId' -> { key, markerId, kind, layer, sig, weight }
  const primary = new Map();         // markerId -> the copy with the highest weight (used for ties and locate)
  let t = 0, range = { min: 0, max: 1 }, own = range, ignoreTime = false, playTimer = null; // own: the time of his markers; range: the slider's, which can reach further
  let hiddenCats = new Set(), search = '', sourceFilter = '';
  let pick = null;                   // { no, type:'point'|'shape'|'edit'|'move', kind, cb, points, layer, verts, ... }; fresh: 'point'|'area'|'route' when a new marker opens with it (31.16)
  let pickNo = 0;                    // each step on the map has a number, so that the editor knows whether the one it started still goes on (31.6)
  let showLabels = true, showTies = true;

  // ---------- init ----------
  function init() {
    const eink = App.isEink();
    // e-paper screens ghost badly on animation, so e-ink mode draws every move in one step
    map = L.map('map', { worldCopyJump: true, zoomControl: true, zoomAnimation: !eink, fadeAnimation: !eink, markerZoomAnimation: !eink, inertia: !eink }).setView([38, -40], 3);
    const esri = (path, maxZoom = 16) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${path}/MapServer/tile/{z}/{y}/{x}`, { attribution: 'Tiles &copy; Esri', maxZoom });
    // Note: tile.openstreetmap.org is deliberately not offered. Its usage policy blocks requests from pages opened
    // as local files (no Referer header), which is how the Start Menu shortcut opens the app.
    baseLayers = {
      streets: esri('World_Street_Map', 19),
      light: esri('Canvas/World_Light_Gray_Base'),
      dark: esri('Canvas/World_Dark_Gray_Base'),
      natgeo: esri('NatGeo_World_Map', 16),
      terrain: esri('World_Physical_Map', 8),
      satellite: esri('World_Imagery', 18),
      topo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap, SRTM | &copy; OpenTopoMap', maxZoom: 17 }),
      none: null,
    };
    tieLayer = L.layerGroup().addTo(map);
    map.on('click', onMapClick);
    map.on('zoomend', () => { if (fanAreas || loosePins > 1) refresh(); }); // pins inside an area tighten, merge or spread with the zoom; pins on one spot stack or part
    // a bubble opened after the Size setting changed takes the new size, within the map
    map.on('popupopen', e => {
      const fs = App.size(), room = Math.max(220, map.getSize().x - 40), o = e.popup.options;
      const want = { maxWidth: Math.min(room, Math.round(360 * fs)), minWidth: Math.min(room, Math.round(260 * fs)), maxHeight: Math.max(200, Math.min(map.getSize().y - 80, Math.round(340 * fs))) };
      if (o.className === 'cm-popup' && (o.maxWidth !== want.maxWidth || o.minWidth !== want.minWidth || o.maxHeight !== want.maxHeight)) { Object.assign(o, want); e.popup.update(); }
    });
    document.addEventListener('chrono-size', () => { map.closePopup(); map.invalidateSize(); });
    window.addEventListener('resize', () => map.invalidateSize());
    map.on('dblclick', () => { if (pick && pick.type === 'shape') finishShape(); });

    const s = Store.settings();
    showLabels = s.showLabels !== false; showTies = !!s.showTies;
    $('t-labels').checked = showLabels; $('t-ties').checked = showTies;
    $('t-basemap').value = baseLayers.hasOwnProperty(s.basemap) ? s.basemap : 'streets';
    setBasemap($('t-basemap').value);

    // time controls
    $('t-slider').addEventListener('input', e => setTime(+e.target.value, false));
    $('t-start').onclick = () => setTime(range.min);
    $('t-end').onclick = () => setTime(range.max);
    $('t-back').onclick = () => step(-1);
    $('t-fwd').onclick = () => step(1);
    $('t-play').onclick = togglePlay;
    $('t-date').addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      const d = Dates.toDays(e.target.value);
      if (d == null) { UI.toast('Could not read that date. Try 1776-07-04, 1776, or 500 BC', 'error'); return; }
      if (d < range.min || d > range.max) { range.min = Math.min(range.min, d - 365); range.max = Math.max(range.max, d + 365); applyRange(); }
      setTime(d); e.target.blur();
    });
    $('t-ignore').addEventListener('change', e => { ignoreTime = e.target.checked; $('t-slider').disabled = ignoreTime; refresh(); updateTimeLabel(); });
    $('t-ties').addEventListener('change', e => { showTies = e.target.checked; Store.setSetting('showTies', showTies); refresh(); });
    $('t-labels').addEventListener('change', e => { showLabels = e.target.checked; Store.setSetting('showLabels', showLabels); refresh(); });
    $('t-basemap').addEventListener('change', e => { setBasemap(e.target.value); Store.setSetting('basemap', e.target.value); });

    // sidebar
    $('m-search').addEventListener('input', e => { search = e.target.value.trim().toLowerCase(); refresh(); });
    $('m-source').addEventListener('change', e => { sourceFilter = e.target.value; refresh(); });
    $('m-cats-all').onclick = () => { hiddenCats = new Set(); renderCats(); refresh(); };
    $('m-cats-none').onclick = () => { hiddenCats = new Set([...Store.categories().map(c => c.id), '__none']); renderCats(); refresh(); };
    $('m-add-pin').onclick = () => addPin();
    $('m-add-area').onclick = () => addShape('area');
    $('m-add-path').onclick = () => addShape('path');
    $('m-overlay').onclick = () => Overlay.open();
    // Escape: one press does one thing, and what is in front goes first: a dialog closes and the drawing stays; behind the full-screen
    // editor nothing happens to it. (A panel at the side covers nothing: it stays, and the next press closes it.)
    const covered = () => document.body.classList.contains('editing') || !!document.querySelector('.modal-overlay:not(.side-modal)');
    document.addEventListener('keydown', e => { if (e.key !== 'Escape' || !pick || covered()) return; e.stopImmediatePropagation(); if (!e.repeat) stopHere(); });

    Store.subscribe(onStore);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && playTimer) togglePlay(); }); // no playing in the background
    resetRange(true);
    renderCats();
    refresh();
    fitAll();
  }

  // Zoom to everything currently on the map (or to every marker that has a location, if nothing is shown now).
  function fitAll() {
    let b = L.latLngBounds([]);
    for (const rec of layers.values()) b = rec.kind === 'pin' ? b.extend(rec.layer.getLatLng()) : b.extend(rec.layer.getBounds());
    if (!b.isValid()) {
      for (const m of Store.markers()) for (const mv of m.moves) {
        if (mv.coords && mv.coords.length) mv.coords.forEach(c => b.extend([+c[0], +c[1]]));
        else if (mv.lat != null && mv.lng != null) b.extend([+mv.lat, +mv.lng]);
      }
    }
    if (b.isValid()) map.fitBounds(b.pad(0.2), { maxZoom: 8 });
  }

  // Move the view: animated normally, instant in e-ink mode.
  function goTo(latlng, zoom) {
    // flyTo cannot animate to the very spot the map is already centred on (Leaflet divides by the distance), so
    // that case, e-ink, and anything flyTo refuses fall back to a plain setView
    const same = map.getCenter().distanceTo(L.latLng(latlng)) < 1;
    if (App.isEink() || same) { map.setView(latlng, zoom, { animate: false }); return; }
    try { map.flyTo(latlng, zoom, { duration: 0.6 }); } catch (e) { map.setView(latlng, zoom, { animate: false }); }
  }
  function goToBounds(bounds) {
    if (App.isEink()) map.fitBounds(bounds, { padding: [40, 40], animate: false }); else map.flyToBounds(bounds, { padding: [40, 40], duration: 0.6 });
  }

  function setBasemap(key) {
    if (currentBase) { map.removeLayer(currentBase); currentBase = null; }
    const l = baseLayers[key];
    if (l) { l.addTo(map); l.bringToBack(); currentBase = l; }
  }

  function onStore(evt) {
    if (evt.type === 'photos' || evt.type === 'photo') { refresh(); return; } // pins pick up new profile pictures
    resetRange(false, evt.type === 'all' && !evt.sync);
    renderCats();
    refresh();
    if (evt.type === 'marker' && evt.id) {
      for (const rec of layers.values()) if (rec.markerId === evt.id && rec.layer.isPopupOpen && rec.layer.isPopupOpen()) rec.layer.getPopup().setContent(popupContent(evt.id));
    }
  }

  function show() { setTimeout(() => map.invalidateSize(), 0); }
  // Where the map is looking and when, so the app can pick up there after a restart.
  function getState() { if (!map) return null; const c = map.getCenter(); return { lat: +c.lat.toFixed(5), lng: +c.lng.toFixed(5), zoom: map.getZoom(), t, all: ignoreTime }; }
  function setState(s) {
    if (!map || !s) return;
    const num = v => typeof v === 'number' && isFinite(v);
    if (num(s.lat) && num(s.lng) && num(s.zoom)) map.setView([s.lat, s.lng], s.zoom, { animate: false });
    if (s.all) { ignoreTime = true; $('t-ignore').checked = true; $('t-slider').disabled = true; updateTimeLabel(); refresh(); }
    else if (num(s.t) && s.t >= range.min && s.t <= range.max) setTime(s.t);
  }

  // ---------- time ----------
  function resetRange(jumpToStart, others) { // others: other data stand here now (an import, the sample data, "Clear everything")
    // He can type a date outside the time of his markers. There the slider stays until he moves it, whatever is saved or comes in from
    // the other device, and while he places or draws a new marker it stays in any case: that gets its date (31.16).
    const stays = !jumpToStart && ((pick && pick.fresh) || (!others && (t < own.min || t > own.max)));
    own = Store.timeRange();
    range = stays ? { min: Math.min(own.min, t), max: Math.max(own.max, t) } : Object.assign({}, own);
    applyRange();
    if (jumpToStart || t < range.min || t > range.max) {
      // start where the first marker appears, rather than at the padded edge of the range
      const firsts = Store.markers().map(Store.firstDay).filter(d => d != null);
      const first = firsts.length ? Math.min(...firsts) : Dates.today();
      t = Math.min(Math.max(first, range.min), range.max);
    }
    $('t-slider').value = t;
    updateTimeLabel();
  }
  function applyRange() {
    $('t-slider').min = range.min; $('t-slider').max = range.max;
    $('t-min').textContent = Dates.format(range.min, 'year');
    $('t-max').textContent = Dates.format(range.max, 'year');
  }
  function setTime(days, syncSlider = true) {
    t = Math.round(Math.min(Math.max(days, range.min), range.max));
    if (syncSlider) $('t-slider').value = t;
    updateTimeLabel();
    refresh();
  }
  function updateTimeLabel() {
    $('t-display').textContent = ignoreTime ? 'All times' : Dates.format(t);
    if (document.activeElement !== $('t-date')) $('t-date').value = Dates.iso(t);
  }
  function stepDays(dir) {
    const v = $('t-step').value;
    if (v === 'month') return Dates.addMonths(t, dir);
    if (v === 'year') return Dates.addMonths(t, 12 * dir);
    if (v === 'decade') return Dates.addMonths(t, 120 * dir);
    return t + dir * (+v);
  }
  function step(dir) { setTime(stepDays(dir)); }
  function togglePlay() {
    if (playTimer) { clearInterval(playTimer); playTimer = null; $('t-play').classList.remove('on'); $('t-play').textContent = '▶'; return; }
    if (t >= range.max) t = range.min;
    if (ignoreTime) { $('t-ignore').checked = false; ignoreTime = false; $('t-slider').disabled = false; }
    playTimer = setInterval(() => { const n = stepDays(1); if (n >= range.max) { setTime(range.max); togglePlay(); } else setTime(n); }, App.isEink() ? 600 : 120);
    $('t-play').classList.add('on'); $('t-play').textContent = '⏸';
  }
  const time = () => (ignoreTime ? null : t);

  // ---------- filtering ----------
  function passesFilter(m) {
    if (hiddenCats.has(m.categoryId || '__none')) return false;
    if (sourceFilter && !Store.markerSourceIds(m).has(sourceFilter)) return false;
    if (search) {
      const hay = (Store.allNames(m).join(' ') + ' ' + (m.summary || '') + ' ' + (m.tags || []).join(' ') + ' ' + Object.values(m.fields || {}).join(' ')).toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  }
  function renderCats() {
    const srcSel = $('m-source');
    srcSel.innerHTML = '';
    srcSel.append(UI.h('option', { value: '' }, 'Any source'));
    Store.sources().forEach(s => srcSel.append(UI.h('option', { value: s.id, selected: s.id === sourceFilter }, '📖 ' + Store.sourceLabel(s.id))));
    if (sourceFilter && !Store.source(sourceFilter)) sourceFilter = '';
    srcSel.value = sourceFilter;
    const host = $('m-cats'); host.innerHTML = '';
    const items = Store.categories().map(c => ({ id: c.id, name: c.name, color: c.color, icon: c.icon }));
    if (Store.markers().some(m => !m.categoryId)) items.push({ id: '__none', name: 'Uncategorised', color: '#888', icon: '' });
    for (const c of items) {
      const cb = UI.h('input', { type: 'checkbox', checked: !hiddenCats.has(c.id) });
      cb.addEventListener('change', () => { if (cb.checked) hiddenCats.delete(c.id); else hiddenCats.add(c.id); refresh(); });
      host.append(UI.h('label', {}, cb, UI.h('span', { class: 'swatch sm', style: { background: c.color } }, c.icon), c.name));
    }
  }

  // ---------- rendering ----------
  // How surely something is "in" at day t given an arrival range: 0 before the earliest date, 1 from the latest
  // date on, and between them 50% → 75% (at the most-likely date) → 100%; a flat 60% when no most-likely date
  // was given. An exact date is a step. Strings are stored dates; `likely` may be blank.
  function dayRange(min, likely, max) {
    const lo = Dates.toDays(min), hi = Dates.toDays(max, true), lk = likely ? Dates.toDays(likely) : null;
    if (lo == null || hi == null) return null;
    return { lo, hi, lk, exact: min === max || !(hi > lo) };
  }
  function weightIn(t, r) {
    if (!r) return 1;
    if (r.exact) return t >= r.lo ? 1 : 0;
    if (t < r.lo) return 0;
    if (t >= r.hi) return 1;
    if (r.lk == null || r.lk <= r.lo || r.lk >= r.hi) return 0.6;
    return t <= r.lk ? 0.5 + 0.25 * (t - r.lo) / (r.lk - r.lo) : 0.75 + 0.25 * (t - r.lk) / (r.hi - r.lk);
  }
  function weightOut(t, r) {
    if (!r) return 1;
    if (r.exact) return t > r.hi ? 0 : 1;
    if (t < r.lo) return 1;
    if (t >= r.hi) return 0;
    if (r.lk == null || r.lk <= r.lo || r.lk >= r.hi) return 0.6;
    return t <= r.lk ? 1 - 0.25 * (t - r.lo) / (r.lk - r.lo) : 0.75 - 0.25 * (t - r.lk) / (r.hi - r.lk);
  }
  // Presence of the marker itself at t (its Begins / Ends ranges).
  function presence(m, t) {
    if (t == null) return 1;
    let p = 1;
    // 29.2: a Begins known only as "before …" (startOpen) does not hide the marker before that date, and an Ends
    // known only as "after …" (endOpen) does not remove it after: on the open side it is shown at the strength of
    // an approximate date with no most likely value (60%).
    const day = (s, end) => { const d = Dates.toDays(s, end); return d == null ? null : d; };
    if (m.start && m.startOpen) { const hi = day(m.startMax || m.start, true); if (hi != null && t < hi) p *= 0.6; }
    else if (m.start) p *= weightIn(t, dayRange(m.startMin || m.start, m.startMin && m.startMin !== m.startMax ? m.start : '', m.startMax || m.start));
    if (m.end && m.endOpen) { const lo = day(m.endMin || m.end); if (lo != null && t > lo) p *= 0.6; }
    else if (m.end) p *= weightOut(t, dayRange(m.endMin || m.end, m.endMin && m.endMin !== m.endMax ? m.end : '', m.endMax || m.end));
    return p;
  }
  // Every location of a marker that could be current at t, each with a weight (0..1). Undated locations count
  // from the beginning; a location ends at its own "until" range, or hands over to the next dated location.
  function locationsAt(m, t) {
    const moves = Store.sortedMoves(m).filter(Store.hasLocation);
    if (!moves.length) return [];
    if (t == null) return [{ mv: moves[moves.length - 1], w: 1 }];
    const arrival = mv => (mv.date ? dayRange(mv.dateMin || mv.date, mv.dateMin && mv.dateMin !== mv.dateMax ? mv.date : '', mv.dateMax || mv.date) : null);
    const out = [];
    for (let i = 0; i < moves.length; i++) {
      const mv = moves[i];
      let w = weightIn(t, arrival(mv));
      if (w <= 0) continue;
      if (mv.dateEnd) w *= weightOut(t, dayRange(mv.dateEndMin || mv.dateEnd, mv.dateEndMin && mv.dateEndMin !== mv.dateEndMax ? mv.dateEnd : '', mv.dateEndMax || mv.dateEnd));
      else { const next = moves.slice(i + 1).find(x => x.date && (!x.track || !mv.track || x.track === mv.track)); if (next) w *= 1 - weightIn(t, arrival(next)); } // (20.3: a place in conflict is not ended by the place it is in conflict with)
      if (mv.unsure) w *= 0.6; // one of two places at the same time: nothing is chosen, both are drawn
      if (w > 0.02) out.push({ mv, w });
    }
    return out;
  }

  function refresh() {
    if (!map) return;
    const tt = time();
    const keep = new Set(), keepKeys = new Set();
    primary.clear();
    const insideCount = new Map(); // areaId -> pins placed inside it so far (for fanning them out)
    const insideTotal = new Map(); // areaId -> how many pins sit inside it at this time
    const groups = new Map();      // areaId -> the pins that share one counted pin at this zoom
    const wanted = [];
    for (const m of Store.markers()) {
      if (!passesFilter(m)) continue;
      const p = presence(m, tt);
      if (p <= 0.02) continue;
      for (const { mv, w } of locationsAt(m, tt)) {
        const geo = Store.resolveMove(mv, tt);
        if (!geo) continue;
        if (m.kind !== 'pin' && !(geo.coords && geo.coords.length)) continue;
        if (m.kind === 'pin' && geo.lat == null && !(geo.coords && geo.coords.length)) continue;
        wanted.push({ m, mv, geo, opacity: Math.min(1, p * w), weight: p * w });
      }
    }
    for (const it of wanted) if (it.geo.inside) insideTotal.set(it.geo.inside, (insideTotal.get(it.geo.inside) || 0) + 1);
    const layout = new Map([...insideTotal].map(([areaId, n]) => [areaId, insideLayout(areaId, n, tt)]));
    fanAreas = [...insideTotal.values()].filter(n => n > 1).length;
    // pins that land on one spot of the screen would hide each other: they share one numbered pin
    const loose = wanted.filter(it => it.m.kind === 'pin' && !it.geo.inside);
    loosePins = loose.length;
    const stacks = stackPins(loose), inStack = new Set();
    for (const s of stacks) for (const it of s.items) inStack.add(it);
    for (const it of wanted) {
      if (inStack.has(it)) continue;
      const lay = it.geo.inside ? layout.get(it.geo.inside) : null;
      if (lay && lay.collapsed) { // no room to tell them apart at this zoom: they share one counted pin
        if (!groups.has(it.geo.inside)) groups.set(it.geo.inside, []);
        groups.get(it.geo.inside).push(it);
        continue;
      }
      let fan = 0;
      if (it.geo.inside) { fan = insideCount.get(it.geo.inside) || 0; insideCount.set(it.geo.inside, fan + 1); }
      const rec = upsert(it.m, it.mv, it.geo, it.opacity, fan, lay ? lay.step : FAN_STEP, it.m.kind === 'area' ? areaLift(it.m.id, insideTotal, layout) : 0);
      rec.weight = it.weight;
      keep.add(it.m.id); keepKeys.add(rec.key);
      const cur = primary.get(it.m.id);
      if (!cur || it.weight > cur.weight) primary.set(it.m.id, rec);
    }
    for (const [areaId, items] of groups) {
      const g = upsertGroup(areaId, items, layout.get(areaId));
      keepKeys.add(g.key);
      for (const it of items) {
        keep.add(it.m.id);
        // each member still counts as on the map: its ties and "locate" go to the shared pin
        const cur = primary.get(it.m.id);
        if (!cur || it.weight > cur.weight) primary.set(it.m.id, { key: it.m.id + '|' + it.mv.id, markerId: it.m.id, kind: 'pin', layer: g.layer, group: g, weight: it.weight });
      }
    }
    for (const s of stacks) {
      const g = upsertStack(s);
      keepKeys.add(g.key);
      for (const it of s.items) {
        keep.add(it.m.id);
        // each member still counts as on the map: its ties and "locate" go to the shared pin
        const cur = primary.get(it.m.id);
        if (!cur || it.weight > cur.weight) primary.set(it.m.id, { key: it.m.id + '|' + it.mv.id, markerId: it.m.id, kind: 'pin', layer: g.layer, group: g, weight: it.weight });
      }
    }
    for (const [k, rec] of layers) if (!keepKeys.has(k)) { map.removeLayer(rec.layer); layers.delete(k); }
    drawTies(keep, tt);
    renderList(keep, tt);
  }

  // ---------- pins inside an area ----------
  // Pins that sit "somewhere inside" an area are fanned out in rings around its centre. The rings are FAN_STEP
  // pixels apart while the area is large enough on screen to hold them; as you zoom out the rings tighten with
  // the area, and once they would be closer than FAN_MIN the pins merge into one pin showing how many there are.
  // "Hold them" is measured against the outline as drawn: the outermost pin, with its dashed ring (PIN_R), must
  // stay inside it. Pins never spill over the edge of their area; they merge instead.
  const FAN_STEP = 36, FAN_MIN = 18, PIN_R = 17;
  // How far point p is from the nearest edge of the polygon pts (pixels); 0 when p is outside it.
  function clearance(p, pts) {
    let inside = false, best = Infinity;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i], b = pts[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
      const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
      const k = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(p.x - (a.x + k * dx), p.y - (a.y + k * dy)));
    }
    return inside ? best : 0;
  }
  let loosePins = 0; // pins outside any area at the last refresh (a zoom may stack or part them)
  let fanAreas = 0; // areas holding more than one pin at the last refresh (a zoom then needs a new layout)
  const fanRing = n => (n === 0 ? 0 : (Math.ceil((Math.sqrt(1 + (8 * n) / 6) - 1) / 2) || 1)); // 6 per ring, growing
  function insideLayout(areaId, n, tt) {
    const open = { step: FAN_STEP, raw: Infinity, collapsed: false };
    const rings = fanRing(n - 1);
    if (!rings) return open; // a single pin needs no room
    const area = Store.marker(areaId), mv = area && Store.positionAt(area, tt), geo = mv && Store.resolveMove(mv, tt);
    if (!geo || !geo.coords || !geo.coords.length) return open;
    const b = L.latLngBounds(geo.coords.map(c => [+c[0], +c[1]])), z = map.getZoom();
    const p1 = map.project(b.getNorthWest(), z), p2 = map.project(b.getSouthEast(), z);
    // ring spacing that keeps the fan inside the area: the room between the pins' centre and the nearest edge of
    // the outline (the outer, lighter outline when the area has one), less half a pin, shared between the rings
    const at = Store.resolveMove({ atMarkerId: areaId }, tt);
    const shape = (geo.extent && geo.extent.length >= 3 ? geo.extent : geo.coords).map(c => map.project([+c[0], +c[1]], z));
    const clear = at && shape.length >= 3 ? clearance(map.project([at.lat, at.lng], z), shape) : 0;
    let raw, grow; // grow: how many times larger the area must be on screen for the pins to spread fully
    if (clear > 0) { raw = (clear - PIN_R) / rings; grow = (FAN_STEP * rings + PIN_R) / clear; }
    else { // the centre lies outside the outline (a crescent, a two-point shape): go by the area's overall size
      const half = 0.5 * Math.min(Math.abs(p2.x - p1.x), Math.abs(p2.y - p1.y));
      raw = (half - PIN_R) / rings; grow = half > 0 ? (FAN_STEP * rings + PIN_R) / half : Infinity;
    }
    return { step: Math.max(FAN_MIN, Math.min(FAN_STEP, raw)), raw, grow, collapsed: raw < FAN_MIN, name: area.name, color: Store.displayColor(area) };
  }
  // Pixel offset for the n-th pin fanned out around an area's centre, rings `step` pixels apart.
  function fanOffset(n, step = FAN_STEP) {
    if (n === 0) return [0, 0];
    const ring = fanRing(n);
    const idx = n - 1 - 6 * (ring * (ring - 1)) / 2 * 1, per = 6 * ring;
    const a = (2 * Math.PI * (idx % per)) / per;
    const r = step * ring;
    return [Math.round(r * Math.cos(a)), Math.round(r * Math.sin(a))];
  }
  // The one pin that stands for every pin inside an area while the map is zoomed too far out to tell them apart.
  function groupIcon(g) {
    const text = g.stack ? (g.name ? `${g.name} +${g.ids.length - 1}` : `${g.ids.length} markers`) : `${g.ids.length} in ${g.name}`;
    const label = showLabels ? `<div class="pin-label">${UI.esc(text)}</div>` : '';
    const ring = g.stack ? '' : `<div class="pin-ring" style="border-color:${UI.esc(g.color)}"></div>`; // the dashed ring means "somewhere inside the area"
    const html = `<div class="pin-wrap" style="opacity:${g.opacity.toFixed(2)}">${ring}<div class="pin-dot pin-group" style="background:${UI.esc(g.color)}">${g.ids.length}</div>${label}</div>`;
    return L.divIcon({ className: 'pin-icon', html, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -12] });
  }
  function groupPopup(g) {
    const host = g.stack && g.hostId ? Store.marker(g.hostId) : null;
    const canZoom = !g.stack || !g.same; // markers at the very same place cannot be parted by zooming
    const title = g.stack ? `${g.ids.length} markers on this spot` : `${g.ids.length} markers in ${g.name}`;
    const why = !g.stack ? 'They share one pin at this zoom. Zoom in and they spread out inside the area.'
      : canZoom ? 'They are too close to tell apart at this zoom, so they share one pin. Zoom in and they part.'
      : host ? `${host.name} and the markers located at it, or members of it, share one pin. Tap a name for its information.`
      : 'They are at the same place, so they share one pin. Tap a name for its information.';
    // 20.1: members of the group who are somewhere else on the map at the slider's date
    const tt = time();
    // (of every group on this pin, and of the area itself for an area's counted pin)
    const away = [], seenAway = new Set(g.ids), member = Store.tieIds('Member of');
    for (const gid of (g.stack ? g.ids : [g.areaId, ...g.ids])) for (const l of Store.linksOf(gid)) {
      if (l.toId !== gid || seenAway.has(l.fromId) || !member.has(l.typeId) || !Store.linkActiveAt(l, tt) || !primary.has(l.fromId)) continue;
      const m = Store.marker(l.fromId), of = Store.marker(gid);
      if (m && of) { seenAway.add(m.id); away.push({ m, of }); }
    }
    return UI.h('div', { class: 'info' },
      UI.h('div', { class: 'info-name' }, title),
      UI.h('div', { class: 'info-cat' }, why),
      UI.h('ul', { class: 'fact-list group-list' }, ...g.ids.map(id => {
        const m = Store.marker(id);
        return m ? UI.h('li', {}, UI.h('span', { class: 'swatch sm', style: { background: Store.displayColor(m) } }, Store.displayIcon(m)), ' ',
          UI.h('a', { class: 'mlink', 'data-action': 'goto-marker', 'data-id': id, title: canZoom ? 'Zoom in to this marker and open its information' : 'Open its information' }, Store.displayName(m)),
          g.unsure && g.unsure.has(id) ? UI.h('span', { class: 'muted' }, ' · ? here or elsewhere: in conflict') : null) : null;
      })),
      !away.length ? null : UI.h('div', { class: 'info-cat' }, 'Members elsewhere at this date:'),
      !away.length ? null : UI.h('ul', { class: 'fact-list group-list' }, ...away.map(({ m, of }) => UI.h('li', {}, UI.h('span', { class: 'swatch sm', style: { background: Store.displayColor(m) } }, Store.displayIcon(m)), ' ',
        UI.h('a', { class: 'mlink', 'data-action': 'goto-marker', 'data-id': m.id, title: 'Open its information' }, Store.displayName(m)), UI.h('span', { class: 'muted' }, ' · ' + Store.displayName(of))))),
      !canZoom ? null : UI.h('div', { class: 'info-actions' }, UI.h('button', { onclick: () => expandGroup(g) }, '🔍 Zoom in to spread them out')));
  }
  function upsertGroup(areaId, items, lay) {
    const key = 'group|' + areaId;
    const ids = [...new Set(items.map(it => it.m.id))];
    const ll = [+items[0].geo.lat, +items[0].geo.lng];
    let g = layers.get(key);
    const fresh = !g;
    if (fresh) g = { key, kind: 'pin', isGroup: true, areaId, inside: areaId };
    Object.assign(g, { ids, ll, raw: lay.raw, grow: lay.grow, name: lay.name, color: lay.color, opacity: Math.max(...items.map(it => it.opacity)) });
    const sig = [ids.join(','), g.color, g.name, showLabels, g.opacity.toFixed(2)].join('|');
    if (fresh) {
      g.layer = L.marker(ll, { icon: groupIcon(g), riseOnHover: true });
      const fs = App.size(), room = Math.max(220, map.getSize().x - 40);
      g.layer.bindPopup(() => groupPopup(g), { maxWidth: Math.min(room, Math.round(360 * fs)), minWidth: Math.min(room, Math.round(260 * fs)), maxHeight: Math.max(200, Math.min(map.getSize().y - 80, Math.round(340 * fs))), className: 'cm-popup' });
      g.layer.on('mouseover popupopen', () => showInside(areaId, g.color));
      g.layer.on('mouseout popupclose', hideInside);
      g.layer.addTo(map);
      layers.set(key, g);
    } else {
      g.layer.setLatLng(ll);
      if (g.sig !== sig) g.layer.setIcon(groupIcon(g));
    }
    g.sig = sig;
    return g;
  }
  // ---------- pins on one spot ----------
  // Pins whose centres are within STACK_PX pixels of each other would hide one another (people located at the same
  // town marker, travellers on a route), so they share one numbered pin whose bubble lists them. Pins inside an
  // area are left out: they have their own fan and counted pin above. A stack is a group like the area's
  // (`isGroup`, with `stack: true`), so ties, the left list and "locate" treat both alike.
  const STACK_PX = 8;
  const pinLL = geo => { if (geo.lat != null) return [+geo.lat, +geo.lng]; const c = geo.coords.reduce((a, p) => [a[0] + +p[0], a[1] + +p[1]], [0, 0]); return [c[0] / geo.coords.length, c[1] / geo.coords.length]; };
  function stackPins(items) {
    const z = map.getZoom(), cells = [];
    for (const it of items) {
      const ll = pinLL(it.geo), p = map.project(ll, z);
      let s = cells.find(c => Math.hypot(c.p.x - p.x, c.p.y - p.y) <= STACK_PX);
      if (!s) { s = { p, ll, items: [], spread: 0, same: true }; cells.push(s); }
      else { s.spread = Math.max(s.spread, Math.hypot(s.p.x - p.x, s.p.y - p.y)); if (Math.abs(ll[0] - s.ll[0]) > 1e-9 || Math.abs(ll[1] - s.ll[1]) > 1e-9) s.same = false; }
      s.items.push(it);
    }
    return cells.filter(s => new Set(s.items.map(it => it.m.id)).size > 1);
  }
  function upsertStack(s) {
    // the marker the others are located at (a town with the people in it) gives the pin its name and colour
    // (20.1: so does a group with the members who are with it; of a group inside a group, the outer one)
    // (20.3: a member whose own place is the group's place has no copy of it, so the membership itself is looked at too)
    const tt = time(), inIt = new Set(s.items.map(it => it.m.id)), member = Store.tieIds('Member of');
    const hasMember = id => Store.linksOf(id).some(l => l.toId === id && l.fromId !== id && inIt.has(l.fromId) && member.has(l.typeId) && Store.linkActiveAt(l, tt));
    const hosts = s.items.filter(it => s.items.some(o => o.mv.atMarkerId === it.m.id || o.mv.viaGroup === it.m.id) || hasMember(it.m.id));
    const hostIt = hosts.find(it => !hosts.some(o => o !== it && it.mv.viaGroup === o.m.id)) || hosts[0] || null;
    const first = hostIt || s.items[0];
    const ids = [...new Set([first.m.id, ...s.items.map(it => it.m.id)])];
    const key = 'stack|' + first.m.id + '|' + first.mv.id;
    let g = layers.get(key);
    const fresh = !g;
    if (fresh) g = { key, kind: 'pin', isGroup: true, stack: true };
    Object.assign(g, { ids, unsure: new Set(s.items.filter(it => it.mv.unsure).map(it => it.m.id)), ll: pinLL(first.geo), spread: s.spread, same: s.same, hostId: hostIt ? hostIt.m.id : null, name: hostIt ? Store.nameAt(hostIt.m, ignoreTime ? null : t) : '',
      color: hostIt ? Store.displayColor(hostIt.m) : '#5b6472', opacity: Math.max(...s.items.map(it => it.opacity)) });
    const sig = [ids.join(','), g.color, g.name, showLabels, g.opacity.toFixed(2)].join('|');
    if (fresh) {
      g.layer = L.marker(g.ll, { icon: groupIcon(g), riseOnHover: true });
      const fs = App.size(), room = Math.max(220, map.getSize().x - 40);
      g.layer.bindPopup(() => groupPopup(g), { maxWidth: Math.min(room, Math.round(360 * fs)), minWidth: Math.min(room, Math.round(260 * fs)), maxHeight: Math.max(200, Math.min(map.getSize().y - 80, Math.round(340 * fs))), className: 'cm-popup' });
      g.layer.addTo(map);
      layers.set(key, g);
    } else {
      g.layer.setLatLng(g.ll);
      if (g.sig !== sig) g.layer.setIcon(groupIcon(g));
    }
    g.sig = sig;
    return g;
  }
  // Zoom in on a shared pin until its markers have room to spread; openId then gets its own bubble.
  function expandGroup(g, openId) {
    const z = map.getZoom(), top = Math.min(18, isFinite(map.getMaxZoom()) ? map.getMaxZoom() : 18);
    const grow = g.stack ? (g.same ? Infinity : (STACK_PX * 2.5) / Math.max(g.spread, 1e-6)) : g.grow; // a stack parts once its pins are more than STACK_PX apart
    const need = grow > 0 && isFinite(grow) ? Math.ceil(Math.log2(grow)) : Infinity;
    const target = Math.min(top, z + need);
    map.closePopup();
    if (!isFinite(need) || target <= z) { // as far in as the map goes: show the information without moving
      if (g.stack && !map.getBounds().contains(g.ll)) map.panTo(g.ll, { animate: false }); // a stack found from the list: bring its pin into view
      if (openId) UI.markerCard(openId); else UI.toast('The map cannot zoom in far enough to spread these out. Tap a name in the list for its information.');
      return;
    }
    map.once('moveend', () => setTimeout(() => {
      refresh();
      if (!openId) return;
      const r = primary.get(openId);
      if (r && !r.group) r.layer.openPopup(); else UI.markerCard(openId);
    }, 30));
    goTo(L.latLng(g.ll), target);
  }
  function pinIcon(m, color, icon, opts) {
    const label = showLabels ? `<div class="pin-label">${UI.esc(Store.nameAt(m, ignoreTime ? null : t))}</div>` : '';
    const photo = Photos.thumb(m.photoId);
    const inside = opts.inside ? ' pin-inside' : '';
    const dot = photo
      ? `<div class="pin-dot pin-photo${inside}" style="border-color:${UI.esc(color)};background-image:url('${photo}')"></div>`
      : `<div class="pin-dot${inside}" style="background:${UI.esc(color)}">${UI.esc(icon)}</div>`;
    const ring = opts.inside ? `<div class="pin-ring" style="border-color:${UI.esc(color)}"></div>` : '';
    const [dx, dy] = opts.fan || [0, 0];
    const badge = UI.gradeBadgeHTML(opts.confidence, opts.reason)
      + (opts.unsure ? '<span class="grade-badge pin-unsure" title="One of two places at the same time: see the conflicts button in the top bar">?</span>' : ''); // 20.3
    // the fan offset is applied once, by the anchor below (it used to be applied here as well, which put every
    // fanned pin twice as far out as the layout had allowed for, and its bubble a step away from it)
    const html = `<div class="pin-wrap" style="opacity:${opts.opacity.toFixed(2)}">${ring}${dot}${badge}${label}</div>`;
    return L.divIcon({ className: 'pin-icon', html, iconSize: [28, 28], iconAnchor: [14 - dx, 14 - dy], popupAnchor: [dx, -12 + dy] });
  }
  function popupContent(id) {
    const m = Store.marker(id);
    return m ? UI.markerInfoHTML(m, time()) : '';
  }
  function bindPopup(layer, id) {
    const fs = App.size(), room = Math.max(220, map.getSize().x - 40); // the bubble grows with the Size setting, within the map
    layer.bindPopup(() => popupContent(id), { maxWidth: Math.min(room, Math.round(360 * fs)), minWidth: Math.min(room, Math.round(260 * fs)), maxHeight: Math.max(200, Math.min(map.getSize().y - 80, Math.round(340 * fs))), className: 'cm-popup' });
  }

  // Hover highlight for a pin that sits "somewhere inside" an area: the area lights up in the pin's colour.
  let hoverLayer = null;
  function showInside(areaId, color) {
    hideInside();
    const area = Store.marker(areaId); if (!area) return;
    const mv = Store.positionAt(area, time()); const geo = mv && Store.resolveMove(mv, time());
    if (!geo || !geo.coords) return;
    hoverLayer = L.polygon(geo.coords.map(c => [+c[0], +c[1]]), { color, weight: 2, dashArray: '5 5', fillColor: color, fillOpacity: 0.25, className: 'inside-hatch', interactive: false }).addTo(map);
  }
  function hideInside() { if (hoverLayer) { map.removeLayer(hoverLayer); hoverLayer = null; } }

  // Where an area's name goes when pins sit inside it: so many pixels above the area's centre that it clears
  // them. 0 = nothing inside, the name sits on the centre. -1 = the pins share one counted pin, whose own label
  // ("3 in Judah") already names the area.
  function areaLift(areaId, insideTotal, layout) {
    const n = insideTotal.get(areaId) || 0;
    if (!n) return 0;
    const lay = layout.get(areaId);
    if (lay && lay.collapsed) return -1;
    return Math.round(fanRing(n - 1) * (lay ? lay.step : FAN_STEP)) + PIN_R + 3;
  }
  // The point an area's name is centred on: the centre its pins fan out from (Store.centroid). When nothing sits
  // inside and that centre falls outside the outline (a crescent), the point inside it farthest from the edges.
  function areaNamePoint(coords, lift) {
    const c = Store.centroid(coords);
    const pts = coords.map(p => ({ x: +p[1], y: +p[0] }));
    if (!c || lift > 0 || pts.length < 3 || clearance({ x: c[1], y: c[0] }, pts) > 0) return c;
    const xs = pts.map(p => p.x), ys = pts.map(p => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    let best = c, room = 0;
    const N = 16;
    for (let i = 1; i < N; i++) for (let j = 1; j < N; j++) {
      const p = { x: x0 + ((x1 - x0) * i) / N, y: y0 + ((y1 - y0) * j) / N }, r = clearance(p, pts);
      if (r > room) { room = r; best = [p.y, p.x]; }
    }
    return best;
  }
  function upsert(m, mv, geo, opacity, fan, step, lift) {
    const color = Store.displayColor(m), icon = Store.displayIcon(m);
    const key = m.id + '|' + mv.id;
    let rec = layers.get(key);
    if (rec && rec.kind !== m.kind) { map.removeLayer(rec.layer); layers.delete(key); rec = null; }
    if (m.kind === 'pin') {
      let ll;
      if (geo.lat != null) ll = [+geo.lat, +geo.lng];
      else { const c = geo.coords.reduce((a, p) => [a[0] + +p[0], a[1] + +p[1]], [0, 0]); ll = [c[0] / geo.coords.length, c[1] / geo.coords.length]; }
      const opts = { opacity, inside: geo.inside || null, fan: fanOffset(fan, step), confidence: mv.confidence || '', reason: mv.reason || '', unsure: !!mv.unsure };
      const sig = `${color}|${icon}|${Store.nameAt(m, ignoreTime ? null : t)}|${showLabels}|${Photos.thumb(m.photoId) || ''}|${opacity.toFixed(2)}|${opts.inside || ''}|${opts.fan.join(',')}|${opts.confidence}|${opts.reason}|${opts.unsure}`;
      if (!rec) {
        const layer = L.marker(ll, { icon: pinIcon(m, color, icon, opts), riseOnHover: true });
        bindPopup(layer, m.id); layer.addTo(map);
        layer.on('mouseover popupopen', () => { if (rec.inside) showInside(rec.inside, Store.displayColor(m)); });
        layer.on('mouseout popupclose', hideInside);
        rec = { key, markerId: m.id, kind: 'pin', layer, sig, inside: opts.inside }; layers.set(key, rec);
      } else {
        rec.layer.setLatLng(ll);
        rec.inside = opts.inside;
        if (rec.sig !== sig) { rec.layer.setIcon(pinIcon(m, color, icon, opts)); rec.sig = sig; }
      }
    } else if (m.kind === 'area') {
      // an area is a group: the certain core (fill), its edges (solid where firm, dashed with a soft band where
      // rough), and optionally the largest possible extent as a lighter dashed outline
      const name = Store.nameAt(m, ignoreTime ? null : t);
      const label = showLabels && lift >= 0 ? { name, lift: lift || 0 } : null; // the area's name, drawn like a pin's
      const sig = JSON.stringify([geo.coords, geo.extent, geo.rough, geo.extentRough, color, opacity.toFixed(2), m.name, mv.confidence, mv.reason, label]);
      if (!rec) {
        const group = L.featureGroup();
        group.bindTooltip(m.name, { sticky: true });
        bindPopup(group, m.id); group.addTo(map);
        rec = { key, markerId: m.id, kind: 'area', layer: group, sig: '' }; layers.set(key, rec);
      }
      if (rec.sig !== sig) { buildArea(rec.layer, geo, color, opacity, mv, label); rec.sig = sig; }
    } else {
      const coords = geo.coords.map(c => [+c[0], +c[1]]);
      const style = { color, weight: 4, opacity: 0.85 * opacity };
      if (!rec) {
        const layer = L.polyline(coords, style);
        layer.bindTooltip(m.name, { sticky: true });
        bindPopup(layer, m.id); layer.addTo(map);
        rec = { key, markerId: m.id, kind: m.kind, layer }; layers.set(key, rec);
      } else {
        rec.layer.setLatLngs(coords);
        rec.layer.setStyle(style);
        if (rec.layer.getTooltip() && rec.layer.getTooltip().getContent() !== m.name) rec.layer.setTooltipContent(m.name);
      }
    }
    return rec;
  }
  // Draw an area outline into a feature group: firm edges solid, rough edges dashed over a soft wide band.
  function edgesInto(group, coords, rough, color, opacity, weight) {
    const n = coords.length;
    for (let i = 0; i < n; i++) {
      const seg = [coords[i], coords[(i + 1) % n]];
      if (rough.includes(i)) {
        group.addLayer(L.polyline(seg, { color, weight: weight * 7, opacity: 0.16 * opacity, lineCap: 'round', interactive: false }));
        group.addLayer(L.polyline(seg, { color, weight, opacity: 0.9 * opacity, dashArray: '7 6', interactive: false }));
      } else {
        group.addLayer(L.polyline(seg, { color, weight, opacity: 0.95 * opacity, interactive: false }));
      }
    }
  }
  function buildArea(group, geo, color, opacity, mv, label) {
    group.clearLayers();
    let badgeAt = null;
    if (mv && mv.confidence) {
      const c = geo.coords.reduce((a, p) => [a[0] + +p[0], a[1] + +p[1]], [0, 0]);
      badgeAt = [c[0] / geo.coords.length, c[1] / geo.coords.length];
      group.addLayer(L.marker(badgeAt, { icon: L.divIcon({ className: 'pin-badge-only', html: UI.gradeBadgeHTML(mv.confidence, mv.reason), iconSize: [16, 16], iconAnchor: [8, 8] }), interactive: false }));
    }
    if (label) {
      // The name is not tappable (a tap goes through to the area) and sits under the pins. With pins inside the
      // area it stands above them; with a grade badge and no pins, just under the badge; otherwise on the centre.
      const under = badgeAt && !label.lift;
      const at = under ? badgeAt : areaNamePoint(geo.coords, label.lift);
      const cls = label.lift ? ' up' : under ? ' under' : '';
      const html = `<div class="pin-label area-label${cls}" style="opacity:${Math.max(0.4, opacity).toFixed(2)}${label.lift ? `;bottom:${label.lift}px` : ''}">${UI.esc(label.name)}</div>`;
      if (at) group.addLayer(L.marker(at, { icon: L.divIcon({ className: 'area-name', html, iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: -1000 }));
    }
    const core = geo.coords.map(c => [+c[0], +c[1]]);
    if (geo.extent && geo.extent.length >= 3) {
      const ext = geo.extent.map(c => [+c[0], +c[1]]);
      group.addLayer(L.polygon(ext, { color, weight: 0, stroke: false, fillColor: color, fillOpacity: 0.07 * opacity }));
      edgesInto(group, ext, (geo.extentRough && geo.extentRough.length) ? geo.extentRough : ext.map((_, i) => i), color, opacity, 1.5);
    }
    group.addLayer(L.polygon(core, { stroke: false, fillColor: color, fillOpacity: 0.18 * opacity }));
    edgesInto(group, core, geo.rough || [], color, opacity, 2);
  }

  // Numbered dots on an outline's corners, so edges can be identified ("edge 3 runs from corner 3 to corner 4").
  let vertexLayer = null;
  function showVertexNumbers(coords) {
    hideVertexNumbers();
    vertexLayer = L.layerGroup().addTo(map);
    coords.forEach((c, i) => vertexLayer.addLayer(L.marker([+c[0], +c[1]], { icon: L.divIcon({ className: 'vertex-num', html: `<span>${i + 1}</span>`, iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false })));
  }
  function hideVertexNumbers() { if (vertexLayer) { map.removeLayer(vertexLayer); vertexLayer = null; } }

  function centerOf(rec) {
    if (!rec) return null;
    if (rec.kind === 'pin') return rec.layer.getLatLng();
    const b = rec.layer.getBounds();
    return b.isValid() ? b.getCenter() : null;
  }
  function drawTies(keep, tt) {
    tieLayer.clearLayers();
    if (!showTies) return;
    for (const l of Store.links()) {
      if (!keep.has(l.fromId) || !keep.has(l.toId) || !Store.linkActiveAt(l, tt)) continue;
      const ra = primary.get(l.fromId), rb = primary.get(l.toId);
      if (ra && rb && ra.layer === rb.layer) continue; // both under the same shared pin: nothing to draw between them
      const a = centerOf(ra), b = centerOf(rb);
      if (!a || !b) continue;
      const type = Store.linkType(l.typeId);
      let op = 0.7 * Math.min(ra.weight || 1, rb.weight || 1);
      if (tt != null && l.start && l.startMin && l.startMin !== l.startMax) op *= weightIn(tt, dayRange(l.startMin, l.start, l.startMax));
      if (tt != null && l.end && l.endMin && l.endMin !== l.endMax) op *= weightOut(tt, dayRange(l.endMin, l.end, l.endMax));
      const line = L.polyline([a, b], { color: type ? type.color : '#999', weight: 2, opacity: Math.max(0.15, op), dashArray: '6 6', interactive: true });
      const fromName = Store.marker(l.fromId)?.name, toName = Store.marker(l.toId)?.name;
      line.bindTooltip(`${UI.esc(fromName)} — ${UI.esc(type ? type.name : 'tie')} ${type && type.directed ? '→' : '—'} ${UI.esc(toName)}${l.label ? ' · ' + UI.esc(l.label) : ''}${l.confidence ? ' · ' + UI.CONFIDENCE_LABELS[l.confidence] : ''}`, { sticky: true });
      tieLayer.addLayer(line);
      if (l.confidence) tieLayer.addLayer(L.marker([(a.lat + b.lat) / 2, (a.lng + b.lng) / 2], { icon: L.divIcon({ className: 'pin-badge-only', html: UI.gradeBadgeHTML(l.confidence, l.reason), iconSize: [16, 16], iconAnchor: [8, 8] }), interactive: false }));
    }
  }

  function renderList(keep, tt) {
    const host = $('m-list'); host.innerHTML = '';
    const ms = Store.markers().filter(passesFilter).sort((a, b) => a.name.localeCompare(b.name));
    $('m-count').textContent = `${keep.size} on map / ${ms.length}`;
    for (const m of ms) {
      const on = keep.has(m.id);
      let status = '';
      if (on) { const rec = primary.get(m.id); const mv = rec ? Store.sortedMoves(m).find(x => x.id === rec.key.split('|')[1]) : null; status = mv && mv.label ? mv.label : 'on map'; if (rec && rec.weight < 0.98) status += ' ?'; }
      else if (!m.moves.length || !m.moves.some(Store.hasLocation)) status = 'no location';
      else status = 'not at this time';
      const row = UI.h('div', { class: 'marker-row' + (on ? '' : ' off'), title: on ? 'Show on map' : 'Jump to when this marker first appears' },
        UI.h('span', { class: 'swatch sm', style: { background: Store.displayColor(m) } }, Store.displayIcon(m)),
        UI.h('span', { class: 'name' }, Store.displayName(m, ignoreTime ? null : t), Relations.markerConflicts(m.id) ? UI.h('span', { class: 'rel-badge conflict', title: 'A date of this marker is in conflict: press ⚠ in the top bar' }, ' ⚠') : null), UI.h('span', { class: 'status' }, status));
      row.addEventListener('click', () => locate(m.id));
      host.append(row);
    }
  }

  // Pan to a marker; if it is not on the map at the current time, jump the slider to its first appearance.
  function locate(id) {
    const m = Store.marker(id); if (!m) return;
    let rec = primary.get(id);
    if (!rec) {
      const hidden = hiddenCats.has(m.categoryId || '__none');
      if (hidden) { hiddenCats.delete(m.categoryId || '__none'); renderCats(); }
      if (search) { search = ''; $('m-search').value = ''; }
      if (sourceFilter) { sourceFilter = ''; $('m-source').value = ''; }
      const fd = Store.firstDay(m);
      if (!ignoreTime && fd != null && !(Store.visibleAt(m, t) && Store.hasLocation(Store.positionAt(m, t)))) {
        if (fd < range.min || fd > range.max) { range.min = Math.min(range.min, fd); range.max = Math.max(range.max, fd); applyRange(); }
        setTime(fd);
      } else refresh();
      rec = primary.get(id);
      if (!rec) { map.closePopup(); UI.markerCard(id); return; } // nothing placed on the map: its information in a dialog
    }
    if (rec.group) { expandGroup(rec.group, id); return; }
    const c = centerOf(rec);
    if (rec.kind === 'pin') goTo(c, Math.max(map.getZoom(), 6));
    else goToBounds(rec.layer.getBounds());
    // the zoom may re-lay the pins of an area, so the record is looked up again before its bubble opens
    setTimeout(() => { const r = primary.get(id) || rec; if (r.group) expandGroup(r.group, id); else if (map.hasLayer(r.layer)) r.layer.openPopup(r.kind === 'pin' ? undefined : c); }, App.isEink() ? 0 : 650);
  }

  // Pan to one position (a move) and flash a highlight there, whatever the slider says.
  let highlight = null;
  function showPosition(mv, kind) {
    if (!Store.hasLocation(mv)) { UI.toast('This location has no place set yet'); return; }
    if (highlight) { map.removeLayer(highlight); highlight = null; }
    if (kind === 'pin' || !(mv.coords && mv.coords.length)) {
      const ll = L.latLng(+mv.lat, +mv.lng);
      goTo(ll, Math.max(map.getZoom(), 7));
      highlight = L.circleMarker(ll, { radius: 22, color: App.isEink() ? '#000' : '#ffb84f', weight: 3, fillOpacity: 0.15, className: 'pulse' }).addTo(map);
    } else {
      const coords = mv.coords.map(c => [+c[0], +c[1]]);
      const hc = App.isEink() ? '#000' : '#ffb84f';
      const shape = kind === 'area' ? L.polygon(coords, { color: hc, weight: 3, dashArray: '6 4', fillOpacity: 0.1 }) : L.polyline(coords, { color: hc, weight: 6, opacity: 0.6 });
      goToBounds(shape.getBounds());
      highlight = shape.addTo(map);
    }
    const h = highlight;
    setTimeout(() => { if (highlight === h) { map.removeLayer(h); highlight = null; } }, 2500);
  }

  // ---------- pick / draw modes ----------
  function banner(text, buttons) {
    const b = $('map-banner'); b.innerHTML = ''; b.classList.remove('hidden');
    map.closePopup(); // an information bubble left open would cover the spot to be clicked
    b.append(UI.h('span', {}, text));
    for (const { label, fn } of buttons) b.append(UI.h('button', { onclick: fn }, label));
    if (window.Editor) Editor.park(); // the editor is a full-screen view: it steps aside while the map is in use…
  }
  function hideBanner() { $('map-banner').classList.add('hidden'); if (window.Editor) Editor.unpark(true); } // …and returns when the step ends
  // The way back to a marker that is open and minimised while he draws a new one ('' takes it away): here, because the bar lies
  // where the editor's own button would be (31.16).
  function wayBack(label, fn) {
    const b = $('map-banner'), old = b.querySelector('.way-back'); if (old) old.remove();
    if (label && pick) b.append(UI.h('button', { class: 'way-back', onclick: fn }, label));
  }
  // A coordinates box in the banner: typing a position (decimal or degrees, with or without N/S/E/W) is the same
  // as clicking that spot on the map. Enter or the Go button applies it.
  function coordBox(onPos) {
    const inp = UI.h('input', { type: 'text', class: 'coord-box', placeholder: 'or type lat, lng (e.g. 31.7683, 35.2137 or 31\u00b046\u2032N 35\u00b013\u2032E)', title: 'Latitude then longitude: decimal degrees, or degrees minutes seconds with N/S/E/W' });
    const go = () => { const p = UI.parseLatLng(inp.value); if (!p) { UI.toast('Could not read that position. Latitude first, then longitude, e.g. 31.7683, 35.2137', 'error'); inp.focus(); return; } onPos(L.latLng(p.lat, p.lng)); };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    $('map-banner').append(UI.h('span', { class: 'coord-wrap' }, inp, UI.h('button', { onclick: go, title: 'Use the typed position' }, 'Go')));
    return inp;
  }

  // Whoever starts a step on the map has asked already whether the one that goes on may end (Editor.mayTakeMap, 31.16): these drop it without a question.
  function pickPoint(cb, text, onCancel, fresh) {
    cancelPick();
    pick = { no: ++pickNo, type: 'point', cb, onCancel, fresh };
    $('map').classList.add('picking');
    banner(text || 'Click on the map to place the point', [{ label: 'Cancel', fn: cancelPick }]);
    coordBox(pointPicked);
  }
  function pointPicked(ll) { // clicked, or typed in the banner
    if (!pick || pick.type !== 'point' || !mayFinish()) return;
    const done = pick.cb; pick.onCancel = null; cancelPick(); done(ll);
  }
  function drawShape(kind, initial, cb, fresh) {
    cancelPick();
    pick = { no: ++pickNo, type: 'shape', kind, cb, points: (initial || []).map(p => [+p[0], +p[1]]), fresh };
    pick.began = String(pick.points); // (the extent begins with a copy of the border)
    pick.layer = (kind === 'area' ? L.polygon : L.polyline)(pick.points, { color: '#ffb84f', weight: 3, dashArray: '6 4', fillOpacity: 0.15 }).addTo(map);
    pick.verts = L.layerGroup().addTo(map);
    redrawTemp();
    map.doubleClickZoom.disable();
    $('map').classList.add('picking');
    banner(`Click to add points of the ${kind === 'area' ? 'area' : 'path'}. Double-click or press Finish when done.`,
      [{ label: 'Undo point', fn: () => { pick.points.pop(); redrawTemp(); } }, { label: 'Clear', fn: () => { pick.points = []; redrawTemp(); } },
       { label: 'Finish', fn: finishShape }, { label: 'Cancel', fn: cancelPick }]);
  }
  function redrawTemp() {
    if (!pick || pick.type !== 'shape') return;
    pick.layer.setLatLngs(pick.points);
    pick.verts.clearLayers();
    pick.points.forEach(p => pick.verts.addLayer(L.circleMarker(p, { radius: 4, color: '#ffb84f', fillOpacity: 1 })));
  }
  function finishShape() {
    if (!pick || pick.type !== 'shape') return;
    const pts = pick.points;
    // a double-click also fires two clicks at the same spot: drop the duplicate (from the drawing itself, which can go on after this)
    while (pts.length >= 2 && Math.abs(pts[pts.length - 1][0] - pts[pts.length - 2][0]) < 1e-6 && Math.abs(pts[pts.length - 1][1] - pts[pts.length - 2][1]) < 1e-6) pts.pop();
    redrawTemp();
    const need = pick.kind === 'area' ? 3 : 2;
    if (pts.length < need) { UI.toast(`Add at least ${need} points`, 'error'); return; }
    if (!mayFinish()) return;
    const cb = pick.cb; cancelPick(); cb(pts);
  }
  // The step has its result. If a new marker opens with it, that takes the place of what is open in the editor: he is asked before
  // anything here is touched, so that after a "no" the drawing is still there (31.16).
  const AGAIN = { point: 'choose the place again', shape: 'press Finish again', edit: 'press Done again' };
  const mayFinish = () => !pick.fresh || Editor.mayOpen(`open the new ${pick.fresh}`, AGAIN[pick.type], pick.type !== 'point');
  function cancelPick() {
    if (!pick) return;
    const was = pick;
    if (pick.layer) map.removeLayer(pick.layer);
    if (pick.verts) map.removeLayer(pick.verts);
    pick = null;
    map.doubleClickZoom.enable();
    $('map').classList.remove('picking'); $('map').classList.remove('editing');
    hideBanner();
    if (was.onCancel) was.onCancel();
  }
  // What Cancel would throw away, in words, or '' (what ends a step in another way asks by it): a drawing, an outline
  // that was changed or that Fill or Trace just made, a pin that is not where it was.
  function pickHasWork() {
    if (!pick) return '';
    if (pick.type === 'move') return pick.layer.getLatLng().equals(pick.from) ? '' : "the pin's new place";
    return (pick.type === 'shape' && pick.points.length > 0 && String(pick.points) !== pick.began) || (pick.type === 'edit' && (pick.made || pick.history.length > 0)) ? 'what you have drawn' : '';
  }
  // Something else wants the map: may what is being drawn there for a new marker go? Only asks. (About a step of the marker in the editor the editor asks, by its name.)
  const askStop = () => !(pick && pick.fresh && pickHasWork()) || confirm(`You are still drawing a new ${pick.fresh} on the map. Stop and lose ${pickHasWork()}?`);
  // He stops it himself, but not with Cancel: Escape, Android's Back, a button that opens the app again. False: he goes on.
  function stopHere() {
    const lost = pickHasWork();
    if (lost && !confirm(`Stop here and lose ${lost}?`)) return false;
    cancelPick(); return true;
  }
  function onMapClick(e) {
    if (!pick) return;
    if (pick.type === 'point') pointPicked(e.latlng);
    else if (pick.type === 'shape') { pick.points.push([e.latlng.lat, e.latlng.lng]); redrawTemp(); }
    else if (pick.type === 'move') { pick.layer.setLatLng(e.latlng); const b = $('map-banner').querySelector('.coord-box'); if (b) b.value = `${+e.latlng.lat.toFixed(5)}, ${+e.latlng.lng.toFixed(5)}`; }
  }
  // ---------- edit modes ----------
  // Nothing on the map moves by accident: corners and pins only become draggable inside one of these modes,
  // and the change reaches the editor only on Done (Cancel throws it away; Save in the editor keeps it).
  const editColor = () => (App.isEink() ? '#000' : '#ffb84f');
  function editShape(kind, initial, cb, opts = {}) { // (opts.no: this goes on with the step of that number; opts.fresh: a new marker opens with it)
    cancelPick();
    const points = (initial || []).map(p => [+p[0], +p[1]]);
    pick = { no: opts.no || ++pickNo, made: !!opts.no, type: 'edit', kind, cb, points, rough: new Set(opts.rough || []), history: [], selected: null, text: opts.text || '', fresh: opts.fresh };
    pick.layer = (kind === 'area' ? L.polygon : L.polyline)(points, { color: editColor(), weight: 3, fillOpacity: 0.12, interactive: false }).addTo(map);
    pick.verts = L.layerGroup().addTo(map);
    map.doubleClickZoom.disable();
    $('map').classList.add('editing');
    if (points.length && !map.getBounds().contains(L.latLngBounds(points))) goToBounds(L.latLngBounds(points));
    redrawEdit(); editBanner();
  }
  function editBanner() {
    const text = pick.text || 'Drag a corner to move it · click a ＋ to add a corner · click a corner to select it';
    banner(text, [
      pick.selected != null ? { label: `Delete corner ${pick.selected + 1}`, fn: () => deleteCorner(pick.selected) } : null,
      { label: 'Simplify', fn: simplifyEdit },
      { label: 'Undo', fn: undoEdit },
      { label: 'Done', fn: finishEdit }, { label: 'Cancel', fn: cancelPick }].filter(Boolean));
  }
  function snapshot() { pick.history.push({ points: pick.points.map(p => p.slice()), rough: new Set(pick.rough) }); if (pick.history.length > 60) pick.history.shift(); }
  function undoEdit() { const s = pick.history.pop(); if (!s) { UI.toast('Nothing to undo'); return; } pick.points = s.points; pick.rough = s.rough; pick.selected = null; redrawEdit(); editBanner(); }
  function redrawEdit() {
    pick.layer.setLatLngs(pick.points);
    pick.verts.clearLayers();
    const n = pick.points.length, closed = pick.kind === 'area';
    pick.points.forEach((p, i) => {
      const mk = L.marker(p, { draggable: true, icon: L.divIcon({ className: 'edit-vert' + (pick.selected === i ? ' selected' : ''), html: '<span></span>', iconSize: [16, 16], iconAnchor: [8, 8] }), zIndexOffset: 1000, autoPan: true, title: `corner ${i + 1}` });
      mk.on('dragstart', snapshot);
      mk.on('drag', e => { const ll = e.target.getLatLng(); pick.points[i] = [ll.lat, ll.lng]; pick.layer.setLatLngs(pick.points); });
      mk.on('dragend', () => { pick.selected = i; redrawEdit(); editBanner(); });
      mk.on('click', e => { L.DomEvent.stop(e); pick.selected = pick.selected === i ? null : i; redrawEdit(); editBanner(); });
      mk.on('contextmenu', e => { L.DomEvent.stop(e); deleteCorner(i); });
      pick.verts.addLayer(mk);
    });
    const edges = closed ? n : n - 1;
    for (let i = 0; i < edges; i++) {
      const a = pick.points[i], b = pick.points[(i + 1) % n], mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const mk = L.marker(mid, { icon: L.divIcon({ className: 'edit-mid' + (pick.rough.has(i) ? ' rough' : ''), html: '<span>+</span>', iconSize: [14, 14], iconAnchor: [7, 7] }), zIndexOffset: 900, title: 'Add a corner here' });
      mk.on('click', e => { L.DomEvent.stop(e); insertCorner(i, mid); });
      pick.verts.addLayer(mk);
    }
  }
  function insertCorner(edge, p) {
    snapshot();
    pick.points.splice(edge + 1, 0, p);
    // the split edge keeps its firm/rough mark on both halves; later edges move up one
    const r = new Set();
    for (const k of pick.rough) { if (k < edge) r.add(k); else if (k === edge) { r.add(edge); r.add(edge + 1); } else r.add(k + 1); }
    pick.rough = r; pick.selected = edge + 1; redrawEdit(); editBanner();
  }
  function deleteCorner(i) {
    const min = pick.kind === 'area' ? 3 : 2;
    if (pick.points.length <= min) { UI.toast(`${pick.kind === 'area' ? 'An area' : 'A route'} needs at least ${min} corners`, 'error'); return; }
    snapshot(); removeCornerFrom(pick, i);
    pick.selected = null; redrawEdit(); editBanner();
  }
  // Remove corner i: the two edges that met there merge into one, rough if either was.
  function removeCornerFrom(st, i) {
    const n = st.points.length, closed = st.kind === 'area', prev = (i - 1 + n) % n;
    const hasPrev = closed || i > 0, hasNext = closed || i < n - 1;
    const rough = new Set();
    for (const k of st.rough) { if (k === i || (hasPrev && k === prev)) continue; rough.add(k > i ? k - 1 : k); }
    if (hasPrev && hasNext && (st.rough.has(prev) || st.rough.has(i))) rough.add(i === 0 ? n - 2 : i - 1);
    st.points.splice(i, 1); st.rough = rough;
  }
  // Drop corners that barely bend the outline at the current zoom (under 6 screen pixels), least bend first.
  function simplifyEdit() {
    const min = pick.kind === 'area' ? 3 : 2, closed = pick.kind === 'area', tol = 6;
    snapshot();
    let removed = 0;
    for (;;) {
      const n = pick.points.length; if (n <= min) break;
      const pts = pick.points.map(p => map.latLngToLayerPoint(p));
      let best = -1, bestD = Infinity;
      for (let i = 0; i < n; i++) {
        if (!closed && (i === 0 || i === n - 1)) continue;
        const d = L.LineUtil.pointToSegmentDistance(pts[i], pts[(i - 1 + n) % n], pts[(i + 1) % n]);
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best < 0 || bestD > tol) break;
      removeCornerFrom(pick, best); removed++;
    }
    if (!removed) { pick.history.pop(); UI.toast('Nothing to simplify at this zoom. Zoom out and press Simplify again to merge more corners.'); }
    else UI.toast(`${removed} corner${removed > 1 ? 's' : ''} removed (Undo brings them back)`);
    pick.selected = null; redrawEdit(); editBanner();
  }
  function finishEdit() {
    if (!mayFinish()) return;
    const st = pick, cb = st.cb;
    const coords = st.points.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]);
    const edges = st.kind === 'area' ? coords.length : coords.length - 1;
    const rough = [...st.rough].filter(k => k < edges).sort((a, b) => a - b);
    cancelPick(); cb(coords, rough);
  }
  // Move one pin: drag it (or click the map), then Done.
  function movePoint(latlng, cb, text) {
    cancelPick();
    const ll = latlng && latlng.lat != null && latlng.lat !== '' ? L.latLng(+latlng.lat, +latlng.lng) : map.getCenter();
    pick = { no: ++pickNo, type: 'move', cb, from: ll };
    pick.layer = L.marker(ll, { draggable: true, icon: L.divIcon({ className: 'edit-vert big', html: '<span></span>', iconSize: [22, 22], iconAnchor: [11, 11] }), zIndexOffset: 1000, autoPan: true }).addTo(map);
    if (!map.getBounds().contains(ll)) goTo(ll, Math.max(map.getZoom(), 7));
    $('map').classList.add('editing');
    banner(text || 'Drag the pin to its new place (or click the map), then press Done', [
      { label: 'Done', fn: () => { const p = pick.layer.getLatLng(), done = pick.cb; cancelPick(); done(p); } }, { label: 'Cancel', fn: cancelPick }]);
    const fmt = p => `${+p.lat.toFixed(5)}, ${+p.lng.toFixed(5)}`;
    const box = coordBox(p => { if (!pick || pick.type !== 'move') return; pick.layer.setLatLng(p); goTo(p, Math.max(map.getZoom(), 7)); box.value = fmt(p); });
    box.value = fmt(ll);
    pick.layer.on('dragend', () => { box.value = fmt(pick.layer.getLatLng()); });
  }


  function defaultMoveDate() { return ignoreTime ? '' : Dates.iso(t); }
  function defaultCategory(kind) { return Store.categories().find(c => (c.defaultKind || 'pin') === kind)?.id || Store.categories()[0]?.id || null; }
  function addPin() {
    if (!Editor.mayStart('place a new point')) return;
    App.showTab('map');
    pickPoint(ll => {
      Editor.openNew({ name: 'New marker', kind: 'pin', categoryId: defaultCategory('pin'),
        facts: [{ typeId: 'ft_located', date: defaultMoveDate(), where: { kind: 'point', lat: +ll.lat.toFixed(5), lng: +ll.lng.toFixed(5) } }] });
    }, 'Click on the map where the new point should be', null, 'point');
  }
  function addShape(kind) {
    const what = kind === 'area' ? 'area' : 'route';
    if (!Editor.mayStart(`draw a new ${what}`)) return;
    App.showTab('map');
    drawShape(kind, [], coords => {
      Editor.openNew({ name: kind === 'area' ? 'New area' : 'New route', kind, categoryId: defaultCategory(kind),
        facts: [{ typeId: kind === 'area' ? 'ft_border' : 'ft_located', date: defaultMoveDate(), where: { kind: kind === 'area' ? 'area' : 'route', coords: coords.map(p => [+p[0].toFixed(5), +p[1].toFixed(5)]) } }] });
    }, what);
  }

  return { init, show, getState, setState, refresh, locate, showPosition, setTime, time, pickPoint, drawShape, editShape, movePoint, cancelPick, fitAll, goToBounds, showVertexNumbers, hideVertexNumbers, isPicking: () => !!pick, stepNo: () => (pick ? pick.no : 0),
    pickHasWork, askStop, stopHere, wayBack,
    // close the information bubble if one is open (its box lingers on the page while it fades, so the page is not asked)
    closeBubble: () => { const p = map && map._popup; if (!p || !map.hasLayer(p)) return false; map.closePopup(); return true; },
    leaflet: () => map };
})();
