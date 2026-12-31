/* Google Drive sync.
 *
 * The app signs in with Google (token model of Google Identity Services, scope drive.file: the app only
 * ever sees files it created) and keeps a folder in the user's Drive:
 *   Chrono Map/chronomap-data.json   the shared data (markers, ties, categories, sources, photo records, tombstones)
 *   Chrono Map/photos/<photoId>.jpg  the image bytes
 * A sync downloads the data file, merges it record by record with the local data (newest updatedAt wins,
 * tombstones remove deleted records), writes the result back if anything changed, then uploads photos that
 * are only here and downloads photos that are only there.
 * A data file that is there but cannot be read is never written over: the sync stops before anything is changed (31.15).
 * Nothing is deleted in Drive for good: what has to go is moved to its bin, where it stays for 30 days.
 */
window.Sync = (() => {
  const TOKEN_KEY = 'chronomap.gtoken';
  const DATA_NAME = 'chronomap-data.json';
  const API = 'https://www.googleapis.com/drive/v3/';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/';
  let tokenClient = null, token = null, expiresAt = 0;
  let running = false, dirty = false, timer = null;
  let runStarted = 0, runNo = 0;          // when the current run began, and which run it is
  let signs = 0;                          // how often he has signed in or out: a run from before that does not go on (31.14)
  const RESUME_AFTER = 5 * 60 * 1000;     // back on screen: sync only if the last one was longer ago than this
  const LOOK_AFTER = 60 * 1000;           // ... or this, if a file that cannot be read has stopped it (31.15)
  // One text for the shared part of a document, to tell "nothing changed" reliably. Only what somebody entered counts:
  // not the order of the keys, nor empty boxes, nor what the app works out (31.5, 31.10), so the Drive file is not
  // rewritten for that alone. The order of the records in a list does not count either (26.5): each device keeps its own
  // order (records from elsewhere go to the end, an import moves some). The order inside a record still counts.
  const texts = new WeakMap(); // (each record of a sync is needed several times; none of them is changed on the way)
  const textOf = r => { let t = texts.get(r); if (t === undefined) texts.set(r, t = Store.enteredText(r)); return t; };
  const sharedKey = doc => [doc.version, ...['deleted', ...Store.syncCollections()].map(k => k + '\n' + (doc[k] || []).map(textOf).sort().join('\n'))].join('\n');
  let status = { state: 'off', text: 'Sync off' }, lastError = null;

  const cfg = () => window.ChronoConfig || {};
  const enabled = () => !!Store.settings().driveSync;
  const configured = () => !!(cfg().googleClientId && !/YOUR_CLIENT_ID/.test(cfg().googleClientId));

  // ---------- status ----------
  function setStatus(state, text) {
    status = { state, text };
    document.dispatchEvent(new CustomEvent('chrono-sync', { detail: status }));
  }
  function timeAgo(ts) {
    if (!ts) return 'never';
    const s = Math.round((Date.now() - ts) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} d ago`;
  }
  const signInAgain = () => 'The hour-long Google sign-in has run out. Tap Sync to renew it' + (Store.room().kept === 'window' ? '.' : '; your changes are kept here meanwhile.');
  function idleStatus() {
    if (!configured()) return setStatus('off', 'Sync not configured');
    if (!enabled()) return setStatus('off', 'Sign in to sync');
    if (!navigator.onLine) return setStatus('offline', 'Offline');
    if (!hasToken()) return setStatus('signin', signInAgain());
    setStatus('ok', 'Synced ' + timeAgo(Store.settings().driveLastSync));
  }

  // ---------- sign-in ----------
  function loadToken() { // (what is in memory goes: it can be from a look at another account, `peek`)
    token = null; expiresAt = 0;
    try { const t = JSON.parse(localStorage.getItem(TOKEN_KEY)); if (t && t.expiresAt > Date.now() + 60000) { token = t.token; expiresAt = t.expiresAt; } } catch (e) { /* ignore */ }
  }
  let freshToken = false; // a sign-in was just granted: ask Google which account it is before anything is synced
  function saveToken() { try { localStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expiresAt })); } catch (e) { /* ignore */ } }
  function dropToken() { token = null; expiresAt = 0; try { localStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ } }
  const hasToken = () => !!token && expiresAt > Date.now() + 60000;
  const gisReady = () => !!(window.google && google.accounts && google.accounts.oauth2);

  function waitForGis(ms = 6000) {
    return new Promise(resolve => {
      const t0 = Date.now();
      (function poll() { if (gisReady()) return resolve(true); if (Date.now() - t0 > ms) return resolve(false); setTimeout(poll, 150); })();
    });
  }
  // Get an access token. Google's sign-in lasts an hour, and asking for a new one always opens a Google window.
  // So only a tap may ask: mode 'renew' (the same account again; the window closes by itself) or 'choose' (the
  // account chooser). An automatic sync passes no mode: it never opens a window, it waits for a tap on Sync.
  const NEEDS_TAP = 'sign-in needed';
  async function getToken(mode, keep = true) { // (`keep`: this sign-in is the app's own from now on)
    if (hasToken()) return token;
    if (!mode) throw new Error(NEEDS_TAP);
    if (!navigator.onLine) throw new Error('offline');
    if (!(await waitForGis())) throw new Error('Google sign-in could not load (blocked or offline)');
    if (!tokenClient) {
      tokenClient = google.accounts.oauth2.initTokenClient({ client_id: cfg().googleClientId, scope: cfg().googleScopes, callback: () => {}, error_callback: () => {} });
    }
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('sign-in timed out (was the Google window blocked?)')), 120000);
      tokenClient.callback = resp => {
        clearTimeout(timeout);
        if (!resp || resp.error) { reject(new Error((resp && (resp.error_description || resp.error)) || 'sign-in failed')); return; }
        token = resp.access_token; expiresAt = Date.now() + (Math.max(60, resp.expires_in || 3600) - 60) * 1000; if (keep) saveToken();
        freshToken = true;
        resolve(token);
      };
      tokenClient.error_callback = err => { clearTimeout(timeout); reject(new Error(err && err.type === 'popup_failed_to_open' ? 'the Google sign-in window was blocked; allow popups for this site and try again' : (err && err.type === 'popup_closed' ? 'sign-in cancelled' : 'sign-in failed'))); };
      const user = Store.settings().driveUser;
      // renewing goes straight back to the account already in use; Sign in / Switch account offers the chooser
      tokenClient.requestAccessToken(mode === 'renew' && user ? { prompt: '', login_hint: user } : { prompt: 'select_account' });
    });
  }
  async function signIn() {
    signs++; dropToken(); // Sign in / Switch account always asks Google afresh
    await getToken('choose');
    stuck = null; // (31.15: that was found in the Drive of the account before. Only now: if he closes Google's window, nothing has changed)
    // the account remembered from before is forgotten: the one just chosen is read from Google at the start of
    // the sync below. (It used to be kept, so the next renewal went straight back to the old account.)
    if (Store.settings().driveUser) Store.setSetting('driveUser', '');
    Store.setSetting('driveSync', true);
    return run({ interactive: true, reason: 'sign-in' });
  }
  function signOut() {
    if (token && gisReady()) { try { google.accounts.oauth2.revoke(token, () => {}); } catch (e) { /* ignore */ } }
    signs++; dropToken(); stuck = null;
    Store.setSetting('driveSync', false);
    idleStatus();
  }

  // ---------- Drive helpers ----------
  async function api(path, opts = {}) {
    const t = await getToken(false); // a run gets its token once, at the start; nothing later may open a window
    const headers = Object.assign({ Authorization: 'Bearer ' + t }, opts.headers || {});
    const res = await fetch(path.startsWith('http') ? path : API + path, Object.assign({}, opts, { headers }));
    if (res.status === 401) { dropToken(); throw new Error('Google signed the app out; sign in again'); }
    if (!res.ok) { const txt = await res.text().catch(() => ''); throw new Error(`Drive error ${res.status}${txt ? ': ' + txt.slice(0, 160) : ''}`); }
    return res;
  }
  const q = s => encodeURIComponent(s);
  async function findOne(query, fields = 'id,name,modifiedTime') {
    const r = await api(`files?q=${q(query)}&spaces=drive&fields=files(${fields})&pageSize=5`);
    const j = await r.json();
    return (j.files && j.files[0]) || null;
  }
  async function listAll(query, fields = 'id,name,size') {
    let out = [], pageToken = '';
    do {
      const r = await api(`files?q=${q(query)}&spaces=drive&fields=nextPageToken,files(${fields})&pageSize=1000${pageToken ? '&pageToken=' + pageToken : ''}`);
      const j = await r.json();
      out = out.concat(j.files || []); pageToken = j.nextPageToken || '';
    } while (pageToken);
    return out;
  }
  async function stillThere(id) {
    if (!id) return false;
    try { const j = await (await api(`files/${id}?fields=id,trashed`)).json(); return !j.trashed; } catch (e) { return false; }
  }
  async function createFolder(name, parentId) {
    const body = Object.assign({ name, mimeType: 'application/vnd.google-apps.folder' }, parentId ? { parents: [parentId] } : {});
    const r = await api('files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return (await r.json()).id;
  }
  const oldestFirst = files => files.slice().sort((a, b) => String(a.createdTime || '').localeCompare(String(b.createdTime || '')));
  // The app's folder: always the OLDEST folder of that name, so two devices that both created one on
  // their first sync end up sharing the same folder instead of each keeping its own.
  async function ensureFolders() {
    const s = Store.settings();
    const folders = oldestFirst(await listAll(`name='${cfg().driveFolderName.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`, 'id,name,createdTime'));
    let folderId = folders.length ? folders[0].id : await createFolder(cfg().driveFolderName);
    if (folderId !== s.driveFolderId) Store.setSettings({ driveJoined: Store.joined(), drivePhotosFolderId: null, driveDataFileId: null });
    const photos = oldestFirst(await listAll(`name='photos' and mimeType='application/vnd.google-apps.folder' and trashed=false and '${folderId}' in parents`, 'id,name,createdTime'));
    const photosId = photos.length ? photos[0].id : await createFolder('photos', folderId);
    const joined = Store.joined(); // (asked only now: he may have cleared this device for itself in between)
    Store.setSetting('driveFolderId', folderId); Store.setSetting('drivePhotosFolderId', photosId);
    return { folderId, photosId, extraFolders: folders.length - 1, other: !!joined && !folders.some(f => f.id === joined) }; // (`other`: the folder it has synced with is not in this account, 31.14)
  }
  // Who is signed in (asked once per token; shown in the Library so two devices can be compared).
  async function whoAmI() {
    const mine = signs;
    try {
      const j = await (await api('about?fields=user(emailAddress,displayName)')).json();
      if (signs !== mine) return; // (he has gone over to another account since: this answer is about the one before)
      const email = (j.user && j.user.emailAddress) || '';
      const was = Store.settings().driveUser;
      if (email && email !== was) {
        Store.setSetting('driveUser', email);
        Log.add('sync', 'Google account: ' + email + (was ? ' (was ' + was + ')' : ''));
        // a renewal that came back as a different account (Google's own chooser was used): say so plainly
        if (was) UI.toast(`This device now syncs with ${email}. Before, it was ${was}.`);
      }
      freshToken = false;
    } catch (e) { /* not essential: asked again at the next sync */ }
  }
  function relatedBody(metadata, blob) {
    const boundary = 'chrono' + Math.random().toString(36).slice(2);
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`,
      blob, `\r\n--${boundary}--`]);
    return { body, type: `multipart/related; boundary=${boundary}` };
  }
  async function uploadNew(metadata, blob) {
    const { body, type } = relatedBody(metadata, blob);
    const r = await api(UPLOAD + 'files?uploadType=multipart&fields=id,modifiedTime', { method: 'POST', headers: { 'Content-Type': type }, body });
    return r.json();
  }
  async function uploadUpdate(fileId, blob) {
    const r = await api(UPLOAD + `files/${fileId}?uploadType=media&fields=id,modifiedTime`, { method: 'PATCH', headers: { 'Content-Type': blob.type || 'application/octet-stream' }, body: blob });
    return r.json();
  }
  const download = fileId => api(`files/${fileId}?alt=media`);
  const toBin = fileId => api(`files/${fileId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });

  // ---------- merge ----------
  // Newest version of each record wins; a tombstone newer than the record removes it.
  // Two copies of the same age can still differ (31.10): a device takes out what points to a marker that is not there, and
  // a reckoned date replaces typed limits, both without a new time stamp. Then the fuller copy wins, on every device the
  // same one; with "local wins" each device kept its own for ever and wrote the Drive file at every sync.
  // `firstWins`: `remote` is an older state of the same device (Store, after a crash), so `local` is right as it is.
  function mergeDocs(local, remote, firstWins = false) {
    const wins = (a, b) => { // a over b?
      const d = (a.updatedAt || 0) - (b.updatedAt || 0); if (d || firstWins) return d > 0;
      const x = textOf(a), y = textOf(b); return x.length !== y.length ? x.length > y.length : x > y;
    };
    const colls = Store.syncCollections();
    const out = { version: Math.max(local.version || 0, remote.version || 0) };
    const tomb = new Map();
    [...(local.deleted || []), ...(remote.deleted || [])].forEach(t => {
      if (!t || !t.coll || !t.id) return;
      const k = t.coll + ':' + t.id;
      const u = tomb.get(k);
      if (!u || u.at < t.at || (u.at === t.at && (t.back || t.both || t.all) && !(u.back || u.both || u.all))) tomb.set(k, t); // (of two equally late the marked one: both devices take the same)
    });
    // A removed fact, or a removed place along a journey, has a record of its own (coll 'facts', 26.2). It is
    // taken out of whichever copy of its marker wins, so an older copy that wins for another reason cannot bring
    // it back. A later record marked `back` (an imported backup) cancels the removal.
    const goneFact = id => { const t = tomb.get('facts:' + id); return !!t && !t.back; };
    const withoutGoneFacts = m => {
      if (!Array.isArray(m.facts) || !m.facts.some(f => goneFact(f.id) || (f.stops || []).some(s => goneFact(s.id)))) return m;
      const facts = m.facts.filter(f => !goneFact(f.id)).map(f => {
        if (!(f.stops || []).some(s => goneFact(s.id))) return f;
        const g = Object.assign({}, f, { stops: f.stops.filter(s => !goneFact(s.id)) });
        if (!g.stops.length) delete g.stops;
        return g;
      });
      return Object.assign({}, m, { facts });
    };
    for (const coll of colls) {
      const byId = new Map();
      (local[coll] || []).forEach(r => byId.set(r.id, r));
      (remote[coll] || []).forEach(r => { const l = byId.get(r.id); if (!l || wins(r, l)) byId.set(r.id, r); });
      out[coll] = [...byId.values()].filter(r => { const t = tomb.get(coll + ':' + r.id); return !(t && t.at > (r.updatedAt || 0)); });
      if (coll === 'markers') out[coll] = out[coll].map(withoutGoneFacts);
    }
    out.deleted = [...tomb.values()];
    return out;
  }
  const docText = doc => JSON.stringify(doc);
  // Why a data file in Drive cannot be read, for the problems log. (What JSON.parse says itself would quote his data.)
  const logUnread = e => Log.add('warn', 'a data file in Drive could not be read: ' + (e instanceof SyntaxError ? 'it is damaged or cut off' : e.message));
  // What is in Drive, only to look at (31.13: js/rescue.js, when the data on this device could not be read). Nothing is made,
  // changed or deleted there, and nothing here. `mode`: 'choose' asks for the account. Answers { account, files, failed, doc }:
  // how many data files there are, how many of them cannot be read, and what the others hold together (null: nothing).
  // The sign-in to another account than his own stays in memory: the next sync would send his data there. It becomes the
  // app's own when he goes on with what is there (`keepSignIn`).
  async function peek(mode) {
    if (!configured()) throw new Error('sync is not set up in this version of the app');
    if (!navigator.onLine) throw new Error('this device is offline');
    const own = Store.settings().driveUser;
    if (mode === 'choose') { token = null; expiresAt = 0; } else loadToken();
    await getToken(mode || (own ? 'renew' : 'choose'), false);
    const look = async () => {
      const who = await (await api('about?fields=user(emailAddress,displayName)')).json(), account = (who.user && who.user.emailAddress) || '';
      if (account && account === own) saveToken();
      const files = oldestFirst(await listAll(`name='${DATA_NAME}' and trashed=false`, 'id,name,createdTime'));
      let doc = null, failed = 0;
      for (const f of files) {
        const text = await (await download(f.id)).text();
        try { const d = Store.readShared(text); doc = doc ? mergeDocs(doc, d) : d; } catch (e) { failed++; logUnread(e); }
      }
      return { account, files: files.length, failed, doc };
    };
    try { return await Store.within(look(), 90000); }
    catch (e) { throw /^no answer$|fetch/i.test(e.message) ? new Error('Google Drive does not answer') : e; }
  }
  const keepSignIn = () => { if (hasToken()) saveToken(); };

  // ---------- a data file that is there and cannot be read (31.15) ----------
  // Until 31.15 it was taken for no file: this device's data went over it, on a new device the sample data. Now the sync stops, and
  // tries again the next time. `stuck` is what is known of it: { kind, files, changed, good, other, at }, or null. It stands until a sync comes
  // through, or he signs in or out; not like `lastError`, which goes at every try. For the line above the tabs (js/room.js) and Library -> Sync.
  // `kind`: 'newer', the file is good, but a newer version of the app has written it; 'damaged', it is cut off, or no JSON at all;
  // 'odd', it is not, but this version makes no sense of it (a newer one may); 'mixed', it can be read, but what comes of it together
  // with the data here could not be. `files`: the ids of those that cannot be read, `changed`: when each was last written. `good`: how many others there are, and `other`: what
  // these hold together (Store.summary). `at`: when that was.
  // The setting `driveUnread` (the kind, or '') knows it for longer: also after he has signed out or opened the app again, until a sync comes
  // through. Before he clears this device he has to hear that nothing comes back from there (js/data.js, `unreadThere`).
  const UNREAD = { newer: 'the data file in Google Drive is from a newer version of the app', damaged: 'the data file in Google Drive is damaged or cut off',
    odd: 'the data file in Google Drive cannot be read by this version of the app', mixed: 'the data in Google Drive cannot be read by this version of the app together with what is on this device' };
  let stuck = null;
  const kindOf = e => (e.newer ? 'newer' : e instanceof SyntaxError ? 'damaged' : 'odd');
  function holdBack(unread, copies, e) { // (of several files the one counts that can be read again soonest. `e`: why, if it is not one of them)
    const kind = ['newer', 'odd', 'damaged'].find(k => unread.some(f => f.kind === k)) || 'mixed', files = unread.map(f => f.id), docs = copies.map(c => c.doc);
    const again = !!stuck && stuck.kind === kind && stuck.files.join() === files.join();
    if (!again) (e ? [e] : unread.map(f => f.e)).forEach(logUnread); // (not at every try: the log holds only so many lines)
    stuck = { kind, files, changed: unread.map(f => f.changed), good: docs.length, other: docs.length ? Store.summary(docs.reduce((a, b) => mergeDocs(a, b))) : null, at: Date.now() };
    Store.setSetting('driveUnread', kind);
    return Object.assign(new Error(`${UNREAD[kind]}. It was left as it is, and nothing was synced`), { held: kind, again });
  }
  // Only a device that shows his own data and has synced with this folder may start a new file there. Any other would put the sample
  // data into it, or its deletions of what comes with the app, and on the device that has his data these would count (31.14).
  // But where another file is there that can be read, every device may go on with that one: it is taken in as at any sync.
  const mayStartNew = () => { const s = Store.settings(); return !!s.driveFolderId && Store.joined() === s.driveFolderId && !s.sampleUntouched && !(s.startedEmpty > 0); };
  const held = () => stuck && Object.assign({ own: mayStartNew(), may: stuck.files.length > 0 && stuck.kind !== 'newer' && (stuck.good > 0 || mayStartNew()) }, stuck);
  // He has said that `files` are to go (Library -> Sync): what is here goes into a new file, or into the one that can be read, and
  // they go to the bin after that, so that there is always one. What can be read by then is taken in as ever, and another one that
  // cannot be read stops the sync as ever. Answers 'new' (also when something fails after that, an image perhaps), 'read' (nothing
  // had to go), or false.
  async function startNew(files) {
    const was = Store.settings().driveLastReport, ok = await run({ interactive: true, reason: 'new file', giveUp: files }), now = Store.settings().driveLastReport;
    return now && now !== was && now.replaced ? 'new' : ok ? 'read' : false;
  }

  // ---------- the sync itself ----------
  async function run({ interactive = false, reason = '', giveUp = [] } = {}) {
    if (Store.stopped()) return false; // (the data here could not be read: nothing goes out and nothing comes in, 31.13)
    if (!configured()) { idleStatus(); return false; }
    if (!enabled() && !interactive) return false;
    // a run the system froze in the background may never finish: after three minutes a new one may start
    while (running && Date.now() - runStarted < 180000) {
      if (!giveUp.length) { dirty = true; return false; }
      await new Promise(done => setTimeout(done, 200)); // (he has just been asked: this one waits for its turn)
      if (!enabled()) return false;
    }
    const my = ++runNo;
    running = true; runStarted = Date.now(); lastError = null;
    const t0 = Date.now();
    let report = null; // what this run found, saved with the other settings at the end (one write, not several)
    const mine = signs, left = () => signs !== mine; // (he has signed out meanwhile: what he does on this device from then on counts only here, 31.14. Or he has gone over to another account)
    setStatus('syncing', 'Syncing…');
    try {
      if (!navigator.onLine) throw new Error('offline');
      await getToken(interactive ? 'renew' : false);
      if (freshToken || !Store.settings().driveUser) await whoAmI(); // every new sign-in, not only the first ever
      const { folderId, photosId, extraFolders, other } = await ensureFolders();

      // 1. the data file. Every copy the app can see (two devices may each have created one on their first
      //    sync) is merged in; the oldest copy is kept as the shared file and the others are moved to the bin.
      //    All of them are read before anything is changed, here or there. `copies`: those that can be read. If one cannot, the
      //    sync stops here (31.15), unless he has given that one up.
      const copies = [], unread = [];
      for (const f of oldestFirst(await listAll(`name='${DATA_NAME}' and trashed=false`, 'id,name,createdTime,modifiedTime,parents'))) {
        const text = await (await download(f.id)).text();
        try { copies.push(Object.assign(f, { text, doc: Store.readShared(text) })); } catch (e) { unread.push({ id: f.id, kind: kindOf(e), e, changed: f.modifiedTime }); } // (an older layout is brought up to date)
      }
      if (left()) throw new Error(NEEDS_TAP);
      const given = copies.length || mayStartNew() ? unread.filter(u => giveUp.includes(u.id) && u.kind !== 'newer') : [];
      if (given.length < unread.length) throw holdBack(unread, copies);
      if (!unread.length) stuck = null;
      let dataId = copies.length ? copies[0].id : null;
      const remoteText = copies.length ? copies[0].text : null, remote = copies.reduce((doc, c) => (doc ? mergeDocs(doc, c.doc) : c.doc), null);
      const local = Store.exportSyncDoc(), joined = Store.joined() === folderId, since = Store.settings().freshSince;
      let merged;
      if (remote && Store.settings().sampleUntouched) merged = remote;           // fresh device: take what is in Drive, do not mix in the sample
      else if (remote) merged = mergeDocs(joined ? local : Store.newcomer(local, remote, other), remote); // (its first sync with this folder: 31.14)
      else merged = local;
      // Only when the merge really changes this device's data is it put in place (that saves everything and
      // redraws every view). A sync that finds nothing new leaves the screen and the storage alone.
      const localKey = sharedKey(local);
      let changedHere = sharedKey(merged) !== localKey;
      // (The copy from Drive can still name a marker that was deleted here: without that it may be what is here already.)
      if (changedHere) { try { merged = Store.normalizeDoc(merged); } catch (e) { throw holdBack([], copies, e); } changedHere = sharedKey(merged) !== localKey; }
      if (changedHere && !Store.sound(merged)) throw holdBack([], copies); // (an entry that makes no sense would come in here, and the next start would refuse it: 31.13)
      const known = Object.assign({ sampleUntouched: false }, remote ? { driveJoined: folderId } : {}, remote && !joined ? Store.anew() : {}); // (in one save with what came from there)
      if (changedHere) Store.replaceSyncDoc(merged, known); else Store.setSettings(known);
      const finalDoc = changedHere ? Store.exportSyncDoc() : local;
      const finalKey = changedHere ? sharedKey(finalDoc) : localKey;
      const text = docText(finalDoc);
      let uploaded = false;
      if (!dataId) {
        const j = await uploadNew({ name: DATA_NAME, parents: [folderId], mimeType: 'application/json' }, new Blob([text], { type: 'application/json' }));
        dataId = j.id; uploaded = true;
      } else if (text !== remoteText && !(copies.length === 1 && remote && sharedKey(remote) === finalKey)) { // same content in another key order is not a change
        await uploadUpdate(dataId, new Blob([text], { type: 'application/json' })); uploaded = true;
      }
      Store.setSettings(Object.assign({ driveDataFileId: dataId }, Store.settings().driveUnread ? { driveUnread: '' } : {}, remote || Store.settings().freshSince !== since ? {} : { driveJoined: folderId })); // (not if he has cleared this device for itself since: 31.14)
      for (const u of given) { // only now, with his data safely in another file. (If one stays there, it stops the next sync: so he is told)
        try { await toBin(u.id); } catch (e) { throw new Error('the data of this device is in Google Drive, but the file that cannot be read could not be moved to the bin there (' + e.message + ')'); }
      }
      stuck = null;
      for (const extra of copies.slice(1)) { // only once the merged result is safely in the shared file
        try { await toBin(extra.id); } catch (e) { /* next time */ }
      }
      const count = doc => ({ markers: (doc && doc.markers ? doc.markers : []).length, sources: (doc && doc.sources ? doc.sources : []).length, photos: (doc && doc.photos ? doc.photos : []).length });
      report = { at: Date.now(), reason, remote: count(remote), before: count(local), after: count(finalDoc), uploaded,
        remoteModified: copies.length ? copies[0].modifiedTime : null, copies: copies.length, extraFolders, replaced: given.length };

      // 2. photos
      await syncPhotos(photosId, finalDoc.photos);
      // 3. this device's problems log, so it can be read on another device
      await uploadLog(folderId);

      Store.setSettings(Object.assign({ driveLastReport: report, driveLastSync: Date.now() }, left() ? {} : { driveSync: true }, Store.settings().driveCareful ? { driveCareful: false } : {}));
      idleStatus();
      Log.add('sync', `${reason || 'sync'}: done in ${((Date.now() - t0) / 1000).toFixed(1)} s` + (changedHere ? ', new data arrived' : '') + (uploaded ? ', wrote the Drive file' : ', nothing to write') + (given.length ? ', the file that could not be read is in the bin of Drive (he asked for it)' : ''));
      return true;
    } catch (e) {
      lastError = e;
      if (report) Store.setSetting('driveLastReport', report); // the data part succeeded before the failure
      const quiet = e.message === NEEDS_TAP || e.message === 'offline';
      Log.add('sync', `${reason || 'sync'}: ` + (e.message === NEEDS_TAP ? 'waiting for a tap on Sync to renew the Google sign-in' : e.message === 'offline' ? 'offline' : 'FAILED after ' + ((Date.now() - t0) / 1000).toFixed(1) + ' s: ' + e.message));
      if (!quiet && !e.again) console.warn('Sync failed', e);
      if (e.message === 'offline') setStatus('offline', 'Offline');
      else if (e.message === NEEDS_TAP) setStatus('signin', signInAgain());
      else if (!hasToken()) setStatus('signin', 'Sign in to sync');
      else setStatus('error', 'Sync failed');
      if (interactive && e.message !== 'offline') UI.toast('Sync: ' + e.message + (e.held === 'newer' ? '. Open the app again, so that it updates' : e.held ? '. What you can do: Library → Sync' : ''), 'error');
      return false;
    } finally {
      if (runNo === my) { // (a run that was overtaken after freezing must not clear the newer one's flag)
        running = false;
        if (dirty) { dirty = false; schedule(3000); }
      }
    }
  }
  // `sent`: the image records in the data that is in Drive now. None of these images is removed there, even if he has cleared this device
  // for itself in the meantime (31.14). What is removed goes to the bin of Drive, where he can still get it back (31.15).
  // An image in Drive that no record names goes to the bin there. Not while something lies aside here that could not be read, or may do
  // so because the spare store does not answer: its images stay in Drive then, as they do on this device (31.13).
  const keepsImages = () => Store.asides().length > 0 || !!Store.room().shut;
  async function syncPhotos(photosId, sent) {
    if (!Photos.isReady()) return;
    const remoteFiles = await listAll(`'${photosId}' in parents and trashed=false`, 'id,name,size');
    const remoteByPid = new Map(remoteFiles.map(f => [f.name.replace(/\.[^.]+$/, ''), f]));
    const photos = Store.photos();
    let changed = false;
    for (const p of photos) {
      const rf = remoteByPid.get(p.id);
      if (!rf && Photos.hasBlob(p.id)) {
        const blob = await Photos.getBlob(p.id);
        if (blob) { setStatus('syncing', `Uploading photo: ${p.title || p.id}`); await uploadNew({ name: p.id + extFor(blob.type), parents: [photosId] }, blob); }
      } else if (rf && !Photos.hasBlob(p.id)) {
        setStatus('syncing', `Downloading photo: ${p.title || p.id}`);
        const blob = await (await download(rf.id)).blob();
        await Photos.putBlob(p.id, blob); changed = true;
      }
    }
    const ids = new Set(photos.concat(sent).map(p => p.id));
    if (!keepsImages()) for (const [pid, f] of remoteByPid) if (!ids.has(pid)) await toBin(f.id);
    if (changed) Store.notify({ type: 'photos' });
  }
  // ---------- the problems log travels too ----------
  // Each device keeps its own file, Chrono Map/chronomap-log-<device id>.json, rewritten when its log has new lines.
  const LOG_UP = 'chronomap.logUp';
  const logName = id => `chronomap-log-${id}.json`;
  async function uploadLog(folderId) {
    try {
      let st = {}; try { st = JSON.parse(localStorage.getItem(LOG_UP)) || {}; } catch (e) { /* ignore */ }
      if (!(Log.changedAt() > (st.at || 0))) return;
      const doc = Log.exportDoc(), blob = new Blob([JSON.stringify(doc)], { type: 'application/json' });
      let fileId = st.folder === folderId ? st.fileId : null;
      if (fileId) { try { await uploadUpdate(fileId, blob); } catch (e) { fileId = null; } }
      if (!fileId) {
        const found = await listAll(`name='${logName(doc.device.id)}' and trashed=false and '${folderId}' in parents`, 'id,name');
        if (found.length) { fileId = found[0].id; await uploadUpdate(fileId, blob); }
        else fileId = (await uploadNew({ name: logName(doc.device.id), parents: [folderId], mimeType: 'application/json' }, blob)).id;
      }
      localStorage.setItem(LOG_UP, JSON.stringify({ at: doc.at, fileId, folder: folderId }));
    } catch (e) { /* the log is never worth failing a sync over */ }
  }
  // The logs the other devices have put in Drive (asked for with a tap, so it may renew the sign-in).
  async function otherLogs() {
    await getToken('renew');
    const mine = logName(Log.device().id), out = [];
    for (const f of await listAll(`name contains 'chronomap-log-' and trashed=false`, 'id,name,modifiedTime')) {
      if (f.name === mine) continue;
      try { const doc = await (await download(f.id)).json(); if (doc && Array.isArray(doc.entries)) out.push(doc); } catch (e) { /* skip an unreadable one */ }
    }
    return out.sort((a, b) => (b.at || 0) - (a.at || 0));
  }
  const extFor = type => (type === 'image/png' ? '.png' : type === 'image/gif' ? '.gif' : type === 'image/webp' ? '.webp' : '.jpg');

  // ---------- triggers ----------
  function schedule(ms) {
    if (!enabled()) return;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; run({ reason: 'change' }); }, ms);
    if (!running) setStatus('syncing', 'Change waiting to sync…');
  }
  // Pending changes go up at once when the app is hidden or closed: on a tablet the app may be stopped
  // before the timer fires, and the change would otherwise wait until the next time it is opened.
  function flush() {
    if (!timer || !enabled()) return;
    clearTimeout(timer); timer = null;
    run({ reason: 'hidden' });
  }
  function init() {
    loadToken();
    idleStatus();
    Store.subscribe(evt => {
      if (Store.isApplyingSync()) return;
      if (['marker', 'link', 'category', 'linkType', 'source', 'photo', 'relation', 'relations', 'all'].includes(evt.type)) schedule(5000);
    });
    window.addEventListener('online', () => { if (enabled()) run({ reason: 'online' }); else idleStatus(); });
    window.addEventListener('offline', idleStatus);
    // Coming back to the app is kept quiet: the screen settles first, and a sync runs only if the last one was
    // more than five minutes ago (changes made here are already sent when the app is hidden, or by their own timer).
    // One that was stopped by a file that cannot be read (31.15) counts for a minute: it has loaded the whole file. But that may be put
    // right at any time, on his other device or in Drive itself.
    let resumeTimer = null;
    document.addEventListener('visibilitychange', () => {
      clearTimeout(resumeTimer);
      if (document.visibilityState === 'hidden') { flush(); return; }
      const [at, wait] = stuck ? [stuck.at, LOOK_AFTER] : [Store.settings().driveLastSync, RESUME_AFTER];
      if (!enabled() || Math.abs(Date.now() - (at || 0)) < wait) return; // (a last sync in the future: the clock was set back)
      resumeTimer = setTimeout(() => { if (document.visibilityState === 'visible') run({ reason: 'visible' }); }, 4000);
    });
    window.addEventListener('pagehide', flush);
    setInterval(() => { if (status.state === 'ok') idleStatus(); }, 60000);
    if (enabled()) setTimeout(() => run({ reason: 'startup' }), 1500);
  }
  function folderUrl() { const id = Store.settings().driveFolderId; return id ? `https://drive.google.com/drive/folders/${id}` : null; }

  return { init, run, signIn, signOut, schedule, flush, otherLogs, mergeDocs, peek, keepSignIn, folderUrl, held, keepsImages, startNew, status: () => status, lastError: () => lastError, enabled, configured, hasToken, timeAgo };
})();
