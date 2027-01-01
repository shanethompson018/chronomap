# Code notes

How each part works inside, and the traps found while building it. Written at build time: where a note and
the code disagree, the code is right, and the note should be corrected. Read only the section you need.

## Whole app

- Built October 2026. Scripts are classic globals because the app was first opened as a file (`file://`), where
  ES modules do not load, and the PC has no Node.
- Hosting: GitHub Pages. Sync: the owner's Google Drive (Supabase was considered and rejected). The Drive
  API client ID is in `js/config.js` and is public by design; its allowed origins are the Pages site and
  `http://localhost:8765`.
- Libraries from cdnjs: Leaflet 1.9.4, D3 7.9.0.
- `UI.modal`: `onClose` fires on a programmatic close too. A dialog that resolves a promise must resolve it
  **before** calling `close()` (the picture chooser once returned nothing because of this).
- Never give a modal the class `side` (the sidebar's rule swallows it). The side panel class is `side-modal`.
- Library tables turn into cards under `body.compact` through `td[data-label]`.
- The fact type dialog (`editFactType` in `js/data.js`) edits a copy `t`; each role card draws its date rules
  with `drawRules` (27.1), which writes into `r.rules` as the boxes change. `renderRoles` runs again when
  "has an end date" is ticked, because a rule offers From / Until only then.

## js/store.js

- Collections: markers, relations, sources, photos, categories, fact types, tie types, settings, tombstones
  (`deleted`). Data version 3; `Facts.migrateV2` converts older data.
- A marker is `{ id, name, kind: 'pin'|'area'|'path', categoryId, sex, tellApart, facts: [...] , ... }`. `moves`,
  `start`, `end`, `mirrors` and the links are filled by `Facts.derive`, not stored (since 31.5; before that they were).
- **What is stored (31.5).** In memory every record has all of its boxes. `leanDoc` leaves out of the stored text, the
  sync document and the exported file what `Facts.WORKED_OUT` names, and every empty box (`''`, null, `[]`, `{}`; not
  `false` or 0) of a marker, a fact, a stop and a time gap; `normalize` puts the boxes back. So **a missing box means
  an empty box, for good**: an empty default in `normMarker`, `normFact`, `normStop` or `normRelation` can never become
  something else, and a box whose absence must mean something else goes into the `keep` list of `lean`. Anything new
  that `derive` writes on a marker goes into `WORKED_OUT`. Still stored, though the solver writes them: `calcMin` and
  its kin, and a reckoned date itself (they take little room). The version before 31.5 reads this form without loss, and
  this one reads the older form: checked on 72,000 made-up documents and 4,200 made-up stories of two devices.
- **Where it is stored (31.5, 31.7).** The usual place is localStorage: 5,242,880 characters for all keys together in
  Chrome, of which the data may take `ROOM` (500,000 less, so that the kept edit, the sign-in and the log always fit).
  The spare store is IndexedDB `chronomap-spare`, one record `{ at, after, edits, text }`. Every save goes there as
  well, for after a crash; data longer than `ROOM` goes only there. `after` tells which text this window knew in the
  usual place when the data did not fit there (`markOf`): if that is what stands there at the next start, the spare text
  is taken as it is; if not (a second window, the version before 31.5 in between, a crash), the two are joined like a
  sync (`withSpare`). `edits`: see the kept edit under js/editor.js.
- **The note about it** is `chronomap.spare` in localStorage. '2' and a time: the usual place is as new as every copy up
  to then. '1', a time, '/' and another: the copy of the first time is the newest data and does not fit in the usual
  place, which is as new as every copy up to the second. With '/1' at the end (31.13) the usual place has been saved since,
  and no copy knows that. A copy that is not later than the second time holds nothing new and is left
  aside. (Without the second time it was joined when the newest one never arrived, with a full disk, and a Network view
  that he had removed came back.) The second time must never claim more than is known: a start that finds the newest copy
  missing writes '2' and the second time, for another window may be writing that copy at this moment; and a window that
  saves in the usual place while the note speaks of another one's copy writes a 0 there (`t_note_windows.py`).
- **localStorage is behind after a crash.** Chrome puts it on the disk only some time after a save (measured: 150,000
  characters within 50 seconds, 1.5 million not within 7 minutes; a reload does not hurry it, closing the window does).
  A copy in the spare store is on the disk at once (`durability: 'strict'`: usually 2 to 80 thousandths of a second
  after the save, which takes 1 to 4 longer for it). The note is behind as well, so a copy that it does not know yet
  counts as the newest; the log then says "the storage was behind, as after a crash or a power cut". Never remove the
  copy, and never simply believe the note: in random runs with crashes each of the two brought back data from long
  before. Every start looks into the spare store, while the scripts still load (a few thousandths of a second); the app
  starts through `Store.ready(App.init)`.
- **What can be read at the start (31.13).** Nothing is written before it is known what both places hold. `look` only
  looks: the note, the copy, the list of what lies aside. `weigh` has `decide` say what to go on with, and puts aside what
  cannot be read. `load` puts the data in place. What it has to write, and whatever a later step of the start saves, waits
  until that has come to its end (`load(true)`, `started`: js/app.js). `readDoc` is the only way in: a text without a list `markers` is
  no Chrono Map data, and whatever fails in `normalize` makes the whole text unreadable (one record left out would take
  everything that points to it along, `cleanReferences`, and the next sync would tell the other device). For the same reason
  `checkRecords` refuses what `normalize` would drop without a word, or make a new, empty record of: an entry that is nothing
  or has no id, a time gap without both ends, a participant without a role or a marker, a stop without a place that
  `normStop` can use. And what `normalize` lets pass, but no start survives: a marker whose name is no text, Network views
  that are no list. **Before adding to that, be sure that no version ever wrote such a thing**: he could not get at his data
  any more. (Tried with what all 43 earlier versions stored and exported, and with every save in the random tests.) And what
  the app saves has to pass it: `touch` and `normFact` give an id to whatever comes without one, and `updateRelation` refuses
  a time gap that would lose an end. A slip in a caller would lock him out at the next start otherwise.
  `sound` asks the same of what comes in from elsewhere, before it is put in place: the result of a sync, and an import.
  Otherwise the next start would refuse what the app has let in itself. `decide`:

  | The usual place | The copy | The app goes on with |
  |---|---|---|
  | good | nothing newer | the usual place; the copy is not even parsed (the ordinary start) |
  | good | newer, good | both together (`withSpare`) |
  | good | newer, cannot be read | the usual place; notice 'older'; the copy is put aside |
  | empty or cannot be read | good | the copy, whatever the note says; notice 'copy' when it is as new as the last save, 'older' when it may not be |
  | empty or cannot be read | neither | nothing: `stopped`, and js/rescue.js takes the place of the app |
  | nothing, no note, nothing aside | nothing | the first start: the sample data, saved only when the spare store has answered |

  Sample data that nobody has touched is not his, nor is an app that he has started empty on the page of js/rescue.js, or one that
  he has cleared for itself (31.14): `sampleUntouched` stands for all three. None of them is ever a reason to pass over something
  that cannot be read. When the copy holds only that, and a crash has brought back an older text of his in the usual place,
  `withSpare` takes his, with the notice 'older' (but what he has cleared stays cleared: `freshSince`). A first start at which the
  spare store is silent may be none: it sets `driveCareful`.
- **What lies aside** is in the spare store beside the copy: `aside:<time>` (small: when, why, how large, `told`, `last`) and
  `text:<time>` (`{ usual, spare }`). A start reads only the small ones (`Store.asides()`). While there is one, no picture is
  deleted for having no record. `told: false` brings the notice 'older' back at every start until he presses OK. `begun`: the
  app did not come up with it (`giveUp`). `bare`: the app went on without the settings in it; `takeIn` brings back those that
  he has not set since. `back`: data has come in meanwhile (out of Drive, from a file, or the other one of two copies), but
  this may hold later changes, and the notice says so. (`tell` sets both, for `settle` and `stillEmpty`. When he starts with an
  empty app it sets `told` instead, for that has a line of its own.) `readAgain` and `takeIn` join it with his data as a sync does: what was
  changed last counts, and an import is a change. So before that the question says how many markers and other entries stay as
  they are here (`staysHere`). It is only removed when `onDisk()` says that the joined data is in the spare store: localStorage alone can be
  from before after a crash. `removeAside(at, rest, last)` keeps the one of two texts that still cannot be read, with the
  notice 'older' for it, and otherwise ends that notice when it was about this entry. An older version does not see these
  entries, and leaves them.
- **`stopped`**: as long as it stands, `S` is an empty document with his settings if they can still be told, `save` returns
  at once, `room()` says `shut`, and `Sync.run` does nothing. When the spare store answers after all, `stopped.answered` is set
  and js/rescue.js starts the app again in the same page (`Store.ready(App.init)` a second time: everything in `init` before
  the stop must bear being called twice).
- **`giveUp`**: `readDoc` was content, but a later step of `App.init` fails over something in the data (one odd point in a
  border is enough). Before 31.13 that was a line "Start-up error" and no way out. Now it is the same state, `begun`: what
  runs already finds an empty document and `shut`. Nothing has been written then, not even dates that were worked out before
  that step, so both copies are as they were. `stopped.copy` is what the other one of the two places holds, when that is not
  the same and has something of his in it (one odd point in the usual place, say, and a good second copy; after a crash the
  older state): the app may open with it, so the page offers it. Both texts go into what is put aside and into the file. `init` is not called again in that page. Library → Backup lets the same
  version try it again too, for the reason can have been a passing one (a file that was not loaded): the question says that it
  is the same version, and what he has is saved as a file first. If the app does not come up empty either, which he has
  started with after this (`empty`), the fault is most likely in the app itself: the page says so, and his own data lies aside.
- **`settle(doc, …)`** is the only way on from there: it puts aside what could not be read, puts `doc` in place with his own
  settings, and answers false when another window or a late answer has changed something meanwhile. The records keep their
  times, so a later sync brings what is newer in Drive. No room to put it aside: an error with `aside`, and nothing has
  happened; no room for the new data: everything is put back. His settings: all of them, or each one that can be read by
  itself (`settingsIn`). When the app did not come up (`begun`), it may be a setting that it trips over: then only the simple
  ones and the Network views go along, and with an empty app none (`takeIn` brings them back). Sync is off afterwards with an
  empty app, and with a backup file or the other copy when the app did not come up: most likely the same data is in Drive, and a sync would
  bring it back. From then on (`going`) a late answer of the spare store is left to the next start.
- **`startedEmpty`** (a setting, this device only): the time at which he started with an empty app because his own data could
  not be opened. That lies aside and is not on the screen, and the line above the tabs says so (`empty` in js/room.js). The app
  starts empty but for the categories and tie types of a first start, or he could hardly enter anything. Not with the sample
  data: its markers would be among his own when those are back, here and in Drive. As long as it stands (`emptyNow`):
  - The categories and types that come with the app have the same ids in his own data. What he does with them here must not
    count against what he has made of them: `timeFor` gives such a change a time just above 0, which is the time of a type as
    it came. So it holds against such a one, in Drive or on another device (with a time below 0 the next sync undid it), and
    one that he has ever changed counts for more. They cannot be deleted here (`comesBack`; js/data.js says so): with a record
    of it, "Parent of" would go from his own data too, with all its ties, and without one it would be back at the next start.
    `tombstone` leaves no record of them either (`forNow`), for "Clear everything" and an import that replaces. (Outside the
    empty app see "What a first sync lets in", 31.14, below.) A record with a real time is his own version already, out
    of Drive perhaps: that is changed and deleted as always. What this cannot tell apart: a role that he takes out of a type of
    the app here is gone from his own data too, if he had never changed that type.
  - Six tie types have two ids (31.12). `emptyDoc` takes the one that his own data has, or a fact type of the app that he
    changes here would bring the other one along, and "Parent of" would stand there twice.
  - What he enters is later than the start of the empty app, whatever the clock says. An import keeps the times of the file, for
    it is his own data that comes back, older perhaps than what lies aside; only what replaces something later gets a new time.
    "Clear everything" makes the app as it was at its start, and "Load sample data" is not offered.
  - A second window that still shows the empty app opens again when his data is back in the first one (`backElsewhere`,
    js/app.js). Its next save would write over that.
  `stillEmpty` ends it: when nothing lies aside any more, and when markers are here that he has not entered here (`came`: in
  `replaceSyncDoc` and `importJSON`; `emptySince` for two copies joined at the start; and any from before that time). Then
  what lies aside gets `back`. While the spare store is silent, nobody knows what lies aside: the time is negative until then.
  And `takeIn` ends it, unless what is taken in was itself put aside in such an app: then his own data still lies there.
- **`careful()`**: something on this device could not be read, and no sync has come through since. The setting
  `driveCareful` (this device only) keeps that in mind. It is set by `settle`, at a start at which one of the two copies could
  not be read or something lies aside, and by `removeAside`. It survives the joining of the two copies after a crash, and only
  the end of a complete sync lifts it. (Until 31.15 only this kept a sync from replacing a file in Drive that cannot be read
  either. Now that is never replaced, and `careful` only adds a sentence to the question of the button for a new file there: his
  last changes may be missing here.)
- **`readShared`** reads the file in Drive: `readDoc`, but a text whose `version` is higher than `VERSION` is refused (`newer`),
  even if it looks as if it could be read (31.15). What this version does not know would be missing when it writes the file
  again. **So when an older version would lose something of his by writing the file (a new list, say), `VERSION` has to go up**;
  then a device with that older version stops syncing until it has updated, and says so. What an older version carries along
  untouched needs none. Data on the device itself and backup files are read whatever version they name. The file must stay JSON:
  anything else counts as damaged.
- A made-up document for a test needs `markers: []`; `{ version: 3 }` alone counts as unreadable.
- **A spare store that does not answer at the start** (within 10 seconds when the note says '1', otherwise 3), or answers
  with an error twice, a second apart: the app starts from the usual place, and the spare store is `shut`
  (`Store.room().shut`): nothing is written there, no picture is deleted for having no record, and data that does not
  fit is NOT SAVED. With '1' he is told at once (`notice` 'unread'); otherwise when the answer comes after all and shows
  newer data. After an error it is asked again every ten seconds, and when nothing newer is in it, it is opened and a
  change that was NOT SAVED goes there. The next start joins the two. An error must never be taken for "this browser has
  no such store": after a crash the note about the newest data can be missing.
- The join (`withSpare`) goes by the time of the last change, like a sync, with one difference: of two copies that are
  equally old the one from the spare store wins (`mergeDocs(…, true)`), for the other is an older state of the same
  device. The settings have no time. They come from the usual place if it holds a change that the copy does not know
  (`ages`), with the saved Network views of both; otherwise from the copy. So a view saved alone, in a session in which
  the spare store did not answer after a crash, can be lost.
- **One of the two may be from before a new beginning** (31.14): he has cleared this device for itself, or it had its first
  sync with a folder in Drive, which sorts out what of it counts. The setting `freshSince` is later than everything that was
  here then (`anew`): one more than the latest time in the data (`beyond`; at a first sync in what the device held before what comes
  in is put in place). It is not what the clock says, or, if that is ahead just then, what he enters next with the right time would
  pass for older. Of the copy with the smaller one only what came after that counts; without this rule a crash seconds after
  "Clear everything" brought all of it back, or took the app's types out of Drive at the next sign-in.
  If the device begins anew while the spare store does not answer, nobody knows what the copy holds. Each such time is written down in
  the setting `freshBlind`: a number of its own, the `freshSince` before that (0 after a start that found nothing), and when he
  has cleared it, what he saw then (`saw`; empty, if nothing of his was there; about 90 KB for 3,000 entries): each entry of his with
  `ANY`, because he has cleared it in whatever version; each deletion with its time, and so is what was there as it came with the app
  (a later version of that is something of his that he has not seen). Of a copy that does not know the number everything counts that is
  later than what the list says. **After such a clearing the copy can only add**: it comes in like what a new device brings (`newcomer`), without
  its deletions. A deletion in the session that the crash took must not take anything out of what has come from Drive since, nor
  must what it had changed along with it (a marker whose facts had become Notes, "Born" without its tie type). (An entry that comes
  in this way is without a category or fact type of his own that he saw and cleared.) With an empty list the copy counts as always, but
  for a "Clear everything" on all devices in it (`undone`): he has cleared only this device since, and has been told that what is in Drive
  stays. (What he has deleted one by one in that session counts, with all that it changed: the one without the other would leave his facts
  as Notes beside the type that is there again.)
  **A copy that has the number was written later**, and then the usual rules hold: a text from that time can come back
  long afterwards, by a crash or because the data no longer fits in the usual place. So the numbers stay for good, and what comes of the
  two copies gets the numbers of both and the later `freshSince` (`withSpare`, around `joinTwo`): without the number a copy passes for
  older than a clearing that it came after, and with the number alone the older text would have the later time. Each number then
  gets a time later than everything in both: should the older copy be there once more (the spare store has refused what came of the
  two, and there was no room for the note), nothing of it counts. The lists go at
  the next start at which the spare store answers (`load`), because then he has seen what it held. **Never tell by one time
  what he has seen, or which of the two copies is the later one**: what he has not seen can be older than the last thing on the
  screen, and a clock can be wrong. `settle` takes `freshBlind` along even when the app did not come up with the data; what makes no
  sense in it is passed over (`blinds`). Not in an app that he has started empty (31.13).
  **A join can leave out the latest thing of all**: the deletion of a type of the app, when only the other text has synced. The older
  text holds it still, and the time in what comes of the two does not tell. So every join writes down a time later than everything in
  both (`freshJoin`), and the next new beginning is later than that too (`anew`).
- **Two documents of this device are joined by `together`**, never by `mergeDocs` alone: at a start (`joinTwo`), and when data
  that lay aside is read again (`joinedWith`: `takeIn`, `staysHere`). If only one of the two has synced, or each with another
  folder, the other one goes through `newcomer` first, like a device at its first sync. **Join before the settings are
  changed**: they say which of the two has synced. What comes of the two has synced if one of them has (`driveJoined`): the text
  that a crash brings back can be from before the first sign-in. (Not after a clearing for this device alone.) If they name
  different folders, it is that of the one which `together` takes whole, its first: a "Clear everything" in the one Google
  account would empty the other one otherwise.
- `Store.room()` tells how full it is and where the last save went (`kept`: 'here', 'spare', 'window' = nowhere but in
  memory); `Store.settled()` waits for a save on its way to the spare store; the document event `chrono-room` follows
  every save. **A message that something was saved goes through `Room.say`, never straight to `UI.toast`.**
- Taking 31.5 back while data is in the spare store would hide that data (the older version does not look there), and
  the older version would delete the pictures added since: first Library → Backup → Export JSON, or make room.
- Names: a seeded fact type "Also named" (`ft_named`; details Name and Kind from `Store.NAME_KINDS`).
  `Store.nameAt(m, t)`, `displayName(m, t)`, `allNames`, `matchesName`, `tagOf`. A tag (son of…, b. year,
  category) shows only when two markers share a name; `marker.tellApart` overrides it. The name index is rebuilt
  lazily after each commit.
- Relations (time gaps and limits): `normRelation` gives `part` 'date' | 'min' | 'max' (default 'date').
  `addRelation` anchors ends automatically for date ties only. `addRelations(list)` is one commit.
  `applySolved` writes reckoned dates and clears one whose tie is no longer an active date tie.
  `applyWindows` writes or removes `calcMin / calcMax / calcEndMin / calcEndMax` on facts. **Neither calls
  `touch` (26.1), and nothing the solver writes may ever stamp a marker**: a device that is behind would stamp
  its old copy "now" and win the sync over a real correction. That is how removed facts came back in Nov 2026. `slotTyped(ref)` is
  what the user typed for a slot.
- `setSetting` skips an unchanged value; `setSettings(obj)` changes several in one commit.
- **The time of a change comes from `later`** (31.11), through `touch` and `tombstone`, never from `Date.now()` alone: it
  is later than the time of what is changed, deleted or put back, also when the clock was set back. `fixed` keeps a
  patch from putting an earlier time in (the draft in the editor carries the time it was read with). A deleted time gap
  is no longer in its list when its tombstone is made: hand its time over (`was`). `ages(d)` gives the latest time a
  document knows of each record, that of its deletion included; an import needs it from before and after. What no stamp
  can settle: a device that has not heard of the other one's change and whose clock is behind.
- Sync pieces: `exportSyncDoc`, `replaceSyncDoc`; merge is per record, newest wins, with tombstones. `enteredText(r)` is
  one text for what somebody entered in a record (31.10): no empty boxes, nothing the app works out, and no date that a
  time gap has reckoned (`derived`, unless pinned) nor its limits. Sync compares by it.
- Facts have tombstones too (26.2), coll `facts`, though `facts` is not a collection: a fact and a stop live
  inside their marker. `updateMarker` and `importJSON` call `recordFacts(gone, now)`; `updateMarker` also
  tombstones each time gap `cleanReferences` dropped. A record `{ coll: 'facts', id, at, back: true }` cancels an
  earlier removal (the fact is there again after an import). `S.deleted` may hold several records for one id;
  the newest counts. Anything that removes a fact outside `updateMarker` must call `recordFacts` itself.
- `joinMarker(was, mine, now, { own })` (31.1): a marker changed in two places, put together from three copies:
  `was` = the saved marker as the editor last saw it, `mine` = its draft, `now` = the saved marker. Untouched in
  `mine` follows `now` (to the letter, key order included, so a form that follows a sync is not "changed");
  touched stays. Returns `{ marker, came, both }` for the wording; whatever of his is not kept must be in `both`.
  `PARTS` says how each part joins: boxes that belong together (`sets`), lists told apart by a name (`lists`),
  named boxes (`named`: a field goes with its source and its grade), else one value. **A new list on a marker, fact
  or stop, or a box that belongs to another, needs a line in `PARTS`**; without one the whole list counts as one
  value and one side's additions are lost. `AT_ONCE` (anchors, what the app works out) always comes from `now`,
  and so does a date that a time gap works out (`tied`) or, with `own`, one changed on this device outside the
  form. `plainText(x, all)` is the text used to compare: empties and key order do not count, `calc…` ends only
  with `all`. The sync itself does not use the join; with the last synced copy kept as `was` it could merge two
  devices' saves (report C5, question D1).
- Cases in the join that are easy to break: an empty field or detail row just added stays, but gives way to what
  the other side wrote in it (`joinNamed`); a stop's dates go with its `kind`, because `normStop` drops the dates
  of a place passed; a fact kept although the other side removed it loses the dates its time gaps worked out
  (`released`), or they would look typed; the same person twice in a role is told apart by first and second. Test a
  change with random markers against a definition written separately from the code; the join is fast enough for
  thousands a second.
- `importJSON` stamps every record the file holds as changed now (26.5), in both modes, so the import wins the
  next sync; with the file's own stamps the newer copies in Drive came back and the import was undone. Fact types
  are upserted in merge mode too (they had been left out).
- In merge mode it stamps nothing else, and leaves the fact types and tie types alone that the file does not hold (31.9).
  Every document that is read gets the built-in ones (`Facts.ensureSeeds`), a file too; they used to replace the ones he
  had changed, bring back the ones he had deleted, and win the next sync. Now the file is read with his own types beside
  it (`held`), and of what it does not hold only a type comes in that a fact in the file needs and he has not; or all of
  them, if he has none of the app's own left (`none`: "Clear everything" in a version before 31.14 left no fact type at all). A file
  from before there were facts (`old`) is read without his fact types, or `migrateV2` would not find "Had child" by the
  file's tie type. The deletion records of the file count only for what is not here: a built-in type has the stamp 0, so
  any such record would win at the next sync and turn his facts into Notes. "Replace" is unchanged.
- The types that come with the app and their deletion (31.12). `normalize` forgets a tombstone after 180 days, but never that
  of a category or type of the app or of the sample data (`ofTheApp`), or `ensureSeeds` would add the type again, and a further
  device would bring the category along at its first sync. Six of the tie types can have two ids
  (`Facts.otherTie`): `tombstone('linkTypes', id)` writes one for each, unless the other one is still in the list.
- **`Store.linkTypes()` is the list he sees; `S.linkTypes` can hold more**: a second row of a tie type that came with the app
  (`Facts.spareTies`, see js/facts.js). `linkType(id)` finds that one too. When he deletes the one he sees, the tombstone says
  `both: true`, and that keeps the other one unseen (no times are compared: an import gives everything in the file the time
  of now). Of two equally late records `mergeDocs` in js/sync.js takes the marked one, so that both devices take the same.
  "Merge" brings in nothing of a second row that was unseen in the file (`unseen`); "Replace" takes it along and writes
  `both` again, so that it stays unseen.
- **"Clear everything" and "Load sample data" (31.14)** both go through `startAnew(doc)`. `clearsAll()` says where that counts:
  - Everywhere, when this device syncs (`driveSync`, and it has synced with a folder). What is his leaves deletion records (`all`).
    What comes with the app is there as at the very first start (`typesAtFirst`), later than whatever became of it on any
    device. **Never a deletion record for one of those**: it has the same id on every device, and all of his facts of that type
    would become Notes. A tie type with two ids (31.12) keeps the one that he is shown; if the data knows both, both get such a time.
  - Otherwise on this device only. It is as at its very first start: no deletion records at all, `sampleUntouched`, so that the
    next sign-in takes what is in Drive; `driveJoined` null; and `freshSince` for a crash (above).
  - `resetToSample` answers false while the device syncs, and in an app that he has started empty; the button is not shown then
    (js/data.js), but the page can still show it when he signs in. `clearAll` in an app that he has started empty is as in 31.13.
  - The questions are in `backupSection` (js/data.js): `where()` has a sentence for each of the four cases.
- **`driveJoined`** (31.14, this device only): the folder in Drive that this device has synced with last; null when it has
  never synced, or has been cleared for itself since. It is saved together with what came from there. (`joinedIn(settings)`: a
  device from before 31.14 tells by `driveDataFileId` and `driveFolderId`.)
- **What a first sync lets in: `newcomer(doc, there, other)`** (31.14). Categories, types and sample markers have the same ids on
  every device, so what became of them here before the first sync must not count against what he has made of them there. The
  comment at the function lists the rules; what they rest on:
  - `asItCame(coll, r)`: is this as the app or the sample data made it, so that he has not entered it? It compares the text
    (`atFirst`, `bare`), not only the time: an import gives new times, and so does "Clear everything" on a device that syncs.
  - `follow(rec)`, not `touch`, for whatever changes only along with a deletion (the markers of a category, a role with that tie
    type). On a device that has not synced yet something that is as it came gets no time for that, or it would pass for
    something he has entered, and the sample markers would come into his data.
  - A sample marker or book goes along if an entry of his names it: the father of one of his must not be missing. Of something of
    the sample data that he has changed, everything counts for that (its book, too), but not the facts that are as they came:
    they name half of the sample data (`hisTexts`).
  - A tie type with two ids that he has deleted there can still have its second row in the data, not shown, and whatever uses such a row
    brings it back on the screen. So everything here goes by the id that he has deleted (`tie`): the later one counts, the deletion or
    a new name given here. If it stays deleted, `cleanReferences` takes it out of the roles that name it.
  - The deletion records that "Clear everything" leaves are marked `all`. In another Google account than the one it was pressed in
    (`other`) they do not count against what is there. (Of something that is not there they go along, and count from then on: left
    out, a crash seconds later could bring back what he had cleared.) What he has deleted one by one counts there too: he may have
    been in the wrong account by mistake.
- Places along a journey: `fact.stops` (absent when empty), each `{ id, kind: 'stop'|'pass', at: { kind:
  'marker', markerId } | { kind: 'point', lat, lng }, label }`; a stop also has the six date boxes of a fact and
  the four `calc…` ends, **under the same names**, so every function that works on a fact's dates works on a
  stop. A stop's dates are slots named by the stop's own id: `fact:<stopId>` (arrived) and `fact:<stopId>:end`
  (left). `slotFact(o, slot)` returns the fact or the stop; `slotStop` returns `{ f, s }` for a stop slot.
  `normStop` drops a row with no place and strips the dates of a place passed. `cleanReferences` keeps stop
  slots (`factIds` includes stop ids) and drops a row whose marker is gone; `applyWindows` writes the `calc…`
  ends of stops too. `slotLabel` says "… · stop at Haran (arrived)"; `slotShort` says "arriving at Haran",
  "the journey's From". `stopsOf(f)` = the rows with dates; `stopName(s)`.
- Date rules on a role (27.1): `factType.roles[].rules` (absent when empty), each `{ id, at: 'from'|'until',
  part: 'min'|'max', years, months, days, of: 'begins'|'ends' }` (`normRule`; the length is signed like a time
  gap's, negative = before). They are part of the fact type record, so they sync and export with it and an older
  version keeps them untouched. `fact.noRules` (true, or absent) lets one fact off; `normFact` keeps it.
- Grading: `source.reliability` (high | reliable | questionable | unreliable); `confidence` + `reason` on facts,
  field grades and relations (high | reasonable | low | none). `UI.gradeBadgeHTML` draws the badge.

## js/facts.js

- **The tie types that come with the app are known by their id, never by their name** (31.12): he may rename them. Ask
  `Store.tieIds('Parent of')`, in `derive` `tieIds(d, 'Parent of')`: the Set of the ids that count (once, outside the loop).
  `TIE_IDS` lists the ids of each: the app's own (`lt_parent_of`) and, for six of them, the one of the sample data
  (`lt_parent`), with which most data began. A type of his own that has the name counts too. The siblings, "son of …"
  (`Store.tagOf`), the birth from "Had child", the members, the Family tab with its button in the bubble, and the `kin`
  limits ask it.
- He may have given the app's own one another meaning in a version before ("Teacher of"), with Born pointed at a fresh or
  hand-made "Parent of". So what the app's fact type uses decides (`USED_BY`: Born for "Parent of", or Had child when Born
  has none): one of the app's own that it does not use counts only if it has the name. Where no such fact type uses any, the
  name decides, and if none that he is shown has it, all of the app's own count. A type he made himself counts by its name
  only, as before. `lt_member` always counts: it was known by its id before.
- `ensureSeeds(d)` puts the built-in types into every document that is read: a fact type that is not there by its id, a tie
  type of which neither id is there, unless it is recorded as deleted under one of them. A role takes the first one in the
  list that counts: in a "Merge" the types of the file stand first, and the ties of a file from before there were facts have
  to find theirs. (In such a file only the deletion of the app's own id counts: after "Clear everything" it lists the types
  of the sample data, and the fact types that are new to it need theirs.) Where the app's own is there and does not count,
  the role of a fact type that is added stays without a tie type. `oneOfEach`: two rows with the same id become one.
- `spareTies(d)`: the second row that the versions before 31.12 added after a rename (or that an import brought), as long as
  nothing uses it and it is just as it came. **It stays in the data and is only not shown. Never delete it:** a deletion
  that the app makes by itself has the time of now and wins the next sync over what the other device did with that row, and
  `cleanReferences` then takes the tie type away from every role that uses it (that was the first version of 31.12; a review
  found it). **Nor make the two ids one**: he may have given the second one a meaning of its own.
- A fact: `{ typeId, date, dateEnd, dateMin, dateMax, dateEndMin, dateEndMax, where, participants: [{roleId,
  markerId}], details, note, sourceId, page, confidence }` plus the calculated `calc…` ends. On a journey a
  participant may also carry `joinAt` / `leaveAt` (a stop's id; absent = the start / the end): `normFact` keeps
  them and `cleanReferences` deletes one that no longer names a stop of that fact.
- `derive(d)` runs on every commit: Begins/Ends, moves (locations), links, then `deriveSiblings` (Sibling of /
  Half-sibling of from shared Parent of ties; one parent in common = half, the owner's rule) and
  `deriveMirrors` (a fact shown on the other marker: Son / Daughter / Father / Husband… by the owner's sex;
  every role mirrors unless `role.mirror === false`; word = `role.mirrorWord` or `defaultMirrorWord`).
- A dated "Had child" mirror gives the child its Born date when the child has no dated Begins.
- "They go there too" (`role.goes`): the fact's move is copied onto every marker named in that role
  (`mv.sharedFrom`); the mirror carries `placed`.
- Journeys (`factType.journey`, `fact.startAt` / `fact.endAt`, marker ids; both absent when not set):
  `deriveJourneys` runs after the "they go there too" places are in and adds to each traveller's moves an
  undated `<factId>~start` and a dated `<factId>~end` (`journeyOf`, `journeyStart` / `journeyEnd`, `sharedFrom`
  when the fact is on another marker). Travellers = roles with `goes`, plus the owner when `owner.kind === 'pin'`.
  Arrivals are judged against a snapshot of the moves taken before any start or end is added; starts are judged
  after the arrivals are in, so a second journey does not add a start where the first one's arrival already
  places the traveller. A traveller's own dated move after From and up to the arrival = left the party: no
  arrival, and their copy of the route move gets that date as its `dateEnd`. Starts are not judged by dates
  alone (28.1): `brings(k, j, T)` = journey k ends where j sets out and is not certainly later, so j gives T no
  start; `comesAfter(j, T)` = the journeys that follow j by place, whose moves do not count as "placed before
  From". Both read `journeyOrder(d)` (28.2): the pairs a before b with `who` makes both; not against known
  dates, not a journey and its longer one. The pairs come from `orderOf` (28.4), one traveller at a time: all
  the rows of that traveller's journeys with the fewest breaks (a break = the next journey sets out from
  somewhere else), found by taking states (journeys made as bits, the last one) in the order of their breaks
  and no further than the best; a pair is kept when it holds in every such row. That is what puts there and
  back in order. Falls back to `plain()` (pairs not on a loop) past 28 journeys or 200 000 states. The answer
  is kept (`orderMemo`) until the journeys change: places, travellers, "Part of", typed dates. `inLine(j, T)` = the journeys before or after j,
  whose route copies are not "a place of their own" in the left-the-party test. The final sort breaks a tie on
  one day by the order of the journeys; `Store.sortedMoves` is stable, so it keeps that order. Move ids must not contain `|`
  (map layers are keyed `markerId|moveId` and split on it).
- Stops (19.1): when a journey has stops with an arrival to go by (`j.stops`; `when(stop)` gives the date or the
  middle of its window), each traveller's copy of the route move (id = the fact id) is **removed** and replaced
  by legs `<factId>~leg0…` (`journeyLeg`), with a move `<factId>~at~<stopId>` (`journeyStop`) between them; the
  route marker's own move stays whole so the line is drawn throughout. A leg runs from the last Left (first:
  From) to the next Arrived (last: Until). No route on the fact: no legs, and the stop moves carry no `dateEnd`,
  so each lasts until the next dated move. A stop with no Left has no `dateEnd` and no leg after it. "Left the
  party" drops every journey move from that day on and cuts the one in progress. A journey with no stops takes
  the old code path untouched. `derive` runs before the solver has written a new stop's window, so the stop is
  placed on the second pass (the commit `applyWindows` makes).
- Who makes which part (19.2): `j.span(T)` gives `{ jp, lp }`, the positions among **all** the fact's stops
  (`j.pos`, dated or not) of the stop T joins at (-1 = the start) and leaves at (Infinity = the end). The leg
  into stop p is T's when `jp < p <= lp`; the stay at p when `jp <= p <= lp`, with no `dateEnd` at `p === lp`;
  the last leg and `~end` only when `lp` is Infinity. The `~start` of a joiner is the join stop's place, judged
  against the day the party arrives there. "Left the party" counts only own places dated after T's own first
  day (`since`). `jp > lp`: the route copy is removed and nothing is placed. The owner pin has no entry in
  `j.part` and makes the whole journey. Mirrors carry `joinAt` / `leaveAt`; `UI.partText(stops, p)` words them.
- "Part of" (19.3): `fact.partOf = { markerId, factId }` on the short journey (absent when not set; `normFact`,
  `cleanReferences` and `deleteMarker` keep it honest). **Every** journey-type fact is now passed to
  `deriveJourneys` (a long journey may have no start, end or stops). There `j.up` is the longer journey (a loop
  A → B → A is dropped), and a traveller whom an ancestor also names (`a.everyone`) is taken out of
  `j.travellers` and loses their copy of the short journey's move, **before** the snapshot, so it is not read as
  "left the party". `deriveJourneys` returns `covered` (`<factId>|<markerId>`) for the mirrors (`mi.covered`,
  `mi.partOf`). `Facts.partLinks(fS, tS, fL, tL)` matches places by marker in order and returns which slots
  are the same moment (`same`) or only inside (`dir`); it stores nothing.
- Words for a date (23.3): `said1(w)` / `said2(w)` give one end as text (the date, or its window). `derive` puts
  them beside every date that may be only a window's middle: `m.startKnown` / `m.startWhen` / `m.endKnown` /
  `m.endWhen`; `dateKnown` / `when` / `whenEnd` on each move (journey legs, stops and arrivals included, through
  `span(a, b)` and `j.arr.said`); `startKnown` / `startWhen` / `endKnown` / `endWhen` on each tie. Anything that
  prints `m.start`, `mv.date` or `link.start` must check the flag first. `whenLabel` says a window once when
  From and Until share it.
- `when(f)` merges typed ends with calculated ends and returns `{ date, min, max, lo, hi, known, knownEnd, … }`.
  With no date, `date` is the middle of the window (or its one end) for ordering only. `whenText` / `whenLabel`
  word a date or its window ("between X and Y", "after X", "before X").
- `sexOf(m)` falls back to a Sex / Gender field.
- Members follow their group (20.1): `deriveMembers(d, links)` is the **last** step of `derive` (it needs every
  marker's finished moves, and `m.start` / `m.end`, which `deriveMirrors` may still set). A membership = a derived
  tie whose type is in `tieIds(d, 'Member of')`, member = `fromId`, whichever
  fact type made it; never test `ft_member`. Only a pin member is carried. For a pin group each located move
  of the group that falls inside a spell is **copied** onto the member: id `<moveId>~in~<groupId>~<n>`,
  `viaGroup` (the direct group), `srcFact` (the fact it comes from, kept through nesting), `sharedFrom` (the
  marker that fact is on, or the group). For a group that is not a pin the copy is one move `atMarkerId:
  group`. The copies sit in `m.moves` like any place, so the map, `positionAt`, `whereRows` and the Gantt need
  no rule of their own for a copy. `copies()`: spells are merged where they overlap and cut to the group's
  life; `pieces` = each stay of the group cut to a spell; a copy is cut at the spell's ends (a `dateEnd` at
  Until). No copy from a fact that itself places the member (`named`: its owner and every role with `goes`).
  `place(M)` does a group's own groups first; ties on a circle are removed before anything is placed.
- Own place against the group's (20.3, replaces "the newest wins"). `mine` = the member's own located moves
  that the group does not also have by the same id (a shared journey gives both the same move ids). Each is
  judged in turn: `starts` = pieces that begin on its day (both undated counts) at another place
  (`samePlace`: same marker, same route, or points within 1e-6, a place "at" a pin being that pin's point).
  With `starts` and a pin group the grades decide (`rank`: high 4, reasonable 3, not graded 2, low 1, none 0;
  the own move's fact against the best membership tie in force that day): own higher = a block; tie higher =
  `o.overruled`, and `place()` filters it out of `M.moves`; equal = a record in `d.placeConflicts`
  (`Store.placeConflicts()`), `o.track = 'own'`, `o.unsure`, and a block with `conf`. A **block** `{ d, e }`
  = no copy from the own move's day to its Until, else to the next membership From after it (`joins`: every
  tie's From, also inside a merged spell), else for good; the piece after a block starts at `e`. A `conf`
  block does not remove the pieces inside it, it marks them (`track: 'grp:<groupId>'`, `unsure`), and ends
  early at the member's next own dated place. Not a block: an undated own move with no Until (its `starts`
  are dropped, or marked when in conflict), and a dated one at the group's place of that day. A second
  loop adds a block where the group's moves from a shared journey go on after the member's last one
  ("leaves at"). **Tracks:** moves on different tracks do not end one another; a move with no track ends
  both. That test is repeated in `map.js` `locationsAt`, `ui.js` `whereRows` and in `copies()` for a nested
  group's `segs`: change all three together. `d.placeConflicts` is derived and reset on every derive, like
  `d.links`. A group that is not a pin never conflicts (the own place is taken). A `journeyStart` move is
  not copied when any own move stands at or before the journey's first dated move. Year-only dates: an Until is
  taken to the end of its year (`Dates.toDays(x, true)`), a From to its start, so a copy dated at an Until
  sorts at the start of that year.
- Facts that apply to the members (20.2). `t.toMembers` on a fact type (not normalised: written as a boolean
  by the fact type window, like `journey`; absent on types never saved since). `f.except` = marker ids
  (`normFact` drops it when empty; `normalize` and `deleteMarker` clean it). `deriveMemberFacts(d, links)` runs
  after `deriveMirrors` and **before** `deriveMembers`, because a group's Ends may come from the group above
  it and `copies()` cuts spells to the group's life. `reached(idx, gid, f)` walks the membership ties down
  from the group (`memberIndex`: group id -> ties), skipping `f.except` and ties not in force on the fact's
  day (a year-only date counts as the whole year; no date = everyone); it does not use `groupsOf`, so
  members of any kind count (an area too) and a circle only stops the walk. Each reached member gets an
  entry in `mirrors` with `member: true` and `roleId: null` (every reader of `mirrors` shows it: the
  information, the editor's "From other markers", Timeline, Gantt), and `start` / `end` with `startVia` /
  `endVia` when no own fact begins / ends it. `Facts.reachedBy(d, gid, f)` / `Store.reachedBy(gid, f)` is the
  same walk for the editor (`{}` as the fact = every member there ever is).
- The Except box and places: in `deriveMembers`, `exc` (fact id -> ids). In `copies()` a seg whose fact
  leaves the member out is kept when dated (`out: true`, and `left` notes the fact's first day) and a block
  is added from that day to the next membership From, so the pieces are cut like a split and someone who
  rejoins during the stay is there; an undated seg of such a fact is not made. `out` segs are not counted as
  "the group says another place" for a conflict.

## js/relations.js

- Place conflicts (20.3) are not the solver's: `placeConflicts()` reads `Store.placeConflicts()` (found by
  `Facts.derive`). They are added to `Relations.conflicts()` (so the top-bar button and Library → Time gaps
  count them; both only use the length), to `markerConflicts(id)` by `memberId`, and to the panel as
  `placeCard` after the date conflicts. The internal `conflicts` array holds date conflicts only: everything
  else in this file that walks it (`conflictNote`, `infoOf`, the cards) must not be given a place conflict.

- Stage 1: date ties (`part` 'date'), the original time-gap solver, unchanged. Approximate gaps carry min and
  max offsets; `likelyOf` uses the midpoint when the most-likely length is blank.
- Stage 2: `solveWindows()`, a forward and backward pass over limit ties ('min' = not before, 'max' = not
  after). Every tie is used both ways. A fact with an until date has an implicit limit of its own (until is not
  before from, ids `own|…`). Windows are written only for dates a real tie touches.
  * `limitsOf(given, on)` collects the limits of one run (`{ given, auto, rels, also }`; `on` says which count, `also`
    are for the search for circles only), `windows(rels, likely)` does the passes and returns `{ W, rings }`. There is
    no limit on the number of rounds: circles are taken out first (next item). A limit neither of whose dates has moved
    since it was last looked at is skipped (`turns`, `seen`); the answer is the same, and big sets run several times
    faster.
  * Each end remembers what set it: `eBy` / `lBy` = `{ rel, back, r, src }` (`src` = the node it was read from).
    They point at each other in a ring: never `JSON.stringify` a node or a `by`.
- Circles (31.2). A limit says "head is not before tail plus a length". A way round that comes back to where it
  began and has added time contradicts itself whatever the dates are, and always holds at least one limit of his
  (`isMine`: a tie, a time gap, a role's date rule), because the app's own limits have no length.
  * `reckon(given)` is the way in, for `solveWindows` and for `preview` in the tie dialog. It collects the limits,
    has `sureRings` take out every circle that is certain, puts his ties in them into `left`, collects the limits
    afresh without those (the app's own hang on what is tied) and then runs `windows()`; a near miss met there goes
    the same way. It returns what `limitsOf` gives for the limits that count, plus `{ W, circles, left, guessed }`.
    The answer is exactly what the old solver gives on the same data without `left`.
  * `left` holds one name for each tie: `tieId(id)` (a time gap makes two limits and is one tie), for a date rule its
    `tie` (one tie, whichever fact begins or ends the marker in the role), and the picks that were dropped (next).
  * **The app's own picks.** Where several facts can begin (end) a marker, `spans()` takes the earliest (latest) dated
    one. `pick` names that choice, `sure` says that by what was typed no other fact can turn out to be it, `all` lists
    every fact of that kind. A limit that rests on a pick that is not sure carries `guess: [names]` and counts as long
    as one of them stands. In a circle with limits of his it is the pick that was wrong: the pick goes into `left`,
    every limit that rests on it falls away, nothing is reported, and `guessed` makes `solve()` look once more when
    that has moved a place. Circles that rest on no pick (`certain`) are taken out before any other is looked for, or
    a pick would hide a mistake of his.
  * **`also`**, limits for the search only, never for the windows: a parent does not begin after *any* fact that begins
    the child, picked or not, and a date rule "not after the Begins" / "not before the Ends" holds for every such
    fact. Without them a circle came and went from one save to the next, because leaving his limit out moves the
    other fact and with it the pick. **One save does not show this kind of fault: save the same data several times.**
  * `sureRings(rels, found)` finds the certain ones, looking at no date: every date starts at 0 and each limit adds
    the fewest days it can. Any number of calendar months stays within 4.392 days of 30.436875 a month, forwards or
    backwards, so the whole days of the average less 4 never say too much. In whole numbers, or rounding would make
    circles out of nothing. **Do not look for circles by running real dates round**: a pair of months against days
    that nearly fits hides the true circle at the moments one looks, and the wrong limits are blamed (tried).
  * `found(rings)` is told of each batch and returns `on`, the test of which limits still count; the count goes on with
    those from where it stands. That is sound because an end is only ever raised, so a ring in `eBy` has added time
    whatever the numbers were to begin with. Do not start afresh for each circle: with a wrong date rule every father
    makes one, each hiding the next (they come up one at a time), and 300 fathers took 0.8 s that way against 0.04 s.
  * What that count cannot tell is a near miss, months against days of almost the same length. `windows()` meets
    those: it looks for rings after 1, 2, 3, 5, 8, 12… rounds and `endless(ring)` follows each round by itself
    to see whether it settles. After 5000 rounds any ring is taken, so it always ends. Two kinds it does not get
    right, both only ever met in made-up sets, and the old version gave up on both: "3 months after" with "at most 89
    days after" (true in February) tied into a chain of gaps in years, months and days, whose latest side never
    settles, is called a circle; and "48 months after" with "at most 1460 days after" (true across a year like 1900)
    makes the second, softer pass say nothing at all.
  * `ringsIn(W, side)` reads the rings off `eBy` / `lBy`. `smallest(own, ring, on)` tells a circle with as few of his
    limits as still contradict each other, joined by the shortest ways along the app's own (`own` = those by the
    date they start from, `ownWays`, made once for a run; `on` = which of them still count).
  * The entry in `conflicts`: `{ key: 'circle:…', window: true, loop: true, soft: false, ring, rels, slots: [{ ref }],
    more }` (`circleEntries`). It begins at the limit he changed last. Circles made only by the same date rules of a
    fact type (one at every father and child) are one entry, the others in `more`. Its slots have **no E or L**:
    whatever walks `conflicts` must leave `c.loop` out before reading those (`linkCauses`, `conflictText`, `winCard` do).
  * `windowOf(ref).left` = his ties at that date that are left out (the editor's caption); `Relations.isLeftOut(id)`
    for the lists of ties. `limitLine(r)` is one limit in full, `roundText(ring)` "would have to be 5 years after itself".
- Conflicts: `Relations.conflicts()`; a closed window is `{ window: true, rels, slots }`, reported once on the
  nodes where two limits meet head-on (and, when there are any, only on nodes neither of whose ends was reached
  by working backwards: `meet`). A circle is the entry above; circles come first.
- Limits the app keeps by itself (`seqRels`, ids `seq|<markerId>|<slot>|<next slot>`): a journey with stops is a
  chain From ≤ Arrived ≤ Left ≤ … ≤ Until. They are added inside `limitsOf` on every run, their dates count as
  `tied` (so windows are written for them), `windowOf().auto` says an end is set by one, `governText` and the
  conflicts panel word them ("the order of the journey") and offer no Overrule. `isAuto(id)` is the test.
  A journey that is part of another, or has a part, gets its From ≤ Until link here even with no stops.
- `partRels` (19.3) turns `Facts.partLinks` into limits: "the same moment" is two limits, one each way (ids
  `part|same|<m1>|<slot1>|<m2>|<slot2>`), "inside" is one (`part|in|…`); always slot2 is not before slot1.
  Dates that disagree therefore close a window and show as an ordinary window conflict. `isPart(id)`.
- `windowOf(ref)` → `{ E, L, eBy, lBy, conflict, minTies, maxTies, left }`; `governText(by)`; `limitText`.
- The tie dialog: `Relations.pick(thisRef, { part, onDone })`, rows of `{ part, where: 'on'|'after'|'before',
  y, m, d, markerId, slotKey, verse, approx, lo, hi }` with one shared source, a "Reads as" line per row and a
  result preview. `convert(relId, part)` turns a zero gap into a limit (Library → Time gaps). The preview works on
  his limits plus the Earliest / Latest rows; a row that closes a circle reads "not possible: …" (31.2). A "The date"
  row counts there as its two limits (`gapLimits(rel)`, as in 28.5) while neither of its dates is known. The preview
  goes by the dates as they stand: what the save itself changes (a date that had none, which fact is the Begins or the
  Ends) it does not foresee.
- Automatic checks (22.1 to 22.3). `ownRels` now also covers every from/until fact with something typed at both
  ends (22.1). `lifeRels(given)` builds `life|<m1>|<slot1>|<m2>|<slot2>` and `kin|…` limits (slot2 not before
  slot1) on every run: a marker's span is its earliest dated `begins` fact and latest dated `ends` fact (`spans()`;
  what happens when that choice is wrong: "The app's own picks" under Circles); own
  facts inside it (not `t.outside`, which defaults to true only for `ft_named`); participants overlap it (the
  "not after their Ends" half is skipped for `begins` facts); `kin` from the ties of the types in
  `Store.tieIds('Parent of')`.
  The Until of a from/until fact is used only when it has something typed or a real tie; otherwise the From.
  These are **not** in `tied`, so no `calc…` window is written for a date no real tie touches, and
  `windowOf` blanks an end governed by one unless the slot is in `tiedKeys` (`quiet`). Settings `autoLife`,
  `autoKin` (`!== false` = on), ticked in Library → Time gaps, which then calls `Relations.solve()` and
  `Store.notify`.
- A time gap with no date at either end (28.5). `gapRels()` gives each active date tie whose two slots both
  have no date (and are not marked undeterminable) two limits, `gap|<relId>|min` and `gap|<relId>|max`, from
  `gapSpan(r)` (the gap's shortest and longest, widened to hold its own length). `givenRels()` = the stored
  limits plus these; `solveWindows` and the tie dialog's preview use it. They are not `isAuto`: `relOf(id)`
  gives the stored tie behind an id, so the conflicts panel offers Edit tie / Overrule on the time gap, and
  `relEnds` and `governText` read them. A slot with a typed earliest and latest has a `slotValue` (their
  middle), is anchored by `anchorEnds`, and never reaches here.
- One journey after another (28.2). `nextRels()` turns each pair of `Facts.journeyOrder` into a limit
  `next|<m1>|<slot1>|<m2>|<slot2>` (slot2, the later journey's From, is not before slot1, the earlier one's
  Until, or its From when its type has no Until); switch `settings.autoNext`. They are in `auto` and in `ties`
  (so both journeys' dates show their windows) and `seqRels(next)` gives each such journey its own From ≤ Until.
  `isNext(id)`; `isAuto` includes them; ids are read like `life|…` in `autoText` and `relEnds`.
- Where a date that is not known is placed (28.2): at the end of `solveWindows`, a forward pass over all the
  limits (`all`) moves each such date up to the place of what must come before it, capped at its own latest.
  Known dates and dates no tie touches do not move. A place that differs from `Dates.midpoint(E, L)` goes into
  `out` as `at` and `Store.applyWindows` writes it as `calcAt` / `calcEndAt` (in `CALC_KEYS` and the editor's
  `CALC`); `Facts.when` reads it before the middle. A date with no earliest (`floor(k)` false: only "before …") moves
  nothing and is brought down to what must follow it by a second pass (28.4); without that, one birth with only
  a latest put every journey of that person on the day of the latest. Skipped when a window has closed (a circle does
  not close one: its limits are left out).
- Date rules on a role (27.1). `roleRels(also)` builds, on every run, one limit for each rule of a role, each fact
  of that type (not `noRules`) and each participant in that role: `from` = the participant's Begins or Ends
  (`spans()`, shared with `lifeRels`), `to` = the fact's From or Until, `part` and the signed length straight
  from the rule, so it works like a stored limit and needs no swapping of ends. Ids
  `role|<factTypeId>|<roleId>|<ruleId>|<m1>|<slot1>|<m2>|<slot2>` (1 = Begins / Ends, 2 = the fact's date);
  `roleRule(id)` reads the rule back from the id (null when it is gone), `relEnds` knows the layout. A marker
  with no Begins / Ends fact gives no limit; an `until` rule on a type without `hasEnd` is skipped.
  **Unlike the lifetime limits they are in `auto`, so in `tied`**: windows are written for a date no other tie
  touches (that is the point: an untied birth closes at the father's death), and such a date is no longer
  `quiet`, so lifetime limits on it show too. They are also given to `ownRels` and `lifeRels` as ties (From ≤
  Until of a from / until fact they touch; its Until counts as touched). `isRole(id)`; `isAuto` includes them
  (no Overrule; the editor's `hasWin` opens the earliest / latest boxes). Wording: `governText` (forward:
  `limitText` + "(rule of the X fact type, role Y)"; worked backwards the part is flipped and the length
  negated, said from the other date), `roleText(id)` (one limit in full, used by the Gantt detail),
  `ruleText(u, hasEnd, who)` (the rule itself, used by the fact type dialog and the editor), `todoText`
  (a `rule` sentence added whenever a role rule is among `c.rels`). In the panel the line gets a "Fact type"
  button (`DataTab.editFactType`). Exported: `Relations.roleLimits()` (each has `status: 'active'`,
  `rule: true`), `roleText`, `ruleText`. `autoLead` / `autoText` are not called from anywhere.
- Second pass: `windows(rels, true)` makes `baseOf` take a known date at its most likely value. Nodes closed
  there and not in the first pass become `{ window: true, soft: true }` entries (`shutEntries(shut, soft)`),
  unless that pass meets a near miss that never settles;
  the panel heads them "The most likely dates are out of order".
- Editing a tie (21.1): `Relations.pick(null, { edit: relId })` opens the same dialog filled in. `rowOf(r)` is the
  reverse of `rowRelation`. The first row is the saved tie (`Store.updateRelation`, id and status kept); rows
  added are new ties. `thisRef` can be changed in the `.tie-this` box. `preview` leaves the edited tie out as it
  stands (`skipId`). In store.js `updateRelation` runs `anchorEnds` when the patch names `from` / `to`, and
  `applySolved` empties a reckoned date whose tie no longer touches it.
- Explaining a conflict (24). `winInfo` is the first pass's nodes and `softInfo` the second's; `infoOf(c)`
  picks one. `relEnds(id)` gives the two dates of any limit, reading the app's own from their ids.
  `traceEnd(W, ref, side)` follows `eBy` / `lBy` from date to date until an end that is the date's own;
  `reckonedFrom(ref)` then follows `derived.fromKey` towards the anchor. `conflictText(c, x)` is the one
  sentence, `conflictNote(ref)` the same for a date box or badge (`{ key, text }`), `markerConflicts(id)`
  the count for the lists. `linkCauses()` runs at the end of `solve()` and sets `c.cause = { key, ref }`
  when a far end of the conflict is reckoned through a date that is in another conflict.
  `showConflicts(focusKey)` draws root conflicts first, each followed by those that name it as cause.
- A group with no anchor (24.6): the fallback "any typed date anchors the group" leaves out every date
  that has a `derived` entry, and `Store.applySolved` clears any date that was derived and no longer is
  (unless pinned). So nothing reckoned survives as a typed date. `Relations.undetermined()` holds those
  dates; the editor captions them.
- The lifetime rule (design step C) is 22.2 above. The bar layout (step E) became the Gantt tab, `js/gantt.js`.

## js/editor.js

- `renderExcept(i, t)` (20.2): the Except box of a fact. Shown when the marker being edited, or (for a fact
  with a place) a marker in a role ticked "they go there too", has members, and the type is ticked "applies to
  its members" or the fact has a place (`f.where`, `t.placeFrom`, `t.journey`). Members come from the saved
  ties (`Store.reachedBy`), the fact's date from the draft. It sits in the Facts section, which may be closed
  (`.ed-body.hidden`): a test must open the section before measuring.

- **A step outside the form (31.6)**: on the map (a point, a border, a route, a stop, from a picture), or the dialog
  "Firm / rough edges". It ends by writing into one fact. Start it with `onTheMap(() => MapView.…(…, toFact(i, put)))`:
  `toFact` remembers the marker and the id of the fact, not its number, and says so when they are gone; `put` returns
  `false` when the fact has no place for it any more. `step` knows whether it still goes on, what would be lost (in
  words), and how to end it. Everything that takes the form away goes through `mayReplace()` (which asks about unsaved
  changes, or else about the step) or `leave()`. After a "no": `stay()`.
  `unsaved()` puts the same into words for an import (31.8, js/data.js), which closes the editor by its `all` event.
- **Who may have the map (31.16).** Either a step of the editor goes on there (`stepOn()`), or a drawing for a new marker
  (`pick.fresh` in js/map.js), which is none of the editor's. `pickPoint`, `drawShape`, `editShape` and `movePoint` drop
  whatever goes on there, without a question. So everything that starts a step asks first: `mayTakeMap()` when the form or
  another tool needs the map (`onTheMap` does it), `mayStart(what)` when a new marker will come out of it (`what`: what he
  wants to do) or another one opens with a step ("Change border here", without `what`). At the end of a step for a new
  marker MapView calls `mayOpen(what, again, drawn)`, because he can have typed something meanwhile (`again`: how he ends the
  step once more after a "no"; `drawn`: there is a drawing that is kept). After a yes both have closed what was unsaved.
  `askStep`, `askMap` and `askDiscard` only ask. Where two answers are needed, both are asked for before anything ends:
  otherwise a "no" to the second comes when what the first was about has gone.
- **A drawing for a new marker does not hold up the form.** While it is on the map, Save works and changes from a sync
  come in (`onMap` asks only for the editor's own step and the edges dialog). On the tablet the form can stand in front
  of it: after a "no" at Finish the form comes to the front, with what he wants to save, and the drawing waits behind it.
  So what closes things one by one has to take the form first: `App.back`, and `covered` in js/map.js for Escape.
  Minimised meanwhile, it has its way back in the yellow bar (`syncView` hands it to `MapView.wayBack`), because the bar
  lies where `#editor-pill` would be; on the other tabs it is the pill (class `in-bar`). A step of the form's own has no way
  back: the form returns when that ends.
- `park()` remembers how far down he was (`scrolled`) and `unpark()` puts it back: a hidden form answers 0, so `render()`, when a
  sync comes in behind a drawing, would take him to the top (31.16).
- A new marker that opens with an outline starts with an empty `savedSnapshot`, so it counts as unsaved from the start:
  Close asks, and `persistDraft` keeps it. One that has only a point does not (31.16).
- A new marker that he gives up leaves the data alone (31.16). It is only in the draft, and nothing stored can name it: ties and
  time gaps are refused until it is saved, and `cleanReferences` in js/store.js takes out whatever names no marker. Until then
  the editor called `Store.deleteMarker` for each one, and that commit moved the map's slider and wrote this window's data
  over what another window had saved.
- A border change from the earlier border, two ways into the same thing: `changeBorderHere(markerId)` (the
  button in an area's information; makes a new fact dated at the slider) and, on a fact with an empty area
  outline, `borderBefore(i)` / `startFromBorder(i, k)` (28.3). Both copy the whole `where` and call `startEdit`.
  `normWhere` drops an area with no corners on saving, so the empty outline only ever exists in the draft.
- Sections fold (`chronomap.editorSections`); facts show as summary lines until opened. Save keeps the editor
  open (a snapshot decides "unsaved"); the `calc…` fields are left out of that snapshot and kept on save.
- A fact of a type whose roles carry date rules (27.1) gets `.fact-rules` after its roles in `renderFact`: the
  rules in words (`Relations.ruleText` with the role named) and the tick that sets `draft.facts[i].noRules`.
- `dateField`: Earliest / the date / Latest, a ⛓ button beside each, "(tied)" placeholders, lines naming the
  governing tie and the window's width. Layout (23.1): the main row is `.row.date-main`, the two ends are
  `.approx-rows` > `.row.approx-row` (label `.approx-label`, box, ⛓); `.row > *` is `flex: 1`, so every button
  wrapper beside a box needs the `.narrow` rule for its row or it takes as much width as the box (that was
  the squeeze). The From / Until pair sits in `.ed-row.date-row`, which wraps below about 600px.
- `Dates.formatRange` words a ranged date as "between min and max" (23.5); `formatRangeFull` keeps the old
  "c. date (min – max)" for the conflicts panel only. Print `startWhen` / `when` / `whenEnd`, not the bare date.
- "Where and when" (23.4, 23.6, 23.7): `UI.whereItems(m, t, { plain })` gives the lines; `whereListHTML` wraps
  them for `markerInfoHTML`, and the editor's `renderWhere23` shows them (plain names, from the saved marker)
  as a section. A move from an `ends` fact (`mv.ends`) is worded "died here", not as a stay. Pins only. It walks
  `Store.sortedMoves(m)` and words each with `mv.when` / `mv.whenEnd`; a move with no `dateEnd` ends at the next
  dated move, else at `m.end`. `stayLength` is given only when both ends are known (`dateKnown`, `dateEndKnown`,
  `m.startKnown`, `m.endKnown`).
- The PC drawer ends above the map's time bar (23.2): `App.fitDrawer()` sets `--ed-bottom` to the bar's height
  while the Map tab shows (0 otherwise); called from `fitLayout`, `showTab`, the editor's `syncView` and a
  ResizeObserver on `.timebar` (which does not fire in the hidden test pane).
- On the tablet the editor is a full-screen view: `Editor.park()` hides it with the work kept while the map is
  needed, `unpark()` and the `#editor-pill` bring it back. Under `body.ed-side` (PC) `park()` does nothing. When
  `App.fitLayout` changes that class it calls `Editor.fit()`: a listener of the editor's own for a changed window ran before
  it, saw the old class, and left `body.editing` on beside a drawer (31.16).
- Draft autosave: `chronomap.draft`, `persistDraft`, `Editor.resume()`. It holds the draft, its `base` (below) and
  the message bar, without `moves` and `mirrors`. Save clears it as soon as the save is safe (`Store.settled`). When
  nothing took the save (31.5) it stays, as the only copy, always with `isNew` (the marker may not be stored at all) and
  with the `base` from before that save (`unstored`): what is stored is that older marker, so at the next start
  everything since then counts as his own unsaved change. (With the `base` from after the save the change was undone, as
  if the other device had done it.) When the draft itself does not fit he is told, once. It is left alone at a start
  where the spare store did not answer. Its `at` is the time of the last change in it, not of the last writing.
- After a crash an old kept edit can still be on the disk beside newer data, and Save would put its older text back. So
  each edit has a name (`edit`: from the first word to Save; one kept by a version before 31.7 has the empty name), and
  every copy of the data in the spare store names the edits that were saved (`edits`, `Store.savedEdit`; every start
  carries them on, or the first save after a restart would forget them). When a start took the data from there
  (`fromCopy`), what was kept of such an edit up to that time is thrown away (`Store.wasSaved`). An edit that he dropped
  is not noted, so after a crash it is offered once more.
- **A name belongs to one window.** A start that takes a kept edit over goes on with it under a new name and keeps the
  old one with its time in `goesOn`; Save notes them all. The window it came from may still be open and go on typing.
  Both simpler ways lost words when two windows were open and a crash followed: one time for all edits (as in 31.5), and
  one name in two windows (`t_random_two.py` in the test tools).
- The marker of a kept edit is not there: the edit is dropped only if the data has the marker on record as deleted
  (`Store.isDeleted`). Otherwise the data went back to an older state (31.13), and the edit is offered as a new marker. For
  the same reason a `base` that is newer than the saved marker does not count: every fact missing there would look as if
  the other device had removed it.
- `resume` joins what the saved marker has gained since; for an edit without a `base` (kept by a version before 31.1, or
  of a new marker) `inBoth` makes a cautious one. A new marker can be in Drive already, although no save of it is stored
  here: when a sync brings it, the draft stops being new at once. Otherwise Save adds the marker a second time, and Close
  deletes it on every device.
- Following the saved marker (31.1): `base` is the saved marker as the editor last saw it, `seen` its text,
  `arrived` = a sync changed it and the form does not show it yet. `setBase` sets all of them and the "unsaved"
  snapshot; call it wherever the draft is set from the store. `takeIn()` joins (`Store.joinMarker`) and **must be
  followed by `render()` at once**: every handler in the form knows its fact by its number in the list, and a
  removed fact shifts the numbers. For the same reason nothing from a sync is taken in while `midStep()` (a map
  step, a dialog over the page, `.ed-edges`), and a time gap saved during a map step waits with it (`heldBack`).
  The tie dialog may take both in while it is open: it holds no numbers. A sync only sets `arrived` and calls
  `takeInSoon()`, which waits while `inUse()`; `save()` always calls `takeIn()` first, because `updateMarker`
  records every fact missing from the draft as removed. `tell()` words the result into `news`, shown by
  `renderNews()` as `.ed-news`. A new part of a marker or fact needs its word in `MARKER_WORDS` / `FACT_WORDS` or
  the bar leaves it out.
- **Chrome sends a last `change` from the box being typed in when that box is taken off the page.** Its number may by
  then mean another fact, and the text of one note landed in the next one's. So `render()` remembers the draft its
  form shows (`shown`) and lets nothing through (`deaf`) while it takes down the form of another draft. A scripted
  `input` event does not set this off: test with `el.focus()` and `document.execCommand('insertText', false, 'x')`.
- Test it with two devices: a second copy of the app's scripts in a hidden frame with its own `chronomap.v1`, both
  syncing against a mocked Drive. The form follows after about 1.5 seconds without a key or a tap; to go faster,
  move `Date.now` forward in both windows alike, or the one left behind has the older edit and loses.
- `renderJourney(i)`: the "Starts at" / "Ends at" boxes and, between them, the places along the way, shown only
  when the fact's type has `journey`. Clearing a box deletes the key from the draft fact. A stop's two dates are
  ordinary `dateField`s bound to `facts.<i>.stops.<k>.date…` with slot `fact:<stopId>`; `approx.obj` tells
  `dateField` which object holds the boxes (a fact passes `approx.i`). Save, `Store.joinMarker` and the
  date check all walk `f.stops` as well. `UI.journeyText(j, html)` (`j` = the fact or its mirror) words it
  ("from Ur, by way of Carchemish, stopping at Haran (dates), to Shechem") for the fact line, the mirror line
  and the information panel. A marker row has two ✕: the chooser's own (clears the box, ignored) and the row's.
- `syncDraftFromStore` (after a time gap, an anchor, "undeterminable") is `takeIn()` and a redraw. A date that a
  time gap was working out and no longer does follows the store because its box could not be typed in, so it is
  untouched; before 22, Save wrote the old reckoned date back as a typed one.
- `renderPartOf(i)`: the "Part of a longer journey" box (value `markerId|factId`), offered from saved facts
  only; a journey whose own chain of `partOf` leads back to this fact is left out. Under it, one line per
  `Facts.partLinks` result, and on the long journey the list of its parts.
- `renderRole`: on a journey fact with stops, a role with `goes` shows a `.journey-part` row under each name
  ("joins at" / "leaves at", options numbered as in the places list).

- `Editor.open(id, slot)`: with a slot (`fact:<id>` or `…:end`, a stop's id works too) the fact is opened
  and its date box gets the class `flagged` (`flagSlot`, cleared when another marker is opened). The
  conflict caption under a date box is `Relations.conflictNote(ref).text`; "Show" calls
  `Relations.showConflicts(note.key)`.

## js/map.js

- Layers are keyed `markerId|moveId` with a `primary` map. Presence and location weights fade approximate dates
  (50 / 75 / 100; 60 flat; two copies while windows overlap).
- `presence(m, t)` and open ends (29.2). `Facts.when` gives a date with one end only as that end for all three
  of date, min and max, so a Begins known only as "before X" looked like "began on X" and the marker was hidden
  before X. `Facts.derive` now sets `m.startOpen` (Begins not known, no `lo`) and `m.endOpen` (Ends not known,
  no `hi`), absent when not so; a birth taken from a parent's mirror carries `open` for the same. `presence`
  then gives 0.6 on the open side instead of 0, and `Store.visibleAt` does not rule the marker out there. The
  same one-end collapse still holds for a move's dates (`locationsAt`) and for ties; not changed.
- Pins inside an area (`geo.inside`): `insideLayout()` spaces the rings from the room the outline gives:
  `clearance()` = pixels from the pins' centre to the nearest edge of the outline (the extent when there is
  one), less `PIN_R` 17, shared between the rings (`FAN_STEP` 36 down to `FAN_MIN` 18). Below that
  `upsertGroup()` draws one counted pin (`group|areaId`); `expandGroup()` zooms in by `lay.grow`. When the
  centre is outside the outline (a crescent) the bounding box is used instead. The fan offset is applied once,
  through `iconAnchor` in `pinIcon`; do not add a transform as well (that doubled it until 23 Nov 2026).
  The zoom-in animation does not run in the hidden test pane, so check `grow` by arithmetic. `refresh()` runs on `zoomend` while any such area is on screen, or more than one loose pin.
- Pins on one spot: `stackPins()` groups the loose pins (not `geo.inside`) whose centres are within `STACK_PX`
  8 pixels at the current zoom; `upsertStack()` draws one numbered pin (`stack|markerId|moveId` of its first
  member, or of the host: the member the others are located at). A stack is a group record like the area's
  (`isGroup`, plus `stack: true`), so `primary`, ties, the left list, `locate` and `expandGroup` treat both
  alike. `same` = every member at the identical point: zooming cannot part them, so the bubble has no zoom
  button and `expandGroup` opens the marker's information instead. `spread` is the pixel distance used to
  work out how far to zoom. Clustering over a wider radius is not built.
- Members on the shared pin (20.1): the host of a stack is also the group whose members are in it (`o.mv.viaGroup
  === it.m.id`); of several hosts, one that is not itself there as a member of another. `groupPopup` lists
  "Members elsewhere at this date": for every marker on the pin (and the area itself for an area's counted
  pin), the ties to it whose type is in `Store.tieIds('Member of')`, are active at the slider's date, and whose member has a
  pin of its own (`primary`) that is not on this pin.
- One of two places (20.3): `locationsAt` gives a move with `unsure` 60% and does not let a move on another
  `track` end it; `pinIcon` adds the "?" badge (`.grade-badge.pin-unsure`, top left; black on E-ink by its own
  rule, because the pin rule outweighs `body.eink .grade-badge`). A stack keeps `g.unsure` (ids) for the
  bubble. The host of a stack is also found by the membership tie itself (`hasMember`), since a member whose
  own place is the group's place has no copy with `viaGroup`.
- An area's name (30.1): `buildArea(..., label)` adds a non-interactive marker (`.area-name` holding a
  `.pin-label.area-label`, `zIndexOffset` -1000 so pins draw over it) to the area's feature group. `upsert`
  passes `{ name, lift }` only when `showLabels`; the label is part of the area's `sig`, so it is rebuilt
  when the name, the tick or the lift changes. `areaLift()` (from `refresh`): 0 = nothing inside, the name
  sits on the centre; a positive number = pixels above the centre, clearing the fan (`fanRing(n - 1) * step +
  PIN_R + 3`, set as the label's `bottom`); -1 = the pins share one counted pin, which names the area, so no
  label. `areaNamePoint()` is `Store.centroid` (now exported; the same centre the pins fan out from), or,
  when that lies outside the outline and nothing sits inside, the best of a 15 x 15 grid by `clearance()`.
  With a grade badge and no pins the label goes to the badge's point (the plain mean of the corners) with
  the class `under`. In `css/style.css` the E-ink rule for `.area-label` must stay after the one for
  `.pin-label` (same weight; the later one wins).
- Explicit edit modes: `editShape`, `movePoint` (`pick.type` 'edit' / 'move'). An area's `where` carries
  `extent`, `rough`, `extentRough`, drawn by `buildArea`.
- Every step on the map has a number (`pick.no`, `MapView.stepNo()`; 31.6), by which the editor knows whether the one it
  started still goes on. A step that goes on as another one keeps it: Fill and Trace (js/overlay.js) hand it to
  `editShape` as `opts.no`. Without that the editor takes the second half for somebody else's and does not ask.
  `pickHasWork` says in words what would be lost, or '': a drawing (an extent begins with a copy of the border: `began`),
  an outline that was changed or that Fill or Trace just made (`made`), a pin that is not where it was (`from`).
- A step that will open a new marker says which: `pick.fresh` is 'point', 'area' or 'route' (31.16). Fill and Trace get
  `true` for it from the picture's panel only, and hand it to `editShape` as `opts.fresh`. When such a step ends,
  `mayFinish()` asks the editor (`Editor.mayOpen`) before anything of it is touched, so after a "no" it goes on;
  `finishShape` works on the points of the step itself for the same reason. Three ways to end a step: `askStop()` only
  asks, for another tool that wants the map; `stopHere()` asks and ends it, for what he does without looking at the banner
  (Escape, Android's Back, the E-ink button, and "Reload" and "Open again" by `App.openAgain`); `cancelPick()` ends it
  without a question (Cancel and Clear in the banner).
- Escape (31.16) has one listener for the map, here, and none in js/app.js. It does nothing while a dialog or the full-screen
  editor comes first (`covered`), and it stops the event, so that one press does one thing: a panel at the side stays for the
  next press. A key held down (`e.repeat`) counts once. The dialogs listen for themselves (`UI.modal`), and only one of them
  takes the press: the newest in front, then a panel at the side, but none that the full-screen editor hides. The search box
  (`UI.markerSelect`) keeps the press for itself while its list is open.
- **The slider's ends (31.16).** `own` is the time of his markers (`Store.timeRange()`), `range` what the slider spans: a typed
  date makes it longer. `resetRange` runs at every commit. It leaves the slider alone where he has set it outside `own`, and
  in any case while a step for a new marker goes on (`pick.fresh`), because that gets its date only at the end. (Not for a
  step of the form: MapView hears of a change before the editor, so a step that the change ends would still be on, and the
  slider would stay behind for good, over an empty map.) It goes to his first marker when other data take the place of these
  (an `all` event that is no sync), and when the slider stood inside `own` and the new `own` no longer reaches it. A date
  outside `own` is not taken up again when the app is opened (`setState`).
- While `#map` has the class `picking` (`pickPoint`, `drawShape`) or `editing` (`editShape`, `movePoint`),
  the stylesheet gives every `.leaflet-interactive` `pointer-events: none`, except `.edit-vert` and `.edit-mid`
  (29.1). Without it a click on a pin never reaches the map (Leaflet markers do not pass clicks on) and a click
  on a route or an area is stopped by its information bubble (`_openPopup` stops the event), so nothing could
  be placed on top of one. A new handle for an edit mode needs its class added to that rule. `banner()` also
  closes an open bubble.
- `banner` / `hideBanner` park and unpark the editor. The banner has a box for typing coordinates
  (`UI.parseLatLng`). `goTo` falls back to `setView` when the target is the current centre (Leaflet's `flyTo`
  gives NaN there).
- Leaflet's `latLngToContainerPoint` rounds to whole pixels: use `project()` and `getPixelOrigin` for
  sub-pixel work.
- `getState` / `setState` serve session restore. Labels use `Store.nameAt(m, sliderTime)`.

## js/overlay.js

- A canvas layer fitted by an affine transform from 2 or 3 control points (`photo.georef`). Tools: flood fill +
  boundary for an outline, thinning + skeleton walk for a traced line. Nothing is guessed from outside the
  pixels clicked.
- The panel docks right and folds when its title is tapped; a new picture is placed in the free area beside
  it. A red status stays on screen when a picture fails to load. Off map and Delete buttons.

## js/graph.js, js/ties.js, js/network.js

- `fanOut()` groups links between the same pair and bends them apart (`FAN_MAX` 5; a bundle link "n ties"
  opens on click). Links are `<path>`.
- `UI.sizeGuard` / `GRAPH_LIMIT` 300 stop a huge graph being drawn by accident. Ties opens with nothing chosen.
- `viewCache` keeps the view across redraws; `home()` is reading size centred on the chosen marker.
  `UI.zoomTools` + `UI.zoomFilter` (buttons, no pinch).

## js/family.js

- Hourglass chart from Parent of and Spouse of ties (`Store.tieIds`). A unit is a person and their partners, with a child group
  per partner; pedigree above; brothers and sisters as leaf units in the root's row.
- Every unit needs `left: []` and `right: []` (a missing pair once broke the tree for anyone with siblings).
  Partners alternate left and right, ordered by marriage date, then first child's birth.
- Generations shown are typed, with All (`chronomap.family`).

## js/ui.js: where and when

- `UI.whereRows(m)` is the list as data (one entry per place: its move, where the stay begins and ends,
  which rule ended it, its length); `UI.whereItems` words it and `js/gantt.js` draws it. Change the rule
  in `whereRows` only.
- A move with `viaGroup` (20.1) is worded "with (group), as a member" in `whereItems`, in the Location line of
  `markerInfoHTML` and in the Gantt's place bars; "as a member" alone when the place is the group itself (an
  area). A single undated place is listed when it comes from a group (otherwise one undated place is not).
- A move with `unsure` (20.3) is marked "⚠ one of two places at this time" in the same three places, and
  `whereRows` ends a stay only by a later move on the same track or on none.

## js/timeline.js

- Chosen markers and layout in `chronomap.timeline` `{ ids, layout: 'list'|'lanes', mirrors, gaps }`. Rows are
  grouped by day; a date known only as a window gets its own row labelled with the window and is left out of
  the "… later" gap text.

## js/gantt.js

- Chosen markers, ticks and span in `chronomap.gantt` `{ ids, where, facts, mingle, mirrors, ties, gaps, t0, t1 }`
  (`t0` / `t1` are day numbers; null = the whole span, worked out from every date on the chart plus 4%).
- All HTML, no SVG. `.gt-axis` and every `.gt-row` are grids with the same two columns (`--gt-label`, then
  the track), so anything in the track is placed by `left` / `width` in per cent of the span. `.gt-over` is
  laid over the track column for the year lines and the relationship lines; those lines are placed in per
  cent across and in pixels down (each row's `offsetTop`), so they are drawn again when the rows' total
  height changes (a `ResizeObserver` on `.gt-rows`).
- `rowsOf(m)` builds the rows: `{ kind: 'm'|'g'|'w'|'f'|'x'|'t', key, label, sub | subHTML, s, e, span,
  slotS, slotE }` (heading, group title, place, own fact, fact from another marker, tie). `s` and `e` are
  `{ E, L }` day numbers: the earliest and latest a date can be, equal when it is certain, ±Infinity for a
  window with one end. Own facts take them from `Facts.when` (`lo` / `hi`); places, lifetimes and ties only
  carry min / max and the words, so `open()` reads "after …" / "before …" to know which end is open.
- `marks(r)`: hatched `.gt-box.maybe` from `s.E` to `e.L`, solid `.gt-box.sure` from `s.L` to `e.E` when
  that has length, `.gt-dot` for one certain date, `.gt-box.bad` when `e.L < s.E`. Never a middle date.
- `drawLinks` goes through every active relation. Own-fact rows and rows from other markers (`kind: 'x'`,
  which take their dates from the holding marker's fact through `Facts.when`) register `slotS` / `slotE`
  (`Store.refKey`s); a date can be on several rows, and the two nearest are joined. Both dates on the
  chart: the elbow line. One only: a stub (16px line, arrowhead, `.gt-lag.stub` label), grouped by row,
  side and direction. `part: 'max'` uses the two `L`s, everything else the two `E`s. The limits of a role's
  date rules (27.1, `Relations.roleLimits()`, `r.rule`) are drawn after the stored ones and marked "(rule)";
  the lifetime, journey-order and part-of limits are not drawn. A label on a line past 70% across gets
  `.left` (written to the left of the line) or it is cut off at the chart's edge. `drawDetail` lists a row's
  role limits with `Relations.roleText`.
- `onWheel` (on `#gt-body`, not passive): Ctrl = scale about the pointer, Shift / sideways / over
  `.gt-axis` = shift; anything else is left to scroll the rows. It sets `view` and `pref.t0` / `t1` at
  once, draws after 16 ms (a timer, since `requestAnimationFrame` does not run in a hidden pane) and
  saves after 400 ms.
- The marker bar colour is the CSS variable `--c` set on the row; `body.eink` forces it to black.
- A new tab needs: the button and panel in `index.html`, the script there and in `sw.js` `SHELL`, and in
  `js/app.js` a branch in `showTab`, in `showMarker`, in `onGlobalClick` (its `data-action`) and its
  `init()`. The tab itself is restored by the session code with no change.

## js/sync.js

- Google Identity Services token model, scope `drive.file`. Folder "Chrono Map": `chronomap-data.json`,
  `photos/`, and `chronomap-log-<deviceId>.json` per device.
- `run()` lists every data file the app can see, reads all of them before it changes anything, merges them, keeps the oldest and
  moves the others to the bin. **If one of them cannot be read, the sync stops there** (31.15, below).
- `getToken(mode)`: `false` | 'renew' | 'choose'. **An automatic sync never opens Google's window**; it sets
  the status to sign-in and waits for his tap.
- 'renew' passes `login_hint: settings.driveUser`, so `driveUser` must always be the account really in use:
  `whoAmI()` runs after every new token (`freshToken`), and `signIn()` clears `driveUser` first. (Until 23 Nov
  2026 it was asked once only, and every renewal went back to the first account ever used.)
- Returning from the background syncs only after 5 minutes away, with a 4 second delay. `sharedKey()` skips
  replace and upload when nothing changed. A watchdog (`runStarted`, `runNo`) frees a stuck run.
- When sync "works" but two devices differ, compare the "Google account:" line in Library → Sync first: two
  devices signed in to different Google accounts each sync happily to their own Drive.
- `mergeDocs`: after the newest copy of each marker is chosen, facts and stops with a `facts` tombstone are
  taken out of it (unless the newest record for that id is marked `back`). The copy keeps its stamp.
- Two copies with the same stamp can still differ (31.10): `cleanReferences` takes out what points to a marker that is
  not there, and a reckoned date replaces typed limits, both without a new stamp. Then the longer `enteredText` wins, of
  equally long ones the later in the alphabet: any rule will do that gives the same answer on both devices. With "the
  local one wins" each device kept its own for ever and both wrote the Drive file at every sync.
- `sharedKey` (is anything different?) is the sorted `enteredText` of every record, so neither the order of the records or
  of their keys counts, nor what the app works out. The windows of dates (`calc…`) can differ between two devices with the
  same entries: the solver starts from the windows it worked out the time before, and in rare sets (36 of 12,000 made-up
  ones, nearly all with limits that contradict each other) it goes back and forth between two answers for ever.
- `run` compares, and only if something is different normalises the joined document and compares again: a copy from Drive
  that names a marker which was deleted here is, without that, what is here already.
- **The first sync with a folder that holds data already** (31.14): what is here goes through `Store.newcomer` before it is
  joined (js/store.js), and `driveJoined` and `Store.anew()` are saved together with the result (`known`, in `replaceSyncDoc`):
  a crash in between must not leave a device that has his data and passes for a new one, or the other way round. On a device
  that uploads the first file, `driveJoined` is only set when the upload has come through. `other`: the folder that it has
  synced with before is not in this account.
- `signs` counts the sign-ins and sign-outs. A run from before one of them (`left()`) does not join, does not switch the sync on
  again, and does not write down whose account it was (`whoAmI`): he may have signed out to clear this device for itself.
  `syncPhotos(photosId, sent)` removes no image in Drive that the data file there still names, for the same reason.
- A sync that changes the marker open in the editor: see "Following the saved marker" under js/editor.js. While
  `replaceSyncDoc` runs, `Store.isApplyingSync()` is true, also for the solver's own events inside it.
- To test sync without Google: mock `window.fetch` for `googleapis.com` with one file held in a variable, put
  the fake token in place, reload (the token is only read at start; keep `driveSync` off across the reload so
  nothing goes to Google), then call `Sync.run` with `driveSync` on. Two devices are two saved copies of
  `chronomap.v1`, swapped with `Store.load()` and `Store.notify({ type: 'all' })`.

- `peek(mode)` (31.13) only looks at what is in Drive, for the page of js/rescue.js: it makes, changes and deletes nothing,
  neither there nor here. A sign-in given there is not kept unless it is his own account, or he goes on with what is there
  (`keepSignIn`): otherwise the next sync would send his data to the account he only looked at.
- `run` does nothing while `Store.stopped()`.
- **A data file in Drive that is there and cannot be read (31.15)** is never written over and never taken for no file. `run`
  throws `holdBack(unread, copies)` before anything is changed here or there, also when there is a second file that can be read.
  (`ensureFolders` may have written the folder's id by then, and `driveJoined` stays as it was, so the next sync that comes
  through is a first one or a later one as before.) `stuck` is what the screen goes by (`Sync.held()`): `kind` ('newer',
  'damaged', 'odd', or 'mixed' when the file can be read, but what comes of it together with the data here could not be:
  `Store.sound`), `files`, `changed` (when each was last written), `good` and `other` (how many can be read, and what these hold),
  `at`, and `may`. It stands through every further try, so that the line above the tabs does not flicker, until a sync comes
  through or he signs in or out; `lastError` goes at every try. The problems log has the reason, once, and one line for every
  further try (it keeps only 250).
- **The setting `driveUnread`** (the `kind`, or '') is the same for longer: it outlives signing out and opening the app again, until
  a sync comes through. Library → Backup and the sign-out ask by it (`unreadThere`, `onlyCopy` in js/data.js): nothing comes back
  from Google Drive then, and what is on this device may be the only good copy. Without it "Clear everything" promised a
  signed-out device that everything comes back. A 'newer' file is a good one, so it does not count.
- Coming back to the app starts a sync only when the last one was more than five minutes ago. While a file holds it back, one
  minute after the last try is enough (`LOOK_AFTER`): every try loads the whole file, but it may have been put right meanwhile, on
  his other device or in Drive itself.
- **Deleting the file in Drive by hand comes last** (`heldAdvice` in js/data.js), and only where the button cannot help: 'mixed' on a
  device with his own data (`own`), and a device without the button that is the only one left with data of his. Without the file
  the next sync takes everything on the device for new, the sample data too, and what he has deleted there of the things that
  come with the app counts on his other devices. Where something is on none of his devices any more, the page first says how to
  get an older version of the file back from Google Drive. The name of the file has to stay: `run` finds it by its name.
- **"Start a new file in Google Drive…"** (js/data.js, `heldAdvice` and `startNewFile`) is `Sync.startNew(files)`, an ordinary run with
  `giveUp`: everything is read once more; a file that can be read by then is taken in as ever; one that is not on the list, or
  is from a newer version, stops it as ever. First his data goes into a new file (or into the other one that can be read), and
  only then the given-up one to the bin, so that there is a whole file in Drive at every moment. Such a run waits for one that is
  on its way instead of being dropped. A **new** file may be started only by a device that has synced with this folder and shows his
  own data (`mayStartNew`): any other would bring the sample data in, or what it has deleted of the things that come with the app
  (31.14). But **beside a file that can be read** every device has the button ("Go on without this file…"): that file is taken
  in as at any sync, on a new device by `newcomer`. The sign-in is renewed before the question, because Google's window opens
  only right after a tap.
- **Nothing is deleted in Drive for good:** `toBin` sets `trashed: true`, for data files and images alike.
- `syncPhotos` removes no image in Drive as long as something lies aside on this device, or may do so because the spare store
  is silent (31.13, `keepsImages`), as `Photos.prune` does here. The question of the button for a new file asks by it, too.

## js/rescue.js

- The page that stands in place of the app when `Store.load()` answers false (31.13). What it may do goes through `Store`:
  `stopped`, `settle`, `unreadFile`, `readFile`. One way at a time (`act`); its answer stands under its button. "Open again" is
  never switched off, whatever hangs: breaking off does no harm at any point. It never shows or logs the words of
  `JSON.parse`, which quote the data, nor those of `normalize`, which are for a programmer: those are in the small print and
  in the file.
- The file ("Save as a file", `toFile`; Library → Backup uses it too): `{ notRead: 1, begun, usual, spare, why, version, at,
  log, photoData, markers: 'see usual and spare' }`.
  `markers` is no list on purpose: a version that does not know such a file refuses it instead of importing nothing.
  Import (Library → Backup) and "Go on with a backup file" take it when they can read one of the two texts.
- For `begun` it has a heading and words of its own ("The app does not open"): most likely only a corrected version helps
  then, and the questions say what happens if the app does not open with the other data either. With `stopped.copy` there is
  one way more, "Go on with the other copy…".

## js/room.js

- The notice `#room-bar` stands above the top bar. `App.fitLayout` measures it into `--bar-h`; `--top-h` is down to the
  end of the top bar, the notice included; the full-screen editor begins at `--bar-h`. Its states: `near` (80, 90, 95%;
  put away with ✕, remembered in `chronomap.roomSeen`), `spare`, `window` (NOT SAVED), `unread` (the spare store did not
  answer at the start, so the last changes are not on the screen), `both` (these two at once; without Export, because
  importing that file later would put older data over the newer), `gone` (the spare store holds less than it should),
  `copy` and `older` (31.13: one of the two copies could not be read; `older` when changes may be missing, and with a text of
  its own when data has come in while something lies aside, `room().back`). The line `empty` (31.13: his own data is not on
  the screen) is no notice of the store: it comes from the setting `startedEmpty`, also while the spare store is silent. It has
  words of its own then: what lies aside, and whether that is damaged, is not known yet. `held` (31.15: a data file in Google
  Drive cannot be read, so nothing is synced) comes from `Sync.held()`, with the event `chrono-sync`. OK puts it away for this
  `kind`, until the app is opened again or a sync has come through (`putAway`). A button there that leads to the Library lets the
  marker editor step aside first (`Editor.park`): on the tablet it fills the screen, and the page would open unseen below it.
  Their order: NOT SAVED, then what the start found, then `held`, then `spare` with its "nothing is lost", then `near`, then
  `empty`. (`held` goes before those that he cannot put away: otherwise he would never hear of it. After OK they are back.)
- Open in the list of the heaviest markers closes the box and leaves the question to `Editor.open`, as everywhere (31.6).
- `Room.say(saved, done)` waits for `Store.settled()`; `Room.info()` is the text of "What can I do?" and of Library →
  Backup. `beforeunload` asks before a change that is only in memory is thrown away; for the same reason a new release
  does not reload the page then (`isBusy` in app.js).
- To test: the browser pane has no limit near 5 million characters, so there only `ROOM` is reached (import `T-` markers
  with long notes). A storage that is really full, a spare store that refuses and a crash need a real Chrome without a
  window (`chrome --headless=new --remote-debugging-port=0 --user-data-dir=...`), steered over its debugging port with
  Python's standard library; `Storage.overrideQuotaForOrigin` makes IndexedDB full (Chrome remembers the old limit for
  about half a minute: set it before the page opens).

## js/photos.js

- Bytes in IndexedDB (`chronomap-photos`), records in the Store. `tx()` reopens the database once if the
  connection was dropped; `available` says whether storage works. `prune()` is incremental. Deleting a picture
  removes its overlay.
- Written with `durability: 'strict'` (31.7): on the disk before the marker that shows the picture is saved.
- A failed write is told by `onabort` only: at `onerror` the transaction does not know its error yet, and callers got
  `null` (31.5). `prune` deletes nothing at a start where the spare store did not answer, nor while something lies aside
  (31.13): the record of a picture may be in there. It goes at a later start then.
- `exportAll(true)` and `putAll` work without `init` (js/rescue.js): the first gives every picture, also those without a
  record, the second only writes. Both give up after 20 seconds without an answer, because the picture store lies in the
  same IndexedDB as the spare store: when one is silent, the other one often is too. A picture that cannot be read is left
  out of a file, and its id goes into the list `bad`: he is told how many there are.

## js/log.js

- `Log.add(kind, msg)`; keeps the newest 250 lines in `chronomap.log`; `chronomap.alive` classifies how the
  previous session ended. Shown in Library → Problems log; "Load the logs of my other devices" reads the Boox's
  log on the PC after a sync.
- AGENDA section 11 (log read 19 Dec 2026): on the Boox the page gets `pagehide` soon after it is hidden and
  starts afresh later; no errors. Since 11.6 `pagehide` writes a `closed` line (how long off screen, or
  "while on screen"); a page closed while visible gets `pagehide` before `visibilitychange`, so the hidden
  line is skipped once `alive.closed` is set. The start line says installed app or browser tab. Kind `back`
  lines come from `App.initBack`.

## js/app.js

- Start (31.5): `Store.ready(App.init)`, a moment after the page is there, when the spare store has answered. So that an
  E-ink screen shows no dark page in that moment, a line at the top of `index.html` sets `body.eink` from the stored text.
- `init` ends early when `Store.load()` answers false (31.13): the page of js/rescue.js, and the service worker, so that a
  corrected version still comes in and reloads the page. The map, the editor, the picture library and the sync are not
  started then. `init` can come a second time in the same page. If a later step fails and there is data of his,
  `Store.giveUp` brings the same page. The last step is `Store.started()`: only from there on is anything saved, so a new step
  of the start goes before it. "Start-up error" is left for a start without the map library, or without his data. In the
  second case the map may work all the same, so `started` is called there, too: what he enters is saved.
- Size: `App.size()`, `chronomap.size`. Sidebar fold: `chronomap.side`. Session restore: `chronomap.session`
  (12 hours) through each tab's `getState` / `setState`.
- `gotoMarker` / `backHTML`: the trail when a tied name is tapped in a marker's information.
- Android's Back (11.7): `App.back()` closes the newest open thing and returns what it did in words; the order
  is `UI.topModal(false)`, the full-screen editor (`body.editing`), a step on the map (`MapView.stopHere()` asks
  first), `UI.topModal(true)` (side panels), `MapView.closeBubble()`, then a parked editor (`Editor.isParked()`,
  unpark) or the PC drawer. (The editor before the step since 31.16: a drawing for a new marker can wait behind it.)
  `UI.modal` keeps the open dialogs in `modals`; a new kind of overlay that is not a
  `UI.modal` must be added to `back()` or Back will pass it by. `initBack` (Android or a coarse pointer only)
  keeps `BACK_STEPS` history entries `{ cmBack: n }` under the page, topped up in capture-phase touch, click
  and key handlers and never from `popstate`: Chrome skips entries added without a touch, and does not count
  an earlier touch straight after a Back. `popstate` with a lower `cmBack` is one press of Back. To test:
  call `App.back()` directly; for the entries, `resize_window` preset mobile (it sends an Android user agent),
  reload, dispatch a `pointerup`, then `history.back()`. The real button's skipping cannot be tested there.
- Offline cache: skipped on localhost (see `tools/dev_server.py`); on the live site a new release reloads the
  page by itself unless something is being edited or drawn, and never on the very first install. A button that opens
  the app again calls `App.openAgain()`, not `location.reload()`: that asks first when something is being drawn (31.16).

## js/isbn.js

- Open Library first, then Google Books (the keyless Google quota can run out: HTTP 429).
