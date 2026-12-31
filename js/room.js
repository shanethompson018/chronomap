/* Room in the storage (31.5): the notice above the tabs when the data comes close to what the browser has room for, or
 * no longer fits; what he can do about it (a dialog, and in Library → Backup); and `say`, for every message that
 * something was saved: it is shown only when that is true. Where data that does not fit goes is in store.js ("where it
 * is stored"). The notice stands above the top bar and the full-screen editor begins below it (css: --bar-h), so that
 * it is seen while a marker is being edited too. The same place says so when a data file in Google Drive cannot be read, so
 * that nothing is synced (31.15, js/sync.js `held`). */
window.Room = (() => {
  const { h } = UI;
  const STEPS = [80, 90, 95];             // per cent full: he is told at the first, and again at each of the others
  const SEEN_KEY = 'chronomap.roomSeen';  // the step at which he last put the notice away (kept on this device)
  let bar = null, drawn = '', trouble = false, putAway = ''; // (`putAway`: the kind of file in Drive that cannot be read about which he has pressed OK, until the app is opened again)

  const kb = n => `${Math.round(n / 1024).toLocaleString()} KB`;
  const percent = (r = Store.room()) => Math.floor(r.used / r.max * 100);
  const seen = () => { try { return +localStorage.getItem(SEEN_KEY) || 0; } catch (e) { return 0; } };
  const setSeen = v => { try { if (v) localStorage.setItem(SEEN_KEY, String(v)); else localStorage.removeItem(SEEN_KEY); } catch (e) { /* it only comes back sooner */ } };

  // ---------- the notice ----------
  function paint() {
    const r = Store.room(), full = percent(r), step = STEPS.filter(s => full >= s).pop() || 0, aside = Store.asides().length > 0;
    if (!bar || (r.busy && r.kept === 'here')) return; // (a save on its way to the spare store: where it went is told next)
    if (r.kept !== 'here') trouble = true;
    else if (trouble) { trouble = false; if (!r.notice) UI.toast('There is room again. Everything you saved is kept as usual.'); }
    if (!step && seen()) setSeen(0);
    const file = Sync.held(); if (!file) putAway = '';
    // NOT SAVED goes before anything about the start, and that before "nothing is lost". (The file in Drive goes before what he cannot
    // put away: otherwise he would never hear of it.)
    const state = r.kept === 'window' ? (r.notice === 'unread' ? 'both' : 'window') : r.notice || (file && file.kind !== putAway ? 'held' : r.kept === 'spare' ? 'spare' : step > seen() ? 'near' : (aside || r.shut) && Store.settings().startedEmpty > 0 ? 'empty' : '');
    const now = state + (state === 'near' ? full : state === 'held' ? file.kind : r.refused) + (state === 'older' || state === 'empty' ? Store.asides().length + String(r.back) : '');
    if (now === drawn) return;
    drawn = now;
    const exp = () => h('button', { class: 'small primary', onclick: () => DataTab.exportFile(true) }, '⬇ Export');
    const what = () => h('button', { class: 'small', onclick: explain }, 'What can I do?');
    const again = () => h('button', { class: 'small primary', onclick: () => location.reload() }, 'Open again');
    const ok = () => h('button', { class: 'small', onclick: Store.noticeSeen }, 'OK');
    const lies = aside ? ' What could not be read is kept: see Library → Backup.' : ''; // (31.13)
    const go = part => { Editor.park(); App.showTab('data'); DataTab.show(part); }; // (on the tablet the marker editor fills the screen: it steps aside, with the work kept)
    const toBackup = () => (aside ? h('button', { class: 'small', onclick: () => go('backup') }, 'Library → Backup') : null);
    const no = r.refused ? `This browser does not let the app save in the usual place (${r.refused}).` : '';
    const parts = {
      near: () => [h('span', {}, `The app's storage on this device is ${full < 100 ? full + '% ' : ''}full. So far everything fits.`), what(),
        h('button', { class: 'small', title: 'Put this away; it comes back when the storage is fuller', onclick: () => { setSeen(step); paint(); } }, '✕')],
      spare: () => [h('span', {}, h('strong', {}, no || 'The app\'s storage on this device is full.'), ' Your last changes are kept in a spare store on this device, so nothing is lost.'), exp(), what()],
      window: () => [h('span', {}, h('strong', {}, `NOT SAVED. ${no || 'There is no room left on this device.'}`), ' Your last changes are only in this window: do not close it.'), exp(), what()],
      unread: () => [h('span', {}, h('strong', {}, 'Your last changes are not on the screen.'), ' They are in the spare store on this device, which does not answer now. Open the app again before you change anything.'), again()],
      both: () => [h('span', {}, h('strong', {}, 'NOT SAVED.'), ' What you changed just now is only in this window. What you changed before that is not on the screen: it is in the spare store on this device, which does not answer now. Write down what you changed just now, open the app again, and enter it once more.'), again(), what()],
      copy: () => [h('span', {}, h('strong', {}, 'Your data could not be read in its usual place.'), ` The app took the second copy that it keeps on this device. As far as it can tell nothing is missing. Please look at what you entered last.${lies}`), toBackup(), ok()],
      older: () => [h('span', {}, h('strong', {}, 'Your last changes may be missing.'), r.back ? ` The data that has come in may be older than what the app could not open.${r.last ? ` (The last change in it from before that time is from ${new Date(r.last).toLocaleString()}.)` : ''} What the app could not open is kept on this device: see Library → Backup.` : ` One of the two copies of your data on this device could not be read. The app took the other one${r.last ? `; the last change in that is from ${new Date(r.last).toLocaleString()}` : ''}. Please look at what you entered last.${lies}`), toBackup(), ok()],
      empty: () => [h('span', {}, h('strong', {}, 'Your own data is not on the screen.'), aside && Store.asides().every(Store.damaged) ? ' It is damaged or cut off. The app keeps it on this device: see Library → Backup. When you no longer need it, remove it there.'
        : aside ? ' The app could not open it, and keeps it on this device. After an update of the app, let it try again: see Library → Backup. What you enter now is added to it then.'
        : ' The app could not open it, and keeps it in the spare store on this device, which does not answer now. Open the app again later. What you enter now is saved as usual.'), toBackup()],
      held: () => [h('span', {}, h('strong', {}, 'Nothing is synced now.'), file.kind === 'newer' ? ' A newer version of the app has written the data file in Google Drive. Nothing is lost. Open the app again, so that it updates here too.'
        : ' The app cannot read the data file in Google Drive. Nothing is lost: what you enter stays on this device, and that file stays as it is.'),
        file.kind === 'newer' ? again() : h('button', { class: 'small', onclick: () => go('sync') }, 'Library → Sync'), h('button', { class: 'small', onclick: () => { putAway = file.kind; paint(); } }, 'OK')],
      gone: () => [h('span', {}, h('strong', {}, 'Your last changes may be missing.'), ' They did not fit in the app\'s storage, and the app was closed before they could be kept elsewhere. Please look at what you entered last.'), ok()],
    };
    bar.innerHTML = '';
    bar.className = 'room-bar ' + (state || 'hidden');
    if (state) bar.append(...parts[state]().filter(Boolean));
    App.fitLayout();
    if (MapView.leaflet()) MapView.leaflet().invalidateSize();
  }

  // ---------- what he can do ----------
  let box = null;
  const explain = () => { if (box) box.close(); box = UI.modal({ title: 'Room for your data on this device', body: info(), width: '640px', onClose: () => { box = null; } }); };
  function info() {
    const r = Store.room();
    const open = id => { if (box) box.close(); Editor.open(id); };
    const how = { spare: 'What did not fit is in a spare store on this device. It is put back every time the app opens, so ' + (r.notice === 'gone' ? '' : 'nothing is lost and ') + 'you can go on working. When there is room again, it goes to the usual place by itself.',
      window: r.notice === 'unread' ? 'The spare store on this device does not answer. What you changed since you opened the app is only in this window.'
        : 'The spare store on this device did not take it either. Your last changes are only in this window until you export them or make room.' }[r.kept];
    const list = Store.biggest(10).filter(x => x.size >= 1024);
    return h('div', { class: 'room-info' },
      h('p', {}, `The app has room for about ${kb(r.max)} of data on each device. Yours takes ${kb(r.used)} (${percent(r)}%). Images are kept elsewhere and do not count.`),
      how ? h('p', {}, h('strong', {}, how)) : null,
      h('h3', {}, 'What you can do'),
      h('ul', {},
        h('li', {}, r.notice === 'unread' ? 'Make a backup now: one file with everything that is on the screen. What is in the spare store and could not be read is not in it, so do not import it later: that would put older data over the newer. ' : 'Make a backup now. It is one file with everything in it, your last changes too. ', h('button', { class: 'small', onclick: () => DataTab.exportFile(true) }, '⬇ Export')),
        h('li', {}, 'Make room: delete what you no longer need. A border or a route with very many corners takes a lot. To make one lighter, open the marker, press Edit border (or Edit route) at the fact, zoom the map out, press Simplify, then Done and Save.')),
      list.length ? h('h3', {}, 'What takes the most room') : null,
      list.length ? h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Marker'), h('th', {}, 'Takes'), h('th', {}, 'Of that, borders and routes'), h('th', {}))),
        h('tbody', {}, list.map(x => { const m = Store.marker(x.id); return h('tr', {},
          h('td', {}, Store.displayName(m)), h('td', { class: 'narrow' }, kb(x.size)), h('td', { class: 'narrow' }, x.lines ? kb(x.lines) : '—'),
          h('td', { class: 'narrow' }, h('button', { class: 'small', onclick: () => open(x.id) }, 'Open'))); }))) : null);
  }

  // ---------- "saved" ----------
  // Every message that something was saved goes through here (Library → Backup has a sentence of its own, by the same facts). `saved` is shown when it was. When it did not fit, that is
  // said instead, after `done`: words that hold in any case ("Imported 5 markers.").
  function say(saved, done = '') {
    Store.settled().then(where => {
      if (where === 'here') { UI.toast(saved); return; }
      if (done) done += ' ';
      if (where === 'spare') UI.toast(done + 'Kept in the spare store: the app\'s storage is full.');
      else UI.toast(done + 'NOT SAVED: this is only in this window. ' + (Store.room().notice === 'unread' ? 'The notice at the top says what to do.' : 'Press Export in the notice at the top.'), 'error');
    });
  }

  function init() {
    bar = document.getElementById('room-bar');
    document.addEventListener('chrono-room', paint); document.addEventListener('chrono-sync', paint);
    // a change that is nowhere but in this window: the browser asks before the window is closed or reloaded
    window.addEventListener('beforeunload', e => { const r = Store.room(); if (r.kept === 'window' || r.busy) { e.preventDefault(); e.returnValue = ''; } });
    paint();
  }
  // something to look at in Library → Backup: only from the first step on
  const matters = () => { const r = Store.room(); return r.kept !== 'here' || r.notice === 'unread' || percent(r) >= STEPS[0]; };

  return { init, say, info, matters, percent, kb };
})();
