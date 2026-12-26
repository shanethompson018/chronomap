/* The page that takes the place of the app when the data on this device could not be read at the start, or is not there any
 * more although it was (31.13; js/store.js decides that: "what can be read at the start"). App.init stops before the map,
 * the editor, the image library and the sync, so nothing is written, deleted or sent while this page stands. The same when a
 * later step of the start fails (`Store.giveUp`: over the data, or for a fault of its own; `begun`): what has begun already finds
 * an empty document and `shut`.
 * He chooses here how to go on. What could not be read is put aside on this device first (Store.settle; Library → Backup
 * shows it). */
window.Rescue = (() => {
  const { h } = UI;
  const AGAIN = 'The app opens again…';
  let page = null, busy = false, saved = ''; // saved: he has it in a file, 'all' or without the images
  const when = ts => new Date(ts).toLocaleString();
  const holds = d => { const { markers, last } = Store.summary(d); return `holds ${markers.toLocaleString()} marker${markers === 1 ? '' : 's'}${last ? `. The last change in it is from ${when(last)}` : ''}`; };

  // ---------- going on with something else ----------
  const his = () => (Store.stopped().begun ? 'Your data as it is now' : 'What could not be read');
  const aside = () => (Store.stopped().usual || Store.stopped().spare ? ` ${his()} is put aside on this device first.` : '');
  const maybe = empty => (!Store.stopped().begun ? '' : empty ? ' If the app does not open then either, the fault is in the app itself, and only a corrected version helps.' : ' If the app does not open with that either, this page is back, and you can choose something else.');
  async function goOn(doc, how, question, photos = []) {
    if (!confirm(question)) return 'Nothing was changed.';
    const n = await Photos.putAll(photos); // (first: an image has to be there before the data that shows it)
    if (n < photos.length && !confirm(`${photos.length - n} of the ${photos.length} images in the file could not be stored on this device. Go on without them?`)) return 'Your data was not changed.';
    for (let inFile = false; ;) {
      try { if (await Store.settle(doc, Object.assign({ inFile }, how)) && how.how === 'drive') Sync.keepSignIn(); return AGAIN; }
      catch (e) {
        if (!e.aside) throw e;
        if (!saved) throw new Error(`${his()} cannot be put aside on this device now, so nothing was changed. Press "Save as a file" first, and then this button again.`);
        if (!confirm(`${his()} cannot be put aside on this device. If you go on, ` + (saved === 'all' ? 'it and its images are only in the file that you saved.' : 'it is only in the file that you saved. Its images are not all in that file, and will be deleted from this device.') + ' Is the file in your downloads?')) return 'Nothing was changed.';
        inFile = true;
      }
    }
  }
  async function fromDrive(mode) {
    const r = await Sync.peek(mode);
    const whose = `the Google Drive of ${r.account || 'this account'}`;
    if (!r.files) return [`There is no Chrono Map data in ${whose}.`, otherAccount()];
    if (!r.doc) return [`The data in ${whose} cannot be read by this version of the app either. It is still there, just as it was.`, otherAccount()];
    return goOn(r.doc, { how: 'drive', user: r.account }, `The data in ${whose} ${holds(r.doc)}.${r.failed ? ` ${r.failed} of the ${r.files} files there cannot be read. Until the app can read them all, nothing is synced.` : ''}\n\nGo on with that? What you changed on this device after its last sync is not in it.${aside()}${maybe()}`);
  }
  const otherAccount = () => h('button', { class: 'small', onclick: e => act(e.target.closest('.rescue-way'), () => fromDrive('choose')) }, 'Choose another Google account');
  async function fromFile(f) {
    const { doc, rest, photos } = Store.readFile(await f.text());
    return goOn(doc, { how: 'file' }, `The file "${f.name}" ${holds(doc)}.${rest ? ' (One of the two copies in it cannot be read.)' : ''}\n\nGo on with that?${aside()}${noSync()}${maybe()}`, photos);
  }
  function noSync() {
    const { settings: own, begun } = Store.stopped(), off = ' Sync is off then, until you sign in again';
    return !own ? off + (begun ? '.' : ', because your settings could not be read either.') : begun && own.driveSync ? off + ': most likely the same data is in Google Drive, and a sync would bring it back.' : '';
  }
  // What could not be read, in a file with the images: `st` is what stopped the start, or something that lies aside (js/data.js).
  // Answers { all, says }: whether the images are in it, and what to tell him.
  async function toFile(st, more) {
    const make = photoData => JSON.stringify(Object.assign(Store.unreadFile(st), more, { photoData }));
    let text, n = 0, but = ''; const bad = [];
    try {
      const all = await Photos.exportAll(true, bad); text = make(all); n = all.length;
      if (bad.length) but = ` ${bad.length} image${bad.length === 1 ? '' : 's'} cannot be read and ${bad.length === 1 ? 'is' : 'are'} not in it.`;
    }
    catch (e) { text = make([]); but = ' Your images could not be put into it; they are still on this device.'; }
    const name = `chronomap-not-read-${Dates.iso(Dates.today())}.json`;
    UI.download(name, text);
    return { all: !but, says: `Saved in your downloads as "${name}"${n ? `, with ${n} image${n === 1 ? '' : 's'}` : ''}.${but}` };
  }

  // ---------- the page ----------
  // One thing at a time; what comes of it stands under the button. "Open again" always works, whatever hangs: breaking off does
  // no harm at any point.
  async function act(way, what) {
    if (busy || !Store.stopped()) return; // (or it is settled already, and the page is about to go)
    const says = way.querySelector('.rescue-says'), buttons = () => page.querySelectorAll('button:not(.primary)');
    const say = (words, bad) => { says.className = 'rescue-says' + (bad ? ' bad' : ''); says.replaceChildren(...[words].flat().filter(Boolean)); };
    busy = true; buttons().forEach(b => { b.disabled = true; }); say('One moment…');
    try { const answer = await what(); say(answer); if (answer === AGAIN) { location.reload(); return; } } catch (e) { say('That did not work: ' + e.message, true); Log.add('warn', 'on the page for data that could not be read: ' + e.message); }
    busy = false; buttons().forEach(b => { b.disabled = false; });
    retry();
  }
  function show() {
    const st = Store.stopped(), some = st.usual || st.spare, before = !st.empty && Store.asides().length > 0, data = before ? 'this data' : 'your data', file = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' } });
    const way = (label, words, what, first) => { const el = h('div', { class: 'rescue-way' }, h('button', { class: first ? 'primary' : '', onclick: () => what(el) }, label), h('div', {}, words, h('div', { class: 'rescue-says', role: 'status' }))); return el; };
    const pick = way('Go on with a backup file…', 'A file that you made with Export JSON in Library → Backup. The app first says what the file holds, and asks.', () => file.click());
    file.addEventListener('change', () => { const f = file.files[0]; file.value = ''; if (f) act(pick, () => fromFile(f)); });
    // Why, in plain words; the exact words are in the small print and in the file, for whoever repairs it.
    const begun = st.begun, look = 'the app looks for one every time it opens', words = [st.why, st.whyCopy].filter(Boolean), odd = words.some(w => !/damaged or cut off|no Chrono Map data/.test(w)), first = w => (w ? ', ' + w.split(' |')[0] : '');
    if (page) page.remove();
    saved = ''; // (what he has saved before is not this: the second copy may have answered since)
    document.body.classList.add('stopped');
    page = h('div', { class: 'rescue' }, h('div', { class: 'rescue-box' },
      h('h1', {}, begun ? 'The app does not open' : some || st.silent ? 'Your data could not be read' : 'Your data is not there'),
      h('p', {}, begun ? h('strong', {}, st.empty ? 'Your own data is still on this device: it was put aside. ' : 'Your data is still on this device, just as it was. ') : some ? h('strong', {}, 'It is still on this device, just as it was. ')
        : st.silent ? '' : 'The app has kept data on this device before, but both places where it keeps it are empty now. ',
        'The app has not changed or deleted anything, your images are still there too, and nothing goes to Google Drive as long as you see this page.'),
      begun ? h('p', {}, (st.empty ? 'It does not open without your data either, so the fault is most likely in this version of the app.' : 'It could read your data, but stopped after that. Most likely the fault is in this version of the app.')
        + ` Then only a corrected version helps, and ${look}.`)
        : words.length ? h('p', {}, odd ? 'There is something in it that this version of the app cannot make sense of. That is most likely a fault in the app.' : 'It is damaged or cut off.') : null,
      st.silent ? h('p', {}, h('strong', {}, 'The app is still waiting for the second copy that it keeps on this device. '), 'If that one is good, the app opens by itself.') : null,
      st.copy && !begun ? h('p', {}, `One of the two copies on this device can be read: it ${holds(st.copy)}. The other one cannot, and there is no place on this device to put it aside.`) : null,
      before ? h('p', {}, 'What was put aside on this device earlier is still there too. When the app opens again, you find it in Library → Backup.') : null,
      h('h2', {}, 'What you can do'),
      way('Open again', st.empty ? 'Try this again later. When the app opens again, let it read your own data: Library → Backup.' : begun ? `Try this first, and again later: a corrected version opens ${data} as before.`
        : some || st.silent ? `Try this first. If the fault is in the app, a corrected version reads ${data} as before, and the app looks for a new version every time it opens.` : 'Try this first. It does no harm.', () => location.reload(), true),
      some ? way('Save as a file', `${before ? 'This data' : 'Everything'} in one file, your images too: for safety, and for whoever repairs it.${before ? ' What was put aside earlier is not in it.' : ''}`, el => act(el, async () => { const f = await toFile(Store.stopped(), { log: Log.text() }); saved = f.all ? 'all' : 'without'; return f.says; })) : null,
      begun && st.copy ? way('Go on with the other copy…', `The app keeps two copies of your data on this device, and the other one is not the same. It ${holds(st.copy)}. It may open, but later changes can be missing in it.`,
        el => act(el, () => goOn(st.copy, { how: 'copy' }, `Go on with the other copy? It ${holds(st.copy)}. Later changes can be missing in it.${aside()}${noSync()}${maybe()}`))) : null,
      st.copy && !begun ? way('Go on with the copy that can be read', 'What you changed after that may be missing.', el => act(el, () => goOn(st.copy, { how: 'copy' }, `Go on with the copy that can be read? It ${holds(st.copy)}.`)))
        : [way('Go on with what is in Google Drive…', 'Your data as it was at the last sync. The app only looks there first, says what it finds, and asks.', el => act(el, () => fromDrive())),
          pick,
          st.empty ? null : way('Start with an empty app', `If you have neither. ${some && (begun || odd) ? 'What you enter then is added to your own data as soon as the app can open that again. ' : ''}Sync is off then, until you sign in again.`,
            el => act(el, () => goOn(Store.emptyDoc(), { how: 'empty' }, `Start with an empty app?${aside()}${maybe(true)}`)))],
      h('p', {}, st.copy && !begun ? 'If you go on with that copy, the app tries once more to put the other one aside on this device. If there is still no place for it, you are asked to save it as a file first.'
        : some ? `If you go on with something else, ${begun ? 'your data as it is now' : 'what could not be read'} stays on this device, and your images with it. You find it in Library → Backup: there the app can try to read it again later.${begun ? ' Nothing is lost by trying. If the app does not open with something else either, this page is back.' : ''}` : '',
        st.silent ? ' The second copy is not touched. When it answers, it is joined with what you went on with.' : some || begun ? '' : 'If you go on with something else, images on this device that do not belong to it are removed.'),
      h('p', { class: 'muted small' }, `For a repair: Chrono Map version ${window.ChronoVersion || 'unknown'}. ${begun ? `It stopped at: ${first(st.why).slice(2)}.` : `Usual place: ${st.text.length.toLocaleString()} characters${first(st.why)}. Spare store: ${st.silent ? 'no answer yet' : st.copy ? 'can be read' : `${(st.spare || '').length.toLocaleString()} characters${first(st.whyCopy)}`}.`}`),
      file));
    document.body.append(page);
  }
  // The spare store has answered after all: the start is tried once more.
  function retry() {
    if (busy || !page) return;
    const st = Store.stopped(); if (!st || !st.answered) return;
    page.remove(); page = null; document.body.classList.remove('stopped');
    Store.ready(App.init);
  }
  document.addEventListener('chrono-room', retry);

  return { show, toFile, busy: () => busy };
})();
