/* Library tab: sync, time gaps, sources, images, categories, fact types, tie types, the marker table, and backup / restore. */
window.DataTab = (() => {
  const { h } = UI;
  let host, search = '';
  // Sub-tabs: one section shows at a time; the last one opened is remembered on this device.
  const SUBS = [['sync', 'Sync', () => syncSection()], ['gaps', 'Time gaps', () => relationsSection()], ['sources', 'Sources', () => sourcesSection()],
    ['images', 'Images', () => photosSection()], ['categories', 'Categories', () => categoriesSection()], ['facttypes', 'Fact types', () => factTypesSection()],
    ['tietypes', 'Tie types', () => linkTypesSection()], ['markers', 'Markers', () => markersSection()], ['backup', 'Backup', () => backupSection()], ['log', 'Problems log', () => logSection()]];
  const SUB_KEY = 'chronomap.librarySub';
  let sub = (() => { try { return localStorage.getItem(SUB_KEY) || 'sync'; } catch (e) { return 'sync'; } })();
  function setSub(key) { if (!SUBS.some(s => s[0] === key)) return; sub = key; try { localStorage.setItem(SUB_KEY, key); } catch (e) { /* ignore */ } render(); }

  // The page is never rebuilt under a box that is being typed in or a list that is open (a sync finishing, a
  // picture arriving, or the box just left saving its value would close the keyboard): the rebuild waits until
  // the box is left.
  let stale = false;
  const typing = () => { const a = document.activeElement; return !!(a && host.contains(a) && (a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a.tagName === 'INPUT' && !/^(checkbox|radio|button|file|color|range)$/i.test(a.type)))); };
  const redraw = () => { if (App.currentTab() !== 'data') return; if (typing()) { stale = true; return; } render(); };
  function init() {
    host = document.getElementById('data-page');
    Store.subscribe(redraw);
    document.addEventListener('chrono-sync', e => { if (e.detail && e.detail.state !== 'syncing') redraw(); });
    document.addEventListener('chrono-room', () => { if (sub === 'backup' && roomShown !== roomNow()) redraw(); }); // (where a save went is known a moment after it: 31.5)
    host.addEventListener('focusout', () => setTimeout(() => { if (stale && !typing() && App.currentTab() === 'data') render(); }, 150));
  }
  let roomShown = ''; const roomNow = () => { const r = Store.room(); return r.kept + r.notice + Store.asides().map(a => a.at); }; // what Library → Backup says about where the data is
  function show(which) { if (which) setSub(which); else render(); }

  const KIND_OPTS = [['pin', 'Pin'], ['area', 'Area'], ['path', 'Path']];

  function render() {
    stale = false;
    const scroll = host.scrollTop;
    host.innerHTML = '';
    const cur = SUBS.find(s => s[0] === sub) || SUBS[0];
    host.append(h('div', { class: 'subtabs' }, ...SUBS.map(([key, label]) => h('button', { class: 'subtab' + (key === cur[0] ? ' active' : ''), onclick: () => setSub(key) }, label))));
    host.append(cur[2]());
    host.scrollTop = scroll;
  }

  function cell(value, onChange, extra = {}) {
    const inp = h('input', Object.assign({ type: 'text', value: value ?? '' }, extra));
    inp.addEventListener('change', () => onChange(inp.value));
    return h('td', {}, inp);
  }
  function cellInput(value, onChange, placeholder) { const inp = h('input', { type: 'text', value: value ?? '', placeholder, style: { marginTop: '3px' } }); inp.addEventListener('change', () => onChange(inp.value)); return inp; }
  function colorCell(value, onChange) {
    const inp = h('input', { type: 'color', value: value || '#888888' });
    inp.addEventListener('change', () => onChange(inp.value));
    return h('td', { class: 'narrow' }, inp);
  }

  function syncSection() {
    const s = Store.settings();
    const st = Sync.status();
    const statusLine = h('div', { id: 'sync-status-line' });
    const paint = () => {
      if (!statusLine.isConnected && paint.armed) { document.removeEventListener('chrono-sync', paint); return; }
      paint.armed = true;
      const cur = Sync.status();
      statusLine.innerHTML = '';
      statusLine.append(h('strong', {}, { off: 'Not signed in', signin: 'Signed out (sign in to sync)', syncing: cur.text, ok: 'Signed in · ' + cur.text, error: 'Sync failed', offline: 'Offline' }[cur.state] || cur.text));
      if (cur.state === 'error' && Sync.lastError()) statusLine.append(h('div', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } }, Sync.lastError().message));
      if (Sync.held()) statusLine.append(heldAdvice(Sync.held()));
      const ss = Store.settings();
      if (ss.driveUser) statusLine.append(h('div', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } }, 'Google account: ', h('strong', {}, ss.driveUser), ' (every device must show the same account)'));
      if (ss.driveLastSync) statusLine.append(h('div', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } }, 'Last successful sync: ' + new Date(ss.driveLastSync).toLocaleString()));
      const rp = ss.driveLastReport;
      if (rp && rp.after) {
        const c = x => `${x.markers} marker${x.markers === 1 ? '' : 's'}, ${x.sources} source${x.sources === 1 ? '' : 's'}, ${x.photos} image${x.photos === 1 ? '' : 's'}`;
        statusLine.append(h('div', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } },
          (rp.replaced && !rp.copies ? 'A new Drive file was started' : `Drive file had ${c(rp.remote)}`) + (rp.remoteModified ? ` (last written ${new Date(rp.remoteModified).toLocaleString()})` : '') + `; this device had ${c(rp.before)}; now both have ${c(rp.after)}`
          + (rp.uploaded ? ' · this device wrote the file' : ' · nothing to write') + (rp.replaced ? ' · the file that could not be read went to the bin of Google Drive' : '') + (rp.copies > 1 ? ` · merged ${rp.copies} copies of the file` : '') + (rp.extraFolders ? ` · ${rp.extraFolders} extra "Chrono Map" folder(s) in Drive are ignored` : '')));
      }
    };
    paint();
    document.addEventListener('chrono-sync', paint);
    const folder = Sync.folderUrl();
    const configured = Sync.configured();
    return h('div', { class: 'data-section' },
      h('h2', {}, 'Google Drive sync'),
      h('p', { class: 'hint' }, configured
        ? 'Keeps the same markers, ties, sources and photos on every device you sign in on. The app asks Google only for permission to manage the files it creates itself, and stores them in a "Chrono Map" folder in your Drive. Changes sync a few seconds after you make them, when the app opens, and when you press Sync.'
        : 'Sync is not configured: js/config.js has no Google client ID.'),
      statusLine,
      h('div', { class: 'backup-row', style: { marginTop: '10px' } },
        // signed in before on this device: Sync now also renews the hour-long sign-in; otherwise the first sign-in
        Sync.enabled()
          ? h('button', { class: 'primary', onclick: () => Sync.run({ interactive: true, reason: 'button' }) }, Sync.hasToken() ? '⟳ Sync now' : '⟳ Sync now (renews the sign-in)')
          : h('button', { class: 'primary', disabled: !configured, onclick: () => Sync.signIn().then(() => render()).catch(e => UI.toast('Sign-in: ' + e.message, 'error')) }, '🔑 Sign in with Google'),
        Sync.enabled() ? h('button', { title: 'Sign in again and choose the Google account, for a device that is on the wrong one', onclick: () => Sync.signIn().then(() => render()).catch(e => UI.toast('Sign-in: ' + e.message, 'error')) }, '🔑 Switch account…') : null,
        Sync.enabled() ? h('button', { onclick: () => { if (confirm(unreadThere() ? 'Stop syncing on this device? What is on it stays here, and nothing is deleted.' + (onlyCopy() ? ' But the app could not read the data file in Google Drive. So do not clear this device: what is on it may be the only good copy of your data.' : '') : 'Stop syncing on this device? Your data stays here and in Drive; nothing is deleted.')) { Sync.signOut(); render(); } } }, 'Sign out') : null,
        folder ? h('a', { href: folder, target: '_blank', rel: 'noopener', style: { color: 'var(--accent)' } }, 'Open the Drive folder ↗') : null,
        h('span', { class: 'spacer' }),
        s.sampleUntouched && Store.markers().length ? h('span', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } }, 'This device still shows the untouched sample; the first sync will replace it with what is in Drive.') : null));
  }

  // A data file in Google Drive is there and cannot be read, so nothing is synced (31.15): what that means, and what he can do.
  // `kind`, `files`, `good`: js/sync.js, `stuck`. `own`: this device shows his data and has synced with this folder. `may`: it may start a new
  // file, or go on with the one that can be read. (Any other device hears last of all that the file can be deleted by hand, and only for the
  // case that he has no other one: what is on it would go into Drive then, the sample data too, and what he has deleted here of the things
  // that come with the app would count on all of his devices. For the older versions that Google Drive keeps see
  // support.google.com/drive/answer/2409045.)
  // `unreadThere`: at the last sync it was so, and nothing has come through since. So nothing comes back from there. (A file from a newer
  // version is good: that comes back when the app has updated.)
  const unreadThere = () => { const kind = Store.settings().driveUnread; return !!kind && kind !== 'newer'; };
  // What is on this device may be the only good copy of his data then.
  const onlyCopy = () => { const s = Store.settings(); return unreadThere() && !!Store.joined() && !s.sampleUntouched && !(s.startedEmpty > 0); };
  let starting = false;
  function heldAdvice({ kind, files, changed, good, own, may }) {
    const p = text => h('p', { class: 'hint' }, text), one = files.length < 2, row = (...b) => h('div', { class: 'backup-row' }, ...b);
    const again = h('button', { onclick: () => location.reload() }, 'Open again');
    const which = files.length + good > 1 && changed[0] ? ` that was last changed on ${new Date(changed[0]).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : ''; // (there are others of that name)
    const older = p(`If something of yours is no longer on any of your devices${may ? ', do not press that button yet' : ''}: Google Drive keeps the older versions of a file for about 30 days, and one of them may be good. On a computer, open the Drive folder, select the file chronomap-data.json${which}, and choose More (⋮) → File information → Manage versions. Download the newest version first and keep it: somebody may still be able to repair it. Then download the one before it, and put that one back in the same place with "Upload new version". The file has to be called chronomap-data.json there, as before. Then come back here and press "Sync now". If it cannot be read either, try an older one.`
      + (may ? ' If none can be read, press the button.' : Store.settings().sampleUntouched ? '' : ' If none can be read, and you have no other device that shows your data: delete the file there. The next sync then puts what is on this device in its place.'));
    const safe = p('Nothing of yours is lost: what you enter stays on this device, and what is in Google Drive stays as it is. The app tries again at every sync' + (kind === 'newer' ? '.' : ', and goes on by itself as soon as it can read the file.'));
    if (kind === 'newer') return h('div', {}, safe, p('The file is good: a newer version of the app has written it, most likely on your other device. Open the app again, so that it updates here too. When this device is online, that usually takes less than a minute.'), row(again));
    if (kind === 'mixed') return h('div', {}, safe, p('A newer version of the app perhaps can read it: open the app again, so that it updates.' + (own ? ` Only if that never helps: open the Drive folder, download the ${good > 1 ? 'files' : 'file'} chronomap-data.json first, and only then delete ${good > 1 ? 'them' : 'it'} there. The next sync then puts what is on this device in ${good > 1 ? 'their' : 'its'} place.` : '')), row(again));
    const what = kind === 'damaged' ? 'The file is damaged or cut off, so an update of the app will hardly help. ' : 'The file is not cut off, but something in it makes no sense to this version of the app. A newer version perhaps can read it: open the app again first, so that it updates. ';
    const first = kind === 'odd' ? 'Only if that does not help: ' : '', begin = t => (first ? first + t : t[0].toUpperCase() + t.slice(1));
    if (!may) return h('div', {}, safe, p(what + begin('go to the device that has your data. There, Library → Sync has a button for this. It is not here, because as far as the app can tell this device does not show all of your data.')),
      kind === 'odd' ? row(again) : null, older);
    return h('div', {}, safe, p(what + begin(good ? `the app can go on without ${one ? 'this file' : 'these files'}. There is another data file in Google Drive that it can read.` : 'you can start a new file with what is on this device.') + ' What only your other device has is added at its next sync.'),
      row(kind === 'odd' ? again : null, h('button', { disabled: starting, onclick: () => startNewFile() }, good ? `Go on without ${one ? 'this file' : 'these files'}…` : 'Start a new file in Google Drive…')), older);
  }
  async function startNewFile() {
    if (starting) return;
    starting = true;
    const well = () => UI.toast('The app can read the file in Google Drive again. Everything is synced, and nothing had to be replaced.');
    try {
      // (Google's window opens only right after a tap: so the sign-in is renewed before the question, not after it)
      if (!Sync.hasToken() && await Sync.run({ interactive: true, reason: 'button' })) { well(); return; }
      const now = Sync.held(); if (!Sync.hasToken() || !now || !now.may) return;
      const { markers, last } = now.good ? now.other : Store.summary(Store.exportSyncDoc()), one = now.files.length < 2;
      if (!confirm((now.good ? `Go on without the ${one ? 'file' : 'files'} in Google Drive that cannot be read?\n\nThe other data file there` : 'Start a new data file in Google Drive with what is on this device?\n\nThis device')
        + ` holds ${markers} marker${markers === 1 ? '' : 's'}.${last ? ` The last change is from ${new Date(last).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.` : ''}${now.good && !Store.settings().sampleUntouched ? ' What you have entered on this device is joined with it.' : ''} What only your other device has is added at its next sync.`
        + (Store.careful() ? '\n\nSomething on this device could not be read either, so your last changes may be missing here. If your other device has them, press Cancel and do this there.' : '')
        + `\n\nThe ${now.kind === 'damaged' ? 'damaged ' : ''}${one ? 'file' : 'files'}${now.kind === 'damaged' ? '' : ' that cannot be read'} ${one ? 'goes' : 'go'} to the bin of Google Drive, where ${one ? 'it stays' : 'they stay'} for 30 days.${Sync.keepsImages() ? '' : ` The same goes for images there that ${now.good ? 'neither the other file nor this device knows' : 'this device does not know'}.`}`)) return;
      const did = await Sync.startNew(now.files);
      if (did === 'new') UI.toast(`Done. ${now.good ? 'The app goes on with the other data file' : 'The data of this device is in Google Drive'}, and the ${one ? 'file' : 'files'} that could not be read ${one ? 'is' : 'are'} in the bin there.`);
      else if (did) well();
      else if (Sync.status().state === 'offline') UI.toast('This device is offline. Nothing was changed in Google Drive.', 'error');
    } finally { starting = false; redraw(); }
  }

  function relationsSection() {
    const rels = Store.relations();
    const conflicts = Relations.conflicts();
    const undetCount = Relations.undetermined().size;
    const table = h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Tie'), h('th', {}, 'Part'), h('th', {}, 'Source'), h('th', {}, 'Confidence'), h('th', {}, 'Note'), h('th', {}, 'Status'), h('th', {}))));
    const tb = h('tbody'); table.append(tb);
    for (const r of rels) {
      const over = r.status === 'overruled';
      const isLimit = r.part === 'min' || r.part === 'max';
      // a tie on a date with no length at all: often meant as "some time after / before", which is a limit on an end
      const nothing = !isLimit && !r.years && !r.months && !r.days && !r.min && !r.max;
      tb.append(h('tr', { class: over ? 'muted' : '' },
        h('td', {}, Relations.describeRelation(r),
          nothing ? h('div', { class: 'tie-convert' }, h('span', { class: 'muted' }, 'Says the two dates are the same. If you meant a limit: '),
            h('button', { class: 'small', title: 'Change it to: not before the other date', onclick: () => Relations.convert(r.id, 'min') }, 'make it "not before"'), ' ',
            h('button', { class: 'small', title: 'Change it to: not after the other date', onclick: () => Relations.convert(r.id, 'max') }, 'make it "not after"')) : null),
        h('td', { class: 'narrow' }, r.part === 'min' ? 'earliest' : r.part === 'max' ? 'latest' : 'the date'),
        h('td', {}, r.sourceId && Store.source(r.sourceId) ? `${Store.source(r.sourceId).title}${r.page ? ', ' + r.page : ''}` : ''),
        h('td', { class: 'narrow' }, UI.confidenceSelect(r.confidence, v => Store.updateRelation(r.id, { confidence: v })), r.confidence ? cellInput(r.reason, v => Store.updateRelation(r.id, { reason: v }), 'why') : null),
        cell(r.note, v => Store.updateRelation(r.id, { note: v })),
        h('td', { class: 'narrow' }, over ? 'overruled' : Relations.isLeftOut(r.id) ? 'left out: in a circle' : 'active'),
        h('td', { class: 'narrow' },
          h('button', { class: 'small', onclick: () => Store.updateRelation(r.id, { status: over ? 'active' : 'overruled' }) }, over ? 'Restore' : 'Overrule'), ' ',
          h('button', { class: 'small', title: 'Edit this time gap: its length, after or before, the dates it joins, its source and note', onclick: () => Relations.pick(r.to, { edit: r.id }) }, '✏️ Edit'), ' ',
          h('button', { class: 'small', title: 'Open the marker this time gap belongs to', onclick: () => { const ref = r.to.kind === 'marker' ? r.to : r.from; Editor.open(ref.kind === 'marker' ? ref.id : (Store.link(ref.id) || {}).fromId); } }, 'Marker'), ' ',
          h('button', { class: 'small danger', onclick: () => { if (confirm('Delete this time gap?')) Store.deleteRelation(r.id); } }, '✕'))));
    }
    if (!rels.length) tb.append(h('tr', {}, h('td', { colspan: 7, class: 'muted' }, 'No ties between dates yet. Open a marker and press ⛓ beside one of its dates.')));
    return h('div', { class: 'data-section' },
      h('h2', {}, `Time gaps (${rels.length})`, h('span', { class: 'spacer' }),
        conflicts.length ? h('button', { class: 'small conflict-btn', onclick: () => Relations.showConflicts() }, `⚠ ${conflicts.length} conflict${conflicts.length > 1 ? 's' : ''}`) : h('span', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } }, 'no conflicts'),
        undetCount ? h('span', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))', marginLeft: '10px' } }, `${undetCount} date${undetCount > 1 ? 's' : ''} not yet anchored`) : null),
      (() => { // the limits the app keeps by itself (relations.js lifeRels); a setting of this device
        const tick = (k, text, title) => { const cb = h('input', { type: 'checkbox', checked: Store.settings()[k] !== false }); cb.addEventListener('change', () => { Store.setSetting(k, cb.checked); Relations.solve(); Store.notify({ type: 'relations' }); }); return h('label', { title, style: { display: 'flex', gap: '6px', alignItems: 'center', margin: '2px 0' } }, cb, text); };
        return h('div', { class: 'auto-rules' }, h('div', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } }, 'Checks the app keeps by itself (they report and narrow; they never change a date you typed):'),
          tick('autoLife', 'Lifetime rule: a marker\'s facts fall between its Begins and its Ends, and whoever takes part in a fact was alive for it', 'For a person: between Born and Died. A fact type can be let off in Library → Fact types.'),
          tick('autoKin', 'A child is not born before its parent', 'From every "Parent of" tie.'),
          tick('autoNext', 'One journey after another: a journey that sets out from the place where another arrives does not set out before that arrival', 'For a traveller who makes both journeys. Not applied where the dates already say otherwise, nor there and back, where the places do not tell which came first.'));
      })(),
      h('p', { class: 'hint' }, 'Fixed gaps between dates ("Seth\'s birth = Adam\'s birth + 130 y"). Pinned dates are the anchors; everything else is computed and moves with them. A relation that is overruled stays on record but is left out of the maths.'),
      table);
  }

  // ISBN box with a Look up button: fills the empty boxes of the source from the book services.
  function isbnCell(s) {
    const inp = h('input', { type: 'text', value: s.isbn || '', placeholder: '978…', inputmode: 'numeric', style: { width: '120px' } });
    inp.addEventListener('change', () => Store.updateSource(s.id, { isbn: Isbn.clean(inp.value) }));
    const btn = h('button', { class: 'small', title: 'Fill in title, author, year and publisher from the ISBN (needs an internet connection)' }, '🔍');
    btn.addEventListener('click', async () => {
      if (!inp.value.trim()) { inp.focus(); return; }
      btn.disabled = true; btn.textContent = '…';
      try {
        const hit = await Isbn.lookup(inp.value);
        if (!hit) { UI.toast('No book found with that ISBN', 'error'); return; }
        const cur = Store.source(s.id); const patch = { isbn: hit.isbn }; const filled = [];
        for (const k of ['title', 'author', 'year', 'where']) {
          if (hit[k] && (!cur[k] || cur[k] === 'Untitled source')) { patch[k] = hit[k]; filled.push(k === 'where' ? 'publisher' : k); }
        }
        Store.updateSource(s.id, patch);
        UI.toast(filled.length ? `Filled ${filled.join(', ')} from ${hit.from}` : `Found "${hit.title}" on ${hit.from}; every box was already filled, so nothing changed`);
      } catch (e) { UI.toast(e.message, 'error'); }
      finally { btn.disabled = false; btn.textContent = '🔍'; }
    });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); btn.click(); } });
    return h('td', { class: 'narrow' }, h('div', { class: 'row', style: { gap: '4px' } }, inp, btn));
  }

  function sourcesSection() {
    const table = h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'ISBN'), h('th', {}, 'Title'), h('th', {}, 'Author'), h('th', {}, 'Year'), h('th', {}, 'Reliability'), h('th', {}, 'Where (publisher, URL, library, archive…)'), h('th', {}, 'Notes'), h('th', {}, 'Used'), h('th', {}))));
    const tb = h('tbody'); table.append(tb);
    for (const s of Store.sources()) {
      const used = Store.sourceUseCount(s.id);
      tb.append(h('tr', {},
        isbnCell(s),
        cell(s.title, v => Store.updateSource(s.id, { title: v })),
        cell(s.author, v => Store.updateSource(s.id, { author: v })),
        cell(s.year, v => Store.updateSource(s.id, { year: v }), { style: { width: '70px' } }),
        h('td', { class: 'narrow' }, UI.reliabilitySelect(s.reliability, v => Store.updateSource(s.id, { reliability: v }))),
        cell(s.where, v => Store.updateSource(s.id, { where: v }), { placeholder: 'https://… or shelf / archive reference' }),
        cell(s.notes, v => Store.updateSource(s.id, { notes: v }), { placeholder: 'reliability, edition, bias…' }),
        h('td', { class: 'narrow muted', title: 'Categories, markers, positions and ties that cite this source' }, used),
        h('td', { class: 'narrow' }, h('button', { class: 'small danger', onclick: () => { if (confirm(`Delete source "${s.title}"? It is cited in ${used} place(s); those citations will be removed.`)) Store.deleteSource(s.id); } }, '✕'))));
    }
    if (!Store.sources().length) tb.append(h('tr', {}, h('td', { colspan: 9, class: 'muted' }, 'No sources yet. Add the texts you are working from, then attach them to categories, markers, positions and ties.')));
    return h('div', { class: 'data-section' },
      h('h2', {}, 'Sources', h('span', { class: 'spacer' }), h('button', { class: 'small', onclick: () => UI.promptNewSource() }, '+ Add source')),
      h('p', { class: 'hint' }, 'The texts, documents and people your information comes from, each with a Reliability grade (how far the source can be trusted in general). For a book, type its ISBN and press 🔍 to fill in the title, author, year and publisher (needs an internet connection; empty boxes are filled, anything already typed is kept). Every fact, field and time gap can cite a source with a page, and carries its own Confidence grade, which is your judgement and is never taken from the source. The map can be filtered to a single source.'),
      table);
  }

  function photosSection() {
    const fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' } });
    const status = h('span', { class: 'muted' });
    fileInput.addEventListener('change', async () => {
      const files = [...fileInput.files]; fileInput.value = '';
      let n = 0, added = 0;
      for (const f of files) { status.textContent = `Adding ${++n} of ${files.length}…`; try { await Photos.add(f); added++; } catch (e) { UI.toast(`${f.name}: ${e.message}`, 'error'); } }
      status.textContent = ''; if (added) Room.say(`Added ${added} photo(s)`, `Added ${added} photo(s).`);
    });
    const grid = h('div', { class: 'photo-grid' });
    const list = Store.photos();
    if (!list.length) grid.append(h('div', { class: 'muted', style: { gridColumn: '1 / -1' } }, 'No images yet. Add portraits, maps, documents, scene photographs, then pick one as a portrait or add it to a marker.'));
    for (const p of list) {
      const users = Store.photoUsers(p.id).length;
      grid.append(h('div', { class: 'photo-tile', title: `${p.title}${users ? ` · used by ${users} marker(s)` : ''}`, onclick: () => Photos.edit(p.id) },
        Photos.thumbEl(p, 96), h('div', { class: 'photo-title' }, p.title || 'Untitled'),
        h('div', { class: 'muted', style: { fontSize: 'calc(10px * var(--fs))' } }, `${(p.citations || []).filter(c => c.sourceId).length} source(s)${users ? ` · ${users} marker(s)` : ''}`)));
    }
    return h('div', { class: 'data-section' },
      h('h2', {}, `Images (${list.length})`, h('span', { class: 'muted', style: { fontWeight: 400, fontSize: 'calc(12px * var(--fs))' } }, `${(Photos.totalBytes() / (1024 * 1024)).toFixed(1)} MB`), status, h('span', { class: 'spacer' }),
        h('button', { class: 'small', onclick: () => fileInput.click() }, '⬆ Add images'), fileInput),
      h('p', { class: 'hint' }, Photos.isReady()
        ? 'Click a photo to edit its title, caption, credit and sources, or to delete it. Large images are shrunk to 1600 px on the long side. Photos are stored in this browser; use "Export JSON" with photos included to back them up.'
        : 'Photo storage is still loading, or is not available in this browser.'),
      grid);
  }

  // In an app that he has started empty, what comes with the app cannot be deleted (31.13, Store.comesBack).
  const stays = r => { const no = Store.comesBack(r); if (no) UI.toast('This comes with the app. You can delete it when your own data is on the screen again.', 'error'); return no; };
  function categoriesSection() {
    const table = h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Icon'), h('th', {}, 'Name'), h('th', {}, 'Colour'), h('th', {}, 'Default kind'), h('th', {}, 'Fields (comma separated)'), h('th', {}, 'Default source'), h('th', {}, 'Usual facts'), h('th', {}, 'Markers'), h('th', {}))));
    const tb = h('tbody'); table.append(tb);
    for (const c of Store.categories()) {
      const count = Store.markers().filter(m => m.categoryId === c.id).length;
      const kindSel = UI.select(KIND_OPTS, c.defaultKind || 'pin');
      kindSel.addEventListener('change', () => Store.updateCategory(c.id, { defaultKind: kindSel.value }));
      const srcSel = UI.sourceSelect({ value: c.sourceId, onChange: v => Store.updateCategory(c.id, { sourceId: v }) });
      tb.append(h('tr', {},
        cell(c.icon, v => Store.updateCategory(c.id, { icon: v }), { style: { width: '50px' }, maxlength: 4 }),
        cell(c.name, v => Store.updateCategory(c.id, { name: v })),
        colorCell(c.color, v => Store.updateCategory(c.id, { color: v })),
        h('td', { class: 'narrow' }, kindSel),
        cell(c.fields.join(', '), v => Store.updateCategory(c.id, { fields: v.split(',').map(s => s.trim()).filter(Boolean) })),
        h('td', { class: 'narrow' }, srcSel),
        h('td', { class: 'narrow' }, h('button', { class: 'small', title: 'Which fact types this category offers first', onclick: () => pickFactTypes(c) }, `${Facts.defaultTypeIdsFor(c).length} facts…`)),
        h('td', { class: 'narrow muted' }, count),
        h('td', { class: 'narrow' }, h('button', { class: 'small danger', onclick: () => { if (!stays(c) && confirm(`Delete category "${c.name}"? Its ${count} marker(s) become uncategorised.`)) Store.deleteCategory(c.id); } }, '✕'))));
    }
    return h('div', { class: 'data-section' },
      h('h2', {}, 'Categories', h('span', { class: 'spacer' }), h('button', { class: 'small', onclick: () => { const name = prompt('Category name:'); if (name && name.trim()) Store.addCategory({ name: name.trim(), color: randomColor() }); } }, '+ Add category')),
      h('p', { class: 'hint' }, 'Categories colour the markers and suggest fields. Fields listed here are added automatically to new markers of this category; write "Born/Date, Born/Place" to get sub-fields under a field. The default source applies to every marker of the category unless the marker cites its own.'),
      table);
  }

  function linkTypesSection() {
    const table = h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Colour'), h('th', {}, 'Directed'), h('th', {}, '"From" role'), h('th', {}, '"To" role'), h('th', {}, 'Top of hierarchy'), h('th', {}, 'Ties'), h('th', {}))));
    const tb = h('tbody'); table.append(tb);
    for (const t of Store.linkTypes()) {
      const count = Store.links().filter(l => l.typeId === t.id).length;
      const dir = h('input', { type: 'checkbox', checked: t.directed, title: 'Directed: the two ends are different kinds of thing (parent and child, killer and killed, document and signatory). Drawn as an arrow, shown with → / ← in the bubble, named by the From and To labels, and stacked by "Top of hierarchy" in the Ties tab. Unticked = mutual (Spouse of, Allied with): no arrow, no hierarchy. Test: swap the two markers; if the sentence still means the same, leave it unticked.' });
      dir.addEventListener('change', () => Store.updateLinkType(t.id, { directed: dir.checked }));
      const top = UI.select([['from', '"From" side'], ['to', '"To" side']], t.topSide || 'from', { disabled: !t.directed });
      top.addEventListener('change', () => Store.updateLinkType(t.id, { topSide: top.value }));
      tb.append(h('tr', {},
        cell(t.name, v => Store.updateLinkType(t.id, { name: v })),
        colorCell(t.color, v => Store.updateLinkType(t.id, { color: v })),
        h('td', { class: 'narrow' }, dir),
        cell(t.fromLabel, v => Store.updateLinkType(t.id, { fromLabel: v }), { placeholder: 'e.g. parent' }),
        cell(t.toLabel, v => Store.updateLinkType(t.id, { toLabel: v }), { placeholder: 'e.g. child' }),
        h('td', { class: 'narrow' }, top),
        h('td', { class: 'narrow muted' }, count),
        h('td', { class: 'narrow' }, h('button', { class: 'small danger', onclick: () => { if (!stays(t) && confirm(`Delete tie type "${t.name}"? Roles that use it stop making ties (${count} tie(s) now).`)) Store.deleteLinkType(t.id); } }, '✕'))));
    }
    return h('div', { class: 'data-section' },
      h('h2', {}, 'Tie types', h('span', { class: 'spacer' }), h('button', { class: 'small', onclick: () => { const name = prompt('Tie type name (e.g. "Parent of", "Works for", "Phoned"):'); if (name && name.trim()) Store.addLinkType({ name: name.trim(), color: randomColor(), directed: confirm('Is this link directed (one-way, like "Parent of")?\nOK = directed, Cancel = mutual (like "Spouse of").') }); } }, '+ Add tie type')),
      h('p', { class: 'hint' }, 'Directed ties draw as arrows and can be laid out as a hierarchy. "Top of hierarchy" says which end sits above the other: for "Parent of" the From side (parent) is on top; for "Member of" the To side (the organisation) is on top.'),
      table);
  }

  // ---------- fact types ----------
  function factTypesSection() {
    const table = h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Date'), h('th', {}, 'Place'), h('th', {}, 'Roles → ties'), h('th', {}, 'Implies'), h('th', {}, 'Details'), h('th', {}, 'Used'), h('th', {}))));
    const tb = h('tbody'); table.append(tb);
    const used = new Map();
    Store.markers().forEach(m => m.facts.forEach(f => used.set(f.typeId, (used.get(f.typeId) || 0) + 1)));
    for (const t of Store.factTypes().slice().sort((a, b) => a.name.localeCompare(b.name))) {
      const roles = t.roles.map(r => { const lt = Store.linkType(r.tieTypeId); return `${r.name} → ${lt ? lt.name : '(no tie)'}` + (r.mirror === false ? ' (not shown on theirs)' : ` (theirs: ${r.mirrorWord || Facts.defaultMirrorWord(t, r)})`) + (r.goes ? ' (they go there too)' : '') + (r.rules && r.rules.length ? ` (${r.rules.length} date rule${r.rules.length > 1 ? 's' : ''})` : ''); }).join(', ');
      const implies = [t.begins ? 'begins' : null, t.ends ? 'ends' : null, t.journey ? 'a journey' : null, t.toMembers ? 'applies to its members' : null, t.placeFrom ? 'place from ' + ((t.roles.find(r => r.id === t.placeFrom) || {}).name || '?') : null].filter(Boolean).join(', ');
      tb.append(h('tr', {},
        h('td', {}, t.name),
        h('td', { class: 'narrow' }, t.hasDate === false ? 'none' : (t.hasEnd ? 'from / until' : 'single')),
        h('td', { class: 'narrow' }, t.place),
        h('td', {}, roles || h('span', { class: 'muted' }, '—')),
        h('td', {}, implies || h('span', { class: 'muted' }, '—')),
        h('td', {}, (t.details || []).join(', ')),
        h('td', { class: 'narrow muted' }, used.get(t.id) || 0),
        h('td', { class: 'narrow' },
          h('button', { class: 'small', onclick: () => editFactType(t.id) }, '✏️'), ' ',
          h('button', { class: 'small danger', title: 'Delete (facts of this type become plain Notes)', onclick: () => { if (!stays(t) && confirm(`Delete fact type "${t.name}"? ${used.get(t.id) || 0} fact(s) of this type become plain Notes.`)) Store.deleteFactType(t.id); } }, '✕'))));
    }
    return h('div', { class: 'data-section' },
      h('h2', {}, 'Fact types', h('span', { class: 'spacer' }), h('button', { class: 'small', onclick: () => editFactType(null) }, '+ Add fact type')),
      h('p', { class: 'hint' }, 'What kinds of facts a marker can have, and what each kind means: whether it has a date (or a from/until span), what sort of place it can carry, which roles it names (each role makes a tie of the chosen type), and whether it begins or ends the marker. Each role also says how the fact reads on the other marker ("theirs: Killed" makes Cain show "Died · Killed: Abel"), and whether it is shown there at all.'),
      table);
  }

  // Modal editor for one fact type. cb(type|null) runs when it closes.
  function editFactType(id, cb) {
    const existing = id ? Store.factType(id) : null;
    const t = existing ? JSON.parse(JSON.stringify(existing)) : { name: '', hasDate: true, hasEnd: false, place: 'any', roles: [], begins: false, ends: false, details: [], placeFrom: null };
    const name = h('input', { type: 'text', value: t.name, placeholder: 'e.g. Reigned, Baptised, Exiled' });
    const hasDate = h('input', { type: 'checkbox', checked: t.hasDate !== false });
    const hasEnd = h('input', { type: 'checkbox', checked: !!t.hasEnd });
    const place = UI.select([['any', 'any (point, outline, or another marker)'], ['point', 'a point or another marker'], ['area', 'an area outline or another marker'], ['route', 'a route or another marker'], ['none', 'no place']], t.place);
    const begins = h('input', { type: 'checkbox', checked: !!t.begins });
    const ends = h('input', { type: 'checkbox', checked: !!t.ends });
    const journey = h('input', { type: 'checkbox', checked: !!t.journey });
    const toMembers = h('input', { type: 'checkbox', checked: !!t.toMembers });
    const outside = h('input', { type: 'checkbox', checked: t.outside != null ? !!t.outside : t.id === 'ft_named' });
    const details = h('input', { type: 'text', value: (t.details || []).join(', '), placeholder: 'e.g. Cause, Outcome, Age' });
    const rolesHost = h('div');
    const placeFrom = h('select');
    function renderRoles() {
      rolesHost.innerHTML = '';
      t.roles.forEach((r, i) => {
        const nm = h('input', { type: 'text', value: r.name, placeholder: 'role, e.g. Father' }); nm.addEventListener('input', () => { r.name = nm.value; renderPlaceFrom(); });
        const tie = UI.select([['', '— no tie —'], ...Store.linkTypes().map(x => [x.id, x.name]), ['__new', '+ New tie type…']], r.tieTypeId || '');
        tie.addEventListener('change', () => {
          if (tie.value === '__new') { const n = prompt('Tie type name (e.g. "Parent of"):'); if (n && n.trim()) { const lt = Store.addLinkType({ name: n.trim(), color: randomColor(), directed: confirm('Is this tie directed (one-way, like "Parent of")?\nOK = directed, Cancel = mutual (like "Spouse of").') }); r.tieTypeId = lt.id; } renderRoles(); return; }
          r.tieTypeId = tie.value || null;
        });
        const dir = UI.select([['other-to-this', 'the other marker → this marker (Father: Adam → Seth)'], ['this-to-other', 'this marker → the other marker (Child: Adam → Seth)']], r.direction || 'this-to-other');
        dir.addEventListener('change', () => { r.direction = dir.value; });
        const word = h('input', { type: 'text', value: r.mirrorWord || '', placeholder: Facts.defaultMirrorWord(Object.assign({ id: existing ? existing.id : '' }, t, { name: name.value.trim() || t.name || 'Fact' }), r),
          title: 'The word used on the other marker, e.g. "Killed" so that Cain reads "Died · Killed: Abel". Three forms separated by slashes are chosen by the sex of the marker the fact is on: "Son/Daughter/Child".' });
        word.addEventListener('input', () => { r.mirrorWord = word.value; });
        const show = h('input', { type: 'checkbox', checked: r.mirror !== false });
        show.addEventListener('change', () => { r.mirror = show.checked; });
        const goes = h('input', { type: 'checkbox', checked: !!r.goes });
        goes.addEventListener('change', () => { r.goes = goes.checked; });
        // 27.1: date rules of the user's own making, kept by the app for every fact of this type (Relations.roleRels)
        const rulesBox = h('div', { class: 'role-rules' });
        const drawRules = () => {
          rulesBox.innerHTML = '';
          const two = hasEnd.checked;
          rulesBox.append(h('div', { class: 'role-rules-head', title: 'A date rule is kept by the app for every fact of this type, with no tie to enter: whenever a marker is put in this role, the rule holds between this fact\'s date and that marker\'s Begins or Ends. Change or remove a rule here and every fact follows at once. One fact can be let off in its marker.' }, 'Date rules for this role'));
          (r.rules || []).forEach((u, k) => {
            const len = [Math.abs(u.years || 0), Math.abs(u.months || 0), Math.abs(u.days || 0)];
            const says = h('div', { class: 'hint role-rule-says' });
            const say = () => { says.textContent = 'Reads as: ' + Relations.ruleText(u, hasEnd.checked) + '.' + (u.at === 'until' && !hasEnd.checked ? ' Not used: this fact type has no until date.' : ''); };
            const at = UI.select(two ? [['from', 'From'], ['until', 'Until']] : u.at === 'until' ? [['from', 'Its date'], ['until', 'Until (none on this fact type)']] : [['from', 'Its date']], u.at, { 'aria-label': 'Which date of this fact' });
            at.addEventListener('change', () => { u.at = at.value; say(); });
            const part = UI.select([['min', 'is not before'], ['max', 'is not after']], u.part, { 'aria-label': 'Not before or not after' });
            part.addEventListener('change', () => { u.part = part.value; say(); });
            const dirSel = UI.select([['after', 'after'], ['before', 'before']], (u.years || u.months || u.days) < 0 ? 'before' : 'after', { 'aria-label': 'After or before', title: 'Used only when a length is given' });
            const put = () => { const s = dirSel.value === 'before' ? -1 : 1; u.years = s * len[0] || 0; u.months = s * len[1] || 0; u.days = s * len[2] || 0; say(); };
            dirSel.addEventListener('change', put);
            const num = (j, label) => { const el = h('input', { type: 'number', min: 0, inputmode: 'numeric', class: 'tie-num', value: len[j] || '', 'aria-label': label, title: label + ' (leave all three empty for no length)' }); el.addEventListener('input', () => { len[j] = Math.max(0, Math.trunc(+el.value) || 0); put(); }); return el; };
            const of = UI.select([['begins', 'the Begins'], ['ends', 'the Ends']], u.of, { 'aria-label': 'Begins or Ends', title: 'The Begins of a marker is its fact of a type ticked "begins the marker" (Born, Founded); its Ends is its fact of a type ticked "ends the marker" (Died, Destroyed).' });
            of.addEventListener('change', () => { u.of = of.value; say(); });
            say();
            rulesBox.append(h('div', { class: 'role-rule' }, at, part,
              h('span', { class: 'tie-len' }, num(0, 'years'), h('span', { class: 'muted' }, 'y'), num(1, 'months'), h('span', { class: 'muted' }, 'm'), num(2, 'days'), h('span', { class: 'muted' }, 'd')),
              dirSel, of, h('span', { class: 'role-rule-who' }, 'of whoever is in this role'),
              h('button', { class: 'small narrow', title: 'Remove this date rule', onclick: () => { r.rules.splice(k, 1); drawRules(); } }, '✕')), says);
          });
          rulesBox.append(h('button', { class: 'small', title: 'For example: "Its date is not after 1 year after the Ends of whoever is in this role" on Born → Father closes every birth at the father\'s death.', onclick: () => { (r.rules = r.rules || []).push({ id: Store.uid(), at: 'from', part: 'max', years: 0, months: 0, days: 0, of: 'ends' }); drawRules(); } }, '+ Add date rule'));
          if ((r.rules || []).length) rulesBox.append(h('div', { class: 'hint' }, 'The app keeps these for every fact of this type; you enter no tie. A marker with no Begins or Ends fact (no Died, say) makes the rule wait. To let one fact off, tick "does not follow its type\'s date rules" on that fact in its marker.'));
        };
        drawRules();
        rolesHost.append(h('div', { class: 'card' },
          h('div', { class: 'ed-row' }, nm, tie, h('button', { class: 'small narrow', title: 'Remove role', onclick: () => { t.roles.splice(i, 1); renderRoles(); renderPlaceFrom(); } }, '✕')),
          h('div', { class: 'ed-row' }, h('label', { class: 'field' }, 'Tie direction', dir)),
          h('div', { class: 'ed-row' }, h('label', { class: 'field' }, 'On their marker as', word), h('label', { style: { alignSelf: 'end', whiteSpace: 'nowrap' } }, show, ' show on their marker')),
          h('label', { title: 'For a fact that has a place: everyone named in this role is put at that place too, over the fact\'s dates. One fact then moves the whole party, with one date and one source. Example: a "Moved to" fact on Terah with the role "Took with him" naming Abram, Sarai and Lot.' }, goes, ' they go there too (the fact\'s place and dates apply to them as well)'),
          rulesBox));
      });
      rolesHost.append(h('button', { class: 'small', onclick: () => { t.roles.push({ id: Store.uid(), name: '', tieTypeId: null, direction: 'this-to-other' }); renderRoles(); renderPlaceFrom(); } }, '+ Add role'));
    }
    function renderPlaceFrom() {
      placeFrom.innerHTML = '';
      placeFrom.append(h('option', { value: '' }, '— the fact has its own place —'));
      t.roles.forEach(r => placeFrom.append(h('option', { value: r.id, selected: r.id === t.placeFrom }, `the ${r.name || 'role'}'s location`)));
    }
    renderRoles(); renderPlaceFrom();
    hasEnd.addEventListener('change', renderRoles); // a date rule offers From / Until only on a from / until fact type
    const save = () => {
      if (!name.value.trim()) { UI.toast('Give the fact type a name', 'error'); return; }
      const data = { name: name.value.trim(), hasDate: hasDate.checked, hasEnd: hasEnd.checked, place: place.value, begins: begins.checked, ends: ends.checked,
        details: details.value.split(',').map(s => s.trim()).filter(Boolean), roles: t.roles.filter(r => r.name.trim()), placeFrom: placeFrom.value || null, journey: journey.checked, outside: outside.checked, toMembers: toMembers.checked };
      const saved = existing ? Store.updateFactType(existing.id, data) : Store.addFactType(data);
      m.close(); cb && cb(saved);
    };
    const body = h('div', {},
      h('label', { class: 'field' }, 'Name', name),
      h('div', { class: 'ed-row' },
        h('label', {}, hasDate, ' has a date'), h('label', {}, hasEnd, ' has an end date (from / until)'),
        h('label', {}, begins, ' begins the marker'), h('label', {}, ends, ' ends the marker')),
      h('label', { class: 'field' }, 'Place', place),
      h('label', { class: 'field' }, 'Or take the place from a role', placeFrom),
      h('div', { class: 'ed-row' }, h('label', { title: 'A fact of this type gets two more boxes, "Starts at" and "Ends at", each choosing a marker. Whoever travels (the marker the fact is on when it is a pin, and everyone in a role ticked "they go there too") is then at the start place before the fact, at the place of the fact during it, and stays at the end place after it. No arrival fact and no tie are needed.' },
        journey, ' a journey: has a start place, an end place and places along the way ("Starts at", "Places along the way" and "Ends at" on the fact)')),
      h('div', { class: 'ed-row' }, h('label', { title: 'The app keeps a marker\'s facts between its Begins and its Ends by itself (the lifetime rule, Library → Time gaps). Tick this for a kind of fact that can be dated outside that, such as a name given after death.' },
        outside, ' may fall outside the lifetime of its marker (the lifetime rule leaves it alone)')),
      h('div', { class: 'ed-row' }, h('label', { title: 'For a fact entered on a group: a marker that others are a member of (a tie of the type "Member of"). A fact of this type on the group is then a fact of everyone who is a member on its date: it shows in their information as coming from the group, and when this fact type begins or ends the marker it begins or ends each member too, unless they have such a fact of their own. The "Except" box on the fact names the members it does not apply to.' },
        toMembers, ' applies to its members: a fact of this type on a group is a fact of every member at that date (the "Except" box on the fact leaves members out)')),
      h('div', { class: 'field' }, 'Roles (who else is involved; each makes a tie)', rolesHost),
      h('label', { class: 'field' }, 'Detail fields (comma separated)', details),
      h('div', { class: 'row', style: { marginTop: '10px' } }, h('button', { class: 'primary', onclick: save }, existing ? 'Save' : 'Create'), h('button', { onclick: () => { m.close(); cb && cb(null); } }, 'Cancel')));
    const m = UI.modal({ title: existing ? 'Fact type: ' + existing.name : 'New fact type', body, width: '720px' });
    setTimeout(() => name.focus(), 50);
  }

  // Choose which fact types a category offers first.
  function pickFactTypes(c) {
    const current = new Set(Facts.defaultTypeIdsFor(c));
    const boxes = Store.factTypes().slice().sort((a, b) => a.name.localeCompare(b.name)).map(t => { const cb = h('input', { type: 'checkbox', checked: current.has(t.id) }); return { t, cb, el: h('label', { style: { display: 'block', padding: '3px 0' } }, cb, ' ', t.name) }; });
    const body = h('div', {}, h('p', { class: 'hint' }, `Facts offered first when editing a ${c.name}. All other fact types stay available under "All fact types".`),
      ...boxes.map(b => b.el),
      h('div', { class: 'row', style: { marginTop: '10px' } }, h('button', { class: 'primary', onclick: () => { Store.updateCategory(c.id, { factTypeIds: boxes.filter(b => b.cb.checked).map(b => b.t.id) }); m.close(); } }, 'Save'), h('button', { onclick: () => m.close() }, 'Cancel')));
    const m = UI.modal({ title: `Usual facts for ${c.name}`, body, width: '480px' });
  }

  function markersSection() {
    const q = search.toLowerCase();
    const all = Store.markers().filter(m => !q || Store.matchesName(m, q) || (Store.category(m.categoryId)?.name || '').toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
    const shown = all.slice(0, 500);
    const searchBox = h('input', { type: 'search', placeholder: 'Filter…', value: search, style: { width: '220px' } });
    searchBox.addEventListener('input', () => { search = searchBox.value; const pos = searchBox.selectionStart; render(); const nb = host.querySelector('input[type=search]'); nb.focus(); nb.setSelectionRange(pos, pos); });
    const table = h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, 'Name'), h('th', {}, 'Category'), h('th', {}, 'Shape'), h('th', {}, 'Begins'), h('th', {}, 'Ends'), h('th', {}, 'Facts'), h('th', {}, 'Ties'), h('th', {}))));
    const tb = h('tbody'); table.append(tb);
    for (const m of shown) {
      tb.append(h('tr', {},
        h('td', { class: 'narrow' }, h('span', { class: 'swatch sm', style: { background: Store.displayColor(m) } }, Store.displayIcon(m))),
        h('td', {}, h('a', { class: 'mlink', style: { color: 'var(--accent)', cursor: 'pointer' }, onclick: () => Editor.open(m.id) }, Store.displayName(m)), Relations.markerConflicts(m.id) ? h('span', { class: 'rel-badge conflict', title: 'A date of this marker is in conflict: press ⚠ in the top bar' }, ' ⚠') : null,
          Store.otherNamesShown(m).length ? h('div', { class: 'muted', style: { fontSize: 'calc(11px * var(--fs))' } }, 'also ' + Store.otherNamesShown(m).join(', ')) : null),
        h('td', {}, Store.category(m.categoryId)?.name || h('span', { class: 'muted' }, '—')),
        h('td', {}, { pin: 'Point', area: 'Area', path: 'Route' }[m.kind] || m.kind),
        h('td', {}, m.start ? `${m.startWhen || Dates.formatInput(m.start)}${m.startLabel ? ' (' + m.startLabel + ')' : ''}` : ''),
        h('td', {}, m.end ? `${m.endWhen || Dates.formatInput(m.end)}${m.endLabel ? ' (' + m.endLabel + ')' : ''}` : ''),
        h('td', { class: 'narrow muted' }, m.facts.length),
        h('td', { class: 'narrow muted' }, Store.linksOf(m.id).length),
        h('td', { class: 'narrow' },
          h('button', { class: 'small', onclick: () => Editor.open(m.id), title: 'Edit' }, '✏️'), ' ',
          h('button', { class: 'small', onclick: () => { App.showTab('map'); MapView.locate(m.id); }, title: 'Show on map' }, '🗺️'), ' ',
          h('button', { class: 'small danger', onclick: () => { if (confirm(`Delete "${m.name}" and its ties?`)) Store.deleteMarker(m.id); }, title: 'Delete' }, '✕'))));
    }
    return h('div', { class: 'data-section' },
      h('h2', {}, `Markers (${all.length})`, h('span', { class: 'spacer' }), searchBox, h('button', { class: 'small primary', onclick: () => App.newMarker() }, '+ New marker')),
      table,
      all.length > shown.length ? h('p', { class: 'hint' }, `Showing the first ${shown.length}. Use the filter to find others.`) : null);
  }

  // ---------- problems log ----------
  let otherLogs = null; // the logs of the other devices, once loaded from Drive
  function logSection() {
    const dev = Log.device();
    const copy = (text, what) => {
      const ok = () => UI.toast(what + ' copied. Paste it into a message.');
      const old = () => { const ta = h('textarea', { style: { position: 'fixed', top: '0', opacity: '0' } }, text); document.body.append(ta); ta.select(); try { document.execCommand('copy'); ok(); } catch (e) { UI.toast('Could not copy. Use Save as a file.', 'error'); } ta.remove(); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, old); else old();
    };
    const block = (title, text, fileName) => h('div', { class: 'log-block' },
      h('div', { class: 'backup-row' }, h('strong', {}, title), h('span', { class: 'spacer' }),
        h('button', { class: 'small', onclick: () => copy(text, 'Log') }, '📋 Copy'),
        h('button', { class: 'small', onclick: () => UI.download(fileName, text) }, '⬇ Save as a file')),
      h('pre', { class: 'log-view' }, text));
    const name = h('input', { type: 'text', value: dev.name, style: { maxWidth: 'calc(320px * var(--fs))' }, title: 'A name for this device, shown at the top of its log' });
    name.addEventListener('change', () => { Log.renameDevice(name.value); render(); });
    const loadBtn = h('button', { disabled: !Sync.enabled(), title: Sync.enabled() ? 'Each device puts a copy of its log in the Drive folder when it syncs' : 'Sign in to sync first', onclick: async () => {
      loadBtn.disabled = true; loadBtn.textContent = 'Loading…';
      try { otherLogs = await Sync.otherLogs(); render(); } catch (e) { UI.toast('Could not load the logs: ' + e.message, 'error'); loadBtn.disabled = false; loadBtn.textContent = '⬇ Load the logs of my other devices'; }
    } }, otherLogs ? '⟳ Load them again' : '⬇ Load the logs of my other devices');
    const end = Log.lastEnd();
    return h('div', { class: 'data-section' },
      h('h2', {}, 'Problems log'),
      h('p', { class: 'hint' }, 'A record each device keeps of how the app has been running: when it was opened, put in the background and brought back, how the session before ended, every error, and every sync. It holds none of your markers, facts or sources. When something goes wrong, the lines around that time say what happened. Each device puts a copy of its log in your Drive folder when it syncs, so the tablet\'s log can be read here on the PC.'),
      h('div', { class: 'backup-row' }, h('span', { class: 'muted' }, 'This device is called'), name),
      h('p', { class: /STOPPED/.test(end) ? 'log-bad' : 'muted' }, 'The session before this one ', end.replace(/^This is.*$/, '') || 'was the first the log has seen.'),
      block(`This device: ${dev.name}`, Log.text(), `chronomap-log-${Dates.iso(Dates.today())}.txt`),
      h('div', { class: 'backup-row' }, h('button', { class: 'small', onclick: () => { if (confirm('Clear this device\'s log?')) { Log.clear(); render(); } } }, 'Clear this log')),
      h('h2', { style: { marginTop: '22px' } }, 'Other devices'),
      h('div', { class: 'backup-row' }, loadBtn),
      otherLogs ? (otherLogs.length ? h('div', {}, ...otherLogs.map(d => block(`${d.device ? d.device.name : 'Unknown device'}`, Log.textOf(d), `chronomap-log-${(d.device && d.device.name || 'device').replace(/[^a-z0-9]+/gi, '-')}.txt`)))
        : h('p', { class: 'muted' }, 'No other device has put a log in Drive yet. A device does so the next time it syncs after this version has reached it.')) : null);
  }

  function backupSection() {
    const version = h('p', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } }, `Chrono Map version ${window.ChronoVersion || 'unknown'} · every device should show the same version after a reload`);
    // what this screen reports, so a size problem on one device can be described exactly
    const screenLine = h('p', { class: 'muted', style: { fontSize: 'calc(12px * var(--fs))' } }, `This screen: ${window.innerWidth} × ${window.innerHeight}, pixel ratio ${(+window.devicePixelRatio || 1).toFixed(2)}, size ${Math.round(App.size() * 100)}%, E-ink mode ${App.isEink() ? 'on' : 'off'}`);
    const mode = UI.select([['merge', 'Merge into current data (update matching ids)'], ['replace', 'Replace everything']], 'merge');
    const file = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
    const lostToo = () => (Editor.unsaved() ? ` It would also lose ${Editor.unsaved()}.` : ''); // (31.8)
    file.addEventListener('change', () => {
      const f = file.files[0]; if (!f) return;
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const parsed = JSON.parse(reader.result), half = parsed && parsed.notRead && Store.readFile(reader.result).rest; // (31.13)
          const ask = (half ? 'One of the two copies in this file cannot be read by this version of the app, and is left out. ' : '')
            + (mode.value === 'replace' ? 'Replace ALL current data with the file? This cannot be undone.' + lostToo()
              : Editor.unsaved() ? `Importing now would lose ${Editor.unsaved()}. Import anyway?` : half ? 'Import the other one?' : '');
          if (ask && !confirm(ask)) return;
          const r = Store.importJSON(reader.result, mode.value);
          const n = await Photos.importAll(parsed.photoData);
          const did = `Imported ${r.markers} markers, ${r.links} ties and ${n} photo(s)`, sent = (parsed.photoData || []).length;
          Room.say(did, did + '.');
          if (n < sent) UI.toast(`${sent - n} photo(s) from the file could not be stored on this device`, 'error');
        } catch (e) { UI.toast('Import failed: ' + e.message, 'error'); }
        finally { file.value = ''; } // (so that the same file can be chosen again)
      };
      reader.readAsText(f);
    });
    // "Clear everything" and "Load sample data": what is gone then, and where (31.14).
    const everywhere = () => Store.clearsAll() && !(Store.settings().startedEmpty > 0);
    const where = () => {
      const s = Store.settings(), drive = 'Google Drive' + (s.driveUser ? ` (${s.driveUser})` : '');
      if (unreadThere() && Store.joined() && !(s.startedEmpty > 0)) return `The app could not read the data file in ${drive} at its last try. So do not count on anything coming back from there${onlyCopy() ? ': what is on this device may be the only good copy of your data' : ''}. `
        + (everywhere() ? 'This counts on this device at once, and in Google Drive and on your other devices as soon as the app can sync again.' : 'This counts only on this device, because it is signed out.');
      return s.startedEmpty > 0 ? 'This counts only for what you have entered since you started with an empty app' + (Store.clearsAll() ? `, here, in ${drive} and on your other devices` : '') + '. Your own data, which is not on the screen now, is not touched.'
        : everywhere() ? `This device syncs, so this counts everywhere: on this device, in ${drive} and, at their next sync, on your other devices. To clear only this device, press Cancel and sign out first (Library → Sync → Sign out).`
        : Store.joined() ? `This counts only on this device, because it is signed out. What is in ${drive} and on your other devices stays as it is, and comes back here when you sign in. What you entered here since the last sync is not there: that is gone for good.`
        : 'This counts only on this device. What you entered here has not been synced, so it is not in Google Drive: that is gone for good.';
    };
    const clear = () => {
      if (!confirm('Clear everything?\n\nThis deletes all markers with their facts, time gaps, sources and images, and the categories, fact types and tie types you made yourself. Those that come with the app are there again as at the very first start, also the ones you have changed or deleted.'
        + (Store.asides().length ? ' The data that could not be read (below, on this page) stays.' : '') + '\n\n' + where() + lostToo())) return;
      if (confirm((everywhere() ? 'Really delete everything, in Google Drive and on your other devices too?' : Store.settings().startedEmpty > 0 ? 'Really delete it?' : 'Really delete everything on this device?') + (onlyCopy() ? ' It may be the only good copy of your data: export it first.' : ' Export first if unsure.'))) Store.clearAll();
    };
    const sample = () => {
      if (!Store.clearsAll() && !confirm('Load the sample data?\n\nIt takes the place of everything on this device (export first if you want to keep it).\n\n' + where() + lostToo())) return;
      if (!Store.resetToSample()) { render(); UI.toast('Not while this device syncs: sign out first (Library → Sync → Sign out).', 'error'); }
    };
    const noSample = Store.clearsAll(); // (the sample data never takes the place of what is in Google Drive)
    const withPhotos = h('input', { type: 'checkbox', checked: true });
    const exportBtn = h('button', { class: 'primary', onclick: async () => { exportBtn.disabled = true; await exportFile(withPhotos.checked); exportBtn.disabled = false; } }, '⬇ Export JSON');
    roomShown = roomNow();
    const room = Store.room(), photos = (Photos.totalBytes() / (1024 * 1024)).toFixed(1) + ' MB of photos';
    const saved = room.notice === 'unread' && room.kept === 'window' ? 'What you changed just now is not saved, and what you changed before that is not on the screen: the notice at the top says what to do. A file exported now holds only what is on the screen.'
      : room.notice === 'unread' ? 'Your last changes are in a spare store on this device that did not answer when the app opened. They are not on the screen, and a file exported now does not hold them: open the app again first.'
      : room.kept === 'here' ? `Everything is saved automatically in this browser (${Room.kb(room.used)} of data, ${Room.percent()}% of the room there is for it, plus ${photos}).`
      : `Your data (${Room.kb(room.used)}, plus ${photos}) no longer fits in the usual place in this browser: see "Room for your data" below.`;
    return h('div', { class: 'data-section' },
      h('h2', {}, 'Backup & restore'),
      version, screenLine,
      h('p', { class: 'hint' }, `${saved} Export a JSON file regularly to keep a copy, move between computers, or share a dataset.`),
      h('div', { class: 'backup-row' },
        exportBtn, h('label', { style: { display: 'flex', gap: '4px', alignItems: 'center' } }, withPhotos, ' include photos'),
        h('button', { onclick: () => file.click() }, '⬆ Import JSON'), mode, file,
        h('span', { class: 'spacer' }),
        noSample || Store.settings().startedEmpty > 0 ? null : h('button', { onclick: sample }, 'Load sample data'),
        h('button', { class: 'danger', onclick: clear }, 'Clear everything')),
      h('p', { class: 'hint' }, Store.settings().startedEmpty > 0 ? 'As long as your own data is not on the screen, what you import keeps the dates that it has in the file. What is newer in Google Drive, or in the data below, then counts when that comes back.' : 'An import counts as a change made now. With sync on, everything the file holds also replaces the same items on your other devices at the next sync, even where they were changed after the file was made.' + (Store.asides().length ? ' The same goes for the data below, when you read that again.' : '') + (noSample ? ' The sample data can be loaded only while this device does not sync (sign out under Library → Sync).' : '')),
      Store.asides().length ? asideSection() : null,
      Room.matters() ? h('div', {}, h('h2', { style: { marginTop: '22px' } }, 'Room for your data'), Room.info()) : null);
  }
  // Data that could not be read at a start, and was put aside so that nothing is lost (31.13).
  function asideSection() {
    const work = async (btn, what) => { btn.disabled = true; try { await what(); } catch (e) { UI.toast('That did not work: ' + e.message, 'error'); } btn.disabled = false; };
    async function toFile(a) {
      const t = await Store.asideTexts(a.at);
      UI.toast((await Rescue.toFile(Object.assign({ why: a.why, begun: a.begun }, t), { version: a.version, at: a.at })).says);
    }
    async function tryAgain(a) {
      const t = await Store.asideTexts(a.at);
      let got; try { got = Store.readAgain(t); } catch (e) { UI.toast('This version of the app cannot read it either. It stays here.', 'error'); return; }
      const { doc, rest } = got, { markers, last } = Store.summary(doc), nothing = Store.settings().sampleUntouched; // (nothing of his is on the screen)
      const here = Store.staysHere(doc), all = here.markers + here.rest, few = [here.markers ? `${here.markers} marker${here.markers === 1 ? '' : 's'}` : '', here.rest ? `${here.rest} other entr${here.rest === 1 ? 'y' : 'ies'} (sources, time gaps, images, categories or types)` : ''].filter(Boolean).join(' and ');
      const stay = all ? ` For ${few} that is the one here, because you changed, imported or deleted it after that. If you want ${all === 1 ? 'that one' : 'those'} from this data instead: press Cancel, save this data as a file, and import that file.` : '';
      const unsure = a.begun ? ` The app could not open with this once${a.version === window.ChronoVersion ? ', and this is still the same version of it' : ''}. Whether it can now shows only at the next start` + (nothing ? '.' : ', so your data as it is now is saved in your downloads first: if the app does not open then, go on with that file.') : '';
      if (!confirm(`${rest ? 'One of the two copies in it can be read now, the other one still cannot and stays here' : 'It can be read now'}. It holds ${markers} marker${markers === 1 ? '' : 's'}${last ? `; the last change in it is from ${new Date(last).toLocaleString()}` : ''}.\n\nJoin it with your data? This works like a sync: where both have the same marker, source and so on, the one that was changed last is kept.${stay}${unsure}`)) return;
      if (a.begun && !nothing && !await exportFile(true)) return;
      Store.takeIn(doc, a); Sync.schedule(3000);
      const safe = await Store.onDisk(); if (safe) await Store.removeAside(a.at, rest, last);
      Room.say('Joined with your data', 'Joined with your data.'); render();
      if (!safe) UI.toast('It also stays here: a second copy of your data could not be made now. Try again later.');
    }
    return h('div', {}, h('h2', { style: { marginTop: '22px' } }, 'Data that could not be read'),
      h('p', { class: 'hint' }, 'The app could not read this at a start, or did not open with it, and put it aside, so that nothing is lost. After an update of the app, let it try again. As long as it is here, its images stay on this device too.'),
      Store.asides().map(a => h('div', { class: 'backup-row', style: { marginBottom: '8px' } },
        h('span', {}, `Put aside on ${new Date(a.at).toLocaleString()} (${Room.kb(a.size)})${Store.damaged(a) ? '. It is damaged or cut off: an update of the app will hardly help, but with the file somebody may repair it.' : ''}`),
        h('button', { onclick: e => work(e.target, () => tryAgain(a)) }, 'Try to read it again'),
        h('button', { onclick: e => work(e.target, () => toFile(a)) }, '⬇ Save as a file'),
        h('button', { class: 'danger', onclick: e => work(e.target, async () => { if (!confirm('Remove this data from this device for good? The app could not ' + (a.begun ? 'open with' : 'read') + ' it. Save it as a file first if you are not sure.')) return; await Store.removeAside(a.at); render(); }) }, 'Remove it'))));
  }
  // Everything in one file; the Export button of the notice about a full storage (room.js) uses it too.
  async function exportFile(withPhotos) {
    try {
      const data = JSON.parse(Store.exportJSON());
      const bad = [];
      if (withPhotos) data.photoData = await Photos.exportAll(false, bad);
      UI.download(`chronomap-${Dates.iso(Dates.today())}.json`, JSON.stringify(data, null, 1));
      if (bad.length) UI.toast(`${bad.length} image${bad.length === 1 ? '' : 's'} on this device cannot be read and ${bad.length === 1 ? 'is' : 'are'} not in the file`, 'error');
      return true;
    } catch (e) { UI.toast('Export failed: ' + e.message, 'error'); return false; }
  }

  function randomColor() { const hues = [0, 30, 60, 120, 180, 210, 260, 300]; return hslToHex(hues[Math.floor(Math.random() * hues.length)], 65, 55); }
  function hslToHex(hh, s, l) {
    s /= 100; l /= 100;
    const k = n => (n + hh / 30) % 12, a = s * Math.min(l, 1 - l);
    const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return '#' + [f(0), f(8), f(4)].map(x => Math.round(255 * x).toString(16).padStart(2, '0')).join('');
  }

  return { init, show, editFactType, pickFactTypes, setSub, exportFile };
})();
