# ChronoMap

A map that moves through time. Put people, places, events, documents, borders and routes on a map,
give each one dates and positions, tie them together, and scrub a time slider to watch them appear,
move and disappear. Built for learning from historical texts; works just as well as a case board.

## Running it

The app is published at **https://shanethompson018.github.io/chronomap/** from the `main` branch of
github.com/shanethompson018/chronomap (GitHub Pages). On the PC, open the Start menu and type
**Chrono Map**: the shortcut opens that address in its own Chrome window. On a tablet or phone, open the
address in Chrome and choose *Add to Home screen*.

Opening `index.html` straight from this folder still works for development, but that copy has its own
separate data store and cannot sign in to Google (the client ID is tied to the published address and to
`http://localhost:8765`, which `py -3 tools/dev_server.py` serves for testing; that test copy keeps no
offline cache, so a changed file always shows at once).

The Start Menu shortcut lives at `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Chrono Map.lnk`.
To recreate it, run this in PowerShell from this folder:

```powershell
$p = (Get-Location).Path; $ws = New-Object -ComObject WScript.Shell
$s = $ws.CreateShortcut("$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Chrono Map.lnk")
$s.TargetPath = "C:\Program Files\Google\Chrome\Application\chrome.exe"
$s.Arguments = '--app=https://shanethompson018.github.io/chronomap/'
$s.WorkingDirectory = $p; $s.IconLocation = "$p\assets\chronomap.ico,0"; $s.Save()
```

Publishing a change: commit and `git push origin main`; GitHub Pages redeploys within a minute and
open copies of the app show a "Reload" notice.

* It needs an internet connection (the map tiles and the two libraries, Leaflet and D3, load from the
  web). Your data never leaves your computer. Base maps come from Esri and OpenTopoMap; OpenStreetMap's
  own tile server is not used because it blocks pages opened from a local file.
* Everything is saved automatically in the browser you use. Use **Data → Export JSON** to keep a backup,
  move to another computer, or share a dataset. **Import JSON** brings it back. An import counts as a
  change made now: with sync on, everything the file holds also replaces the same items on your other
  devices at the next sync, even where they were changed after the file was made. With *Merge*, what the file holds
  takes the place of the same items here, and everything else stays as it is, your fact types and tie types too. If the
  marker you are editing has unsaved changes, the app asks before it imports.
* **Room.** On each device there is room for about 4,600 KB of data; images are kept elsewhere and do not count. Only
  what you entered is stored; what the app can work out from it, it works out again when it opens. Library → Backup says
  how much room your data takes. From 80% on, a line above the tabs says so too. When it is full you can go on working:
  instead of "Saved" the app says "Kept in the spare store", a second place on the same device from which your changes
  are put back when the app opens. *What can I do?* in that line shows which markers take the most room and how to make
  some. Only when that place is full too does it say NOT SAVED: then press *Export*, and do not close the window.
* **After a crash or a power cut** everything you had saved is there, as long as the disk of the device is not full.
  Chrome itself puts saves on the disk only minutes later, so the app also puts each one into the spare store, where it
  is safe at once.
* **If the app cannot read your data** when it opens, it takes the second copy, the one in the spare store, and a line
  above the tabs says so. If it can read neither, it stops at a page that says so. It changes nothing then, deletes no
  image and sends nothing to Google Drive, however often you open it. On that page you can open the app again (a
  corrected version of the app reads the data as before), save the data and your images as a file, or go on with what is
  in Google Drive, with a backup file, or with an empty app. What could not be read stays on the device, and you find it
  under Library → Backup: there the app can try to read it again later, and joins it with your data. If the app cannot
  read the file in Google Drive either, see "If the app cannot read the file in Google Drive" below.
  The same page comes when the app can read the data but does not open with it. If the second copy is not the same then,
  you can go on with that one, too.
* **In an empty app that you have started from that page**, a line above the tabs says that your own data is not on the
  screen. What you enter there is added to your own data when that is back. The categories and types that come with the app
  can be changed there, but not deleted. Where you had changed one yourself before, your own version counts again then.
* The first time it opens it shows a sample dataset (the American founding era). On your first device, clear it away with
  **Library → Backup → Clear everything**. On a further device just sign in to Google Drive: the sample data gives way to
  your own by itself.
* **Clear everything** (Library → Backup) deletes all markers with their facts, time gaps, sources and images, and the
  categories, fact types and tie types you made yourself. Those that come with the app are there again as at the very first
  start, so you can enter something at once. Where it counts depends on the sync, and the question before it says so:
  * if this device syncs, it counts everywhere: on this device, in Google Drive and, at their next sync, on your other
    devices;
  * if it is signed out, or has never synced, it counts only on this device. When you sign in, everything that is in Google
    Drive comes back. Only what you entered on this device since its last sync is gone for good;
  * if the app could not read the file in Google Drive at its last try, do not count on anything coming back from there. What is
    on this device may be the only good copy of your data then: do not clear it.
* **Load sample data** (Library → Backup) puts the sample dataset in place of everything on this device, and only there.
  While a device syncs, the button is not shown: sign out first (Library → Sync → Sign out). When you sign in again, the
  sample data gives way to your own.
* If you delete one of the app's own categories or types on a further device **before its first sign-in**, that does not count
  against your data in Google Drive: it is back after the sign-in. Delete it again then, and it is gone everywhere.

## Same data on every device: Google Drive sync

Press **☁ Sync** at the top right (or Data → Google Drive sync → Sign in with Google). The app asks Google
for one narrow permission, "see and manage files this app creates", and keeps a **Chrono Map** folder
in your Drive with `chronomap-data.json` and a `photos` folder. From then on:

* changes sync a few seconds after you make them, when the app opens, when it comes back to the
  foreground, and whenever you press the button;
* each marker, tie, category, source and photo is merged separately: the newest version wins, so edits
  to different things on two devices both survive, and a deletion on one device is not undone by the other.
  A change counts as newer than what it changes, even if the clock of that device is wrong;
* a fact you remove from a marker, a place you take off a journey, and the time gaps that went with
  them stay removed on every device, even if the other device still held the older marker. Dates the
  app works out by itself never count as a change of yours;
* a marker you have open in the editor follows the sync too. What your other device added, corrected or
  removed goes into the form beside your own unsaved changes, and a bar above the form says what came.
  If both devices changed the same box, yours stays and the bar shows both: Save keeps yours, Close
  keeps the other. Only a fact you remove yourself counts as removed by you;
* a device that still shows the untouched sample data, or that you have cleared only for itself, takes whatever is in Drive
  at its next sync;
* Google's sign-in lasts about an hour at a time. When it lapses the button says "Sign in"; one click
  (and sometimes a short Google popup that closes itself) renews it. Allow popups for the site if the
  browser blocks that window.

**If the app cannot read the file in Google Drive,** it never writes over it. Nothing is synced then, and nothing is changed,
neither in Google Drive nor on the device: a line above the tabs says so, and OK puts it away. What you enter stays on the
device. The app tries again at every sync, and goes on by itself as soon as it can read the file. Library → Sync says what is
the matter and what you can do:

* **A newer version of the app has written the file.** The file is good. Open the app again, so that it updates on this device
  too.
* **The file is damaged.** On a device that shows your data and has synced with this Google Drive before, there is a button
  *Start a new file in Google Drive…*. It says how many markers this device holds and from when the last change is, and asks.
  Then the data of this device goes into a new file, and the damaged one goes to the bin of Google Drive, where it stays for
  30 days. The same goes for images there that this device does not know. What only your other device has, images too, is added
  at its next sync. On a device that does not show your data, a new one for instance, there is no such button: do it on your
  other one. (If there is a second data file in Google Drive that the app can read, every device has the button *Go on without
  this file…* instead. It says what that second file holds.)
* **The file is not cut off, but something in it makes no sense to the app.** Open the app again first, so that it updates. If
  that does not help, use the button.

Do not clear a device as long as the app cannot read the file: what is on it may be the only good copy of your data. And if
something of yours is no longer on any of your devices, do not press that button yet: Google Drive usually still has the older
versions of the file, for about 30 days. On a computer, open the Chrono Map folder in Google Drive, select
`chronomap-data.json`, and choose More (⋮) → File information → Manage versions. Download the newest version first and keep it:
somebody may still be able to repair it. Then download the one before it, and put that one back in the same place with *Upload
new version*. The file has to be called `chronomap-data.json` there, as before. Then press *Sync now* in Library → Sync. (Images
that this older version does not know, and the device neither, go to the bin of Google Drive then.)

Images that are no longer in your data go to the bin of Google Drive, too, and are not deleted at once. For 30 days you can still
get one back: restore it there, download it and add it to the app again. (The next sync moves the restored one to the bin once
more.)

Signing out (Data tab) only stops syncing on that device; nothing is deleted. Removing the Chrono Map
folder from Drive removes the shared copy; each device keeps its own.

The Google side lives in a Google Cloud project owned by the same account; its client ID is in
`js/config.js` and is tied to the site address, so a copy of the app elsewhere needs its own.

## On a tablet or e-reader (Boox Note Air and similar)

* **E-ink mode**: the ◐ E-ink button at the top right switches to a white, high-contrast theme with no
  animations, larger buttons and the Light gray base map. It turns itself on when the app detects a Boox
  or other e-paper device, and the choice is remembered. On the Boox, set the screen refresh mode to
  "Speed" or "X" for map panning.
* **Installing as an app**: when Chrono Map is served from a web address (not opened as a file), Chrome
  offers *Add to Home screen* (Android) or an install icon in the address bar (PC). The installed app
  opens full screen, starts offline, and caches its own files; only map tiles need internet. When a new
  version is published, a "Reload" notice appears.
* **Size: A− and A+** in the top bar make every letter, box and button smaller or larger together, from
  90% to 200%. The choice is kept on each device, so the tablet and the PC can differ. In E-ink mode
  anything you tap is at least finger-sized.
* **The page stays put.** The app itself never zooms or slides under your fingers; only the map zooms
  with a pinch. Every tab is exactly as wide as the screen.
* **☰ folds the left panel away** on the Map, Ties, Network and Family tabs, so the map or drawing takes
  the whole width. Tap it again to bring the panel back.
* **Drawings** (Ties, Network, Family) open at reading size: everything when it fits, otherwise centred
  on the chosen marker. Drag with one finger to move around. **+** and **−** change the size, **⌂** returns
  to reading size on the chosen marker, and **Fit** shows the whole drawing. Pinching is off in the
  drawings; on a PC the mouse wheel still zooms.
* **The marker editor is its own page on a tablet.** (On a PC, meaning a wide screen with a mouse and
  E-ink mode off, it is a drawer at the right-hand side and the tab stays in view beside it.) On the
  tablet, New marker and Edit open a full-screen view. When a step needs
  the map (Place on map, Move pin, Draw, Edit border, the 🎯 buttons) the editor steps aside with your
  work kept and returns by itself when the step ends. **Minimise** does the same by hand, and a
  *Back to editing* button brings you back. (On the map, while you are drawing a new marker, that button is in
  the yellow bar.) The box you are typing in stays above the keyboard.
* **What you draw goes to the marker and the fact you started it from**, whatever you do in between. If you open
  another marker, close the editor or press another drawing button while you are still drawing or moving a pin, the
  app asks first.
* **A drawing is not lost without your yes.** If a marker has unsaved changes and you press + Area, + Route or
  + Point, the app asks about them before you draw, so that you can save that marker first. If you change something
  in a marker while you are drawing, it asks at Finish: Cancel keeps both, the changes and the drawing. Save the
  marker, then press Finish again. A finished new area or route counts as unsaved until you save it; if the app is
  closed before that, it is there again the next time. Two things still take a drawing away at once: Cancel and
  Clear in the yellow bar. And one that is not finished is gone if the app is closed in the middle of it.
* **Placing on top of what is there.** While you place a point, draw a route or an area, or move a pin
  or a corner, the pins, routes and areas already on the map let your click through, so the new one can
  go exactly where another already is. Their information bubbles open again when the step ends.
* **Back stays inside the app (tablet).** Android's Back, by button or by swipe, closes whatever is open:
  a dialog, a step of placing or drawing on the map, a side panel, the marker editor, an information
  bubble. It asks first where typing or a drawing would be lost. (On the PC the Esc key closes a dialog or
  ends a drawing in the same way.) When the editor is minimised, Back
  brings it back. With nothing open, Back does nothing and a short note says so; leave the app with Home
  or the task switcher. Before, Back left the app and Android closed it, so it started afresh next
  time. One gap: Back pressed before the screen has been touched at all after opening still leaves.
* **Tied names are links.** In a marker's information, tap the name of anyone it is tied to and that
  marker's information opens, with a **← Back** button to where you came from. On the Map tab, a marker
  with nothing placed on the map shows its information in a dialog.
* **Library tables become cards** on a narrow screen: one labelled, full-width box per line.
* On narrow screens the details panel in the Ties, Network and Family tabs slides over the drawing and
  has a ✕.
* If something is still too small or does not fit, Library → Backup shows a line beginning *This
  screen:* with the numbers that describe the device. Send that line with the report.
* **If the tablet stops the app in the background.** Android, and the Boox in particular, may stop an
  app that is not on screen, for example while you read in another app. Chrono Map is built to make
  that harmless:
  * Within twelve hours it reopens **where you were**: the same tab, the map's place, zoom and date,
    and the marker chosen in the Family, Ties and Network tabs. After twelve hours it starts afresh.
  * **A marker you were editing is kept** as you type, saved or not. When the app reopens, the editor
    comes back with your text and a note; press Save to keep it or Close to drop it. If your other
    device changed that marker in the meantime, those changes are in the form too, and the bar says so.
  * Coming back is quiet: no sync unless the last one was more than five minutes ago, and a sync that
    finds nothing new changes nothing on screen. The Library never rebuilds a box you are typing in.
  * Google's sign-in lasts an hour, and renewing it opens a Google window. The app never does that by
    itself: the Sync button shows **Sign in**, and one tap renews it. Your changes are kept on the
    device meanwhile and go up at the next sync.
  * On the Boox, also look in Settings → Apps for the setting that freezes or optimises apps in the
    background, and exempt Chrome and Chrono Map from it. (The wording differs between Boox versions.)
* **Problems log** (Library → Problems log). Each device keeps a short record of how the app has been
  running: when it was opened and how the session before ended (closed, stopped in the background, or
  stopped while on screen), when it was hidden and shown again, every error, and every sync. It holds
  none of your markers, facts or sources. *Copy* and *Save as a file* take it out. A sync also puts a
  copy in the Drive folder, so on the PC *Load the logs of my other devices* shows the tablet's log.

## The six tabs

### Map
* **Time slider** at the bottom. Drag it, press ▶ to play, step by day/week/month/year/decade, or type a
  date in the box (`1776-07-04`, `1776`, `44 BC`) and press Enter. The date can also lie outside the time of
  your markers; the slider stays there until you move it or open the app again.
* **Show all times** ignores the slider and shows every marker at its latest location.
* **Ties** draws dashed lines between tied markers that are both on the map right now.
* Click a marker for its bubble (scrolls). The **Edit** button opens the editor; the other buttons
  jump to the Network or Ties view with that marker.
* **+ Point / + Area / + Route** on the left: click (or click several points) on the map to create a marker
  with a first "Located at" fact at the current slider date. Areas are for borders and regions; routes for
  journeys.
* The left list shows every marker; greyed ones are not on the map at this moment. Clicking one jumps
  the slider to when it first appears. Categories and the source dropdown filter what's on the map.

### Ties
"Everyone joined by one kind of tie." The tab opens with nothing chosen, so the whole graph is never
drawn by accident. Pick a tie type (e.g. *Signed by*) and optionally a centre marker
(e.g. *Declaration of Independence*) to see just that group. Directed tie types are drawn as a
hierarchy (family tree, org chart); undirected ones are scattered randomly. Drag nodes around, scroll
to zoom, click a node to read about it. Several ties between the same two markers fan out as curves,
each with its own label and badge; more than five are drawn as one thick line with the count ("8
ties") that opens into the fan when clicked and closes on another click. The Network tab draws the
same way.

### Network
Pick a centre marker and a number of degrees of separation. 1 shows its direct ties; 2 adds the ties of
those markers; and so on. Untick tie types or categories you don't want to see. **Saved views** remember
a whole set-up (centre, degrees, filters) under a name. In the Ties, Network and Family views, a
drawing of more than 300 markers shows its size and a *Draw it* button instead of drawing at once.

### Family
A family tree drawn from the *Parent of* and *Spouse of* ties, around one **root** person: parents and
grandparents above (as far up as the *Up* setting), brothers and sisters beside, partners next to each
person and their children hanging from the line between them (down to the *Down* setting). The first
partner sits on the person's left and the second on the right; a third sits beyond the first, a fourth
beyond the second, each joined to the previous partner by a dotted line, with their children hanging
below them. Partners are ordered by marriage date, else by the first shared child's birth, else as
typed. A solid line joins spouses; a dashed line joins two people who only share a child. Boxes show the portrait or
icon, the name, the Begins and Ends dates and the sex. Click a person for their details; double-click
to make them the root. The 🌳 Family button in a person's bubble opens the tree on them. *Up* and
*Down* are typed numbers of generations, or *All* (the default) to follow the ties as far as they go;
a tree of more than 300 people shows its size and a *Draw it* button rather than drawing at once.

### Gantt
The chosen markers as bars over one line of time, the way Primavera P6 draws activities. Add a marker in
the left panel, or press 📊 Gantt in a marker's information. Each marker is a block: its lifetime as the
heading bar, then a row for every place it is (**Where and when**), every dated **fact** (its own, and
those other markers hold about it) and every **tie** to another marker. Each group has a tick in the left
panel. Beside every bar its dates are written in words.

No date is given a made-up middle. A bar is **hatched** over all the time it can cover (from the earliest
it can begin to the latest it can end) and **solid** where it is certain (from the latest it can begin to
the earliest it can end). A single date that is certain is a diamond; one with a range is a hatched bar.
A fact that ends before it begins is a red dashed bar. **Time gaps and limits** are lines with an
arrowhead from the date they start from to the date they set: solid for a time gap, with its length;
dashed for a limit ("not before", "not after"). When the other date is not on the chart, a short arrow
stands at the date that is, with the other date's name beside it. A limit that comes from a date rule
on a fact type's role is drawn the same way and marked "rule".

The tick **Where and when and facts in one list** puts places and facts under one heading in date order;
without it each has its own heading.

Tap a row to read it in full above the chart, with every time gap and limit on its dates. The span shown
is changed with the buttons **Whole span**, **Earlier**, **Later**, **Wider** and **Closer**, or with the
mouse wheel: turned on the strip of dates, or with Shift held, it moves earlier and later; with Ctrl
held it goes wider and closer. A plain turn over the rows scrolls them. The markers, the ticks and the
span are kept on the device.

### Timeline
The facts of one or more markers in date order, as a list you scroll. Add a marker in the left panel,
or press 🕒 Timeline in a marker's information. Each date is a row on the spine with its facts beside
it; facts on the same date share a row, and the time that passed is written between rows ("130 years
later", no finer than the dates themselves). Facts with no date come last. A card with a dashed edge
is a fact written on another marker that names this one.

With several markers there are two layouts: **one list** (everyone's facts together, each card naming
its marker) and **side by side** (a column per marker with the names fixed at the top, to compare
lives). In one list, a fact whose own marker is also on the timeline is shown once, not twice. The
arrows beside a name change the order of the columns, ✕ takes a marker off, and tapping a name in the
left panel jumps to that marker's first fact. Tap a marker's name on a card for its information, or a
tied name to see that marker and add it to the timeline. The markers and layout chosen are remembered
on each device. Nothing is added to your data.

### Library
A strip of sub-tabs, one section at a time: Sync, Time gaps, Sources, Images, Categories, Fact types,
Tie types, Markers and Backup. The last sub-tab opened is remembered on each device.

## The building blocks: a marker is a list of facts

**Marker** – anything: a person, a battle, a treaty, a company, a suspect, a kingdom. It has a name, a
**shape** (point, area or route), a category, a portrait, undated **fields**, images, citations, and a
list of **facts**.

**Fact** – one statement about the marker, with up to five parts:
* *what happened* – its **fact type** (Born, Died, Located at, Married, Took place, Signed, Founded,
  Border changed, Ruled by, Member of, Note…);
* *when* – a date, and for some types an end date (from / until);
* *where* – a point, an area outline, a route, or "at / inside another marker" (a town, a region, a
  battle), plus a place name;
* *who else* – participants, each in a **role** the fact type defines (Father, Mother, Spouse,
  Signatory, Ruler…);
* *the evidence* – a note (the wording you relied on), a source and page, and detail fields.

Everything else is derived from the facts, so nothing is entered twice:
* **Begins / Ends** – from facts whose type begins or ends the marker (Born / Died, Founded /
  Destroyed, Took place). The fact's label is what the bubble shows ("Created" instead of "Born" for
  Adam: just type it in the label box).
* **Locations over time** – from every fact with a "where". A fact placed "at another marker" follows
  that marker (a person "in Egypt" sits inside Egypt's border as it was at that date).
* **Ties** – from participants. A Born fact with Father: Adam makes the tie Adam —Parent of→ Seth,
  which the map, the Ties view and the Network view draw.

**Fact type** – editable on the Library tab: whether the fact has a date and an end date, what kind of
place it can carry, its roles (each role names a tie type and a direction), whether it begins or ends the
marker, and its detail fields. Add your own ("Reigned", "Baptised", "Exiled"). Each category lists the
fact types it offers first.

**Category** – open-ended. Each has a colour, an emoji icon, a default shape, a default source, a list
of undated field names, and its usual fact types.

**Fields and sub-fields** – undated details (occupation, tribe, nationality). A field can hold sub-fields
to any depth (*Born/Place*), each with its own value and source; in a category's field list write the
path with a slash: `Born/Date, Born/Place`.

**Tie type** – open-ended: *Parent of*, *Spouse of*, *Member of*, *Signed by*… A type is **directed**
(one-way, drawn as an arrow) or mutual. For directed types, "Top of hierarchy" says which end is drawn
above the other in the Ties view. Tick *directed* when the two ends are different kinds of thing
(parent and child, killer and killed, document and signatory): the tie is drawn as an arrow, shown
with → / ← in the bubble, named by the From and To labels, and stacked in the Ties tab. Leave it
unticked when the ends are the same kind of thing (Spouse of, Sibling of, Allied with): no arrow,
no hierarchy. A test: swap the two markers; if the sentence still means the same, it is mutual.
You can rename the ten types that come with the app (Library → Tie types), and everything goes on working under your
name: a renamed *Parent of* is still the tie that makes the family tree, brothers and sisters and "son of". For a tie
with another meaning add a type of your own. One that you delete stays away, and so does a fact type that came with the
app; an import of an older file that holds it brings it back.

**Both sides of a fact.** A fact that names another marker in a role shows on that marker too,
derived from the original rather than copied, with the same date, place, details, note, source and
grade. The heading is the fact's own name and the relation word comes from the role: Isaac's Born fact
with Father: Abraham gives Abraham *Born · Son: Isaac*; Adam's **Had child** fact naming Seth gives
Seth *Born… Father: Adam*; a Married fact gives the spouse *Married · Husband: Abraham*; Abel's Died
fact with a "Killed by: Cain" role gives Cain *Died · Killed: Abel*. The word is set per role in the
Library's Fact types ("On their marker as"), with male/female/unknown forms separated by slashes
("Son/Daughter/Child", judged by the sex of the marker the fact is on); a role can also be switched
off there ("show on their marker"). A role you add yourself starts with the fact's name as the word.
These lines sit among the marker's facts in the bubble and, greyed, at the end of the editor's Facts
section with a button to open the marker where the fact was typed. Edit or delete the original and the
mirrored line follows. A mirrored line never places anyone on the map. A dated Had child fact also
counts as the child's birth when the child has no dated Born fact of their own.

**Other names.** An **Also named** fact on a person carries another name and its kind: nickname, later
name, earlier name, other spelling or title, with the usual date, source, note and grade. The name in
force at the slider's date is shown first and the others after it: "Abram, later Abraham" before the
change, "Abraham, earlier Abram" after. Map labels use the name in force; the Family tree uses the
latest. Pickers search every name and show "Abraham (also Abram)". The main name is never changed.

**Telling namesakes apart.** When two markers share a name, lists, pickers and links add a tag after
it: "Enoch (son of Cain)", from the Born fact's father (or mother), else the birth year, else the
category. The editor's *Tell apart as* box overrides it with your own wording. Markers with a unique
name stay plain.

**Siblings follow from parents.** Two markers with a parent in common (through *Parent of* ties, which
the Born fact's Father and Mother roles create) are tied as *Half-sibling of*; with both parents in
common, *Sibling of*. These ties are never entered: they are rebuilt from the Parent of ties on every
change, and disappear when a parent is removed. The bubble words them by the other person's **Sex**
(set in the editor's Basics, or a field called Sex or Gender): *Brother*, *Sister*, *Half-brother*,
*Half-sister*, or *Sibling* when the sex is not said. Until a child's second parent is entered, only
one parent can be in common, so the tie reads as half; it becomes full when the second parent is added.

**Source** – a book, document, website or witness, kept in a list on the Library tab. Sources attach to
categories (default source), to markers (citations), to each fact, each field and each time gap.
For a book, type its **ISBN** (the 10- or 13-digit number on the back cover) and press *Look up*:
the title, author, year and publisher are filled in from Open Library, or from Google Books when
Open Library has no record. This needs an internet connection at that moment only; the result is
editable, and anything already typed in the Sources table is kept. Bible passages, websites and
manuscripts have no ISBN and are typed by hand as before.

**Images** – a library of pictures on the Library tab, each with its own sources. A marker can have one
**portrait** (also used on its map pin and graph node) and a gallery of further images.

## Approximate dates, gaps and places

* **A date that is only roughly known.** Tick *approximate* beside any fact date (or end date) and
  three boxes appear: the main box becomes the **most likely** date, with **earliest** and **latest**
  beside it. Any of them may be blank: leave the most likely blank and the midpoint is used; leave
  earliest or latest blank for a one-sided limit ("after 1000 BC"). The bubble shows
  "c. 1736 (1730 – 1744)".
* **A gap that is only roughly known.** In the time-gap dialog, tick *approximate gap* and give the
  smallest and largest the gap could be. A reckoned date then carries a range: the anchor's range
  combined with the gap's range, end to end, so ranges widen along a chain of rough steps and stay the
  same width through exact ones. Two values only conflict when their ranges cannot both be true.
* **On the map.** A marker whose Begins date is a range fades in: 50% at the earliest date, 75% at the
  most likely, solid from the latest. A location known only to a range fades in the same way and, if it
  has no "until", fades out again as the next location fades in, so during the overlap the marker is
  shown in **both places**, each at its own strength. A Disappears range fades out in reverse. When no
  most-likely date was given, a flat 60% is used across the range. An exact-dated location trims any
  overlapping range: at that moment only the exact one shows.
* **Somewhere in an area.** A fact's "where" can be *at / inside another marker*. The pin then sits at
  that marker's centre (following its border as it changes), gets a dashed ring, fans out beside other
  pins in the same area, and hovering it lights the area up in the pin's colour. The fan follows the
  zoom: while the area is large enough on screen the pins sit at their full spacing; as you zoom out
  they draw closer together so they stay within the area; and as soon as the outermost pin would
  cross the area's outline they become **one pin showing how many there are** ("8", labelled "8 in
  Canaan"). Pins never spill over the edge of their area. **An area carries its own name too** (with
  *Labels* ticked), in slanted letters: on its middle, or above the pins when some sit inside it; it
  uses the name in force at the slider's date and moves with the border. Tap
  that pin for the list of names: a name zooms in until the pins have room and opens that marker's
  bubble, and *Zoom in to spread them out* does the same without opening one. Zooming in by hand
  separates them again. Ties to a marker under a shared pin are drawn to that pin.
* **Markers on the same spot.** Pins that would cover each other (people located at the same town
  marker, travellers on a route, places too close to tell apart at this zoom) are drawn as **one pin
  showing how many there are**. With labels on it reads "Haran +2" when the others are located at
  Haran, otherwise "3 markers". Tap it for the list of names; a name opens that marker's information.
  When zooming in can part them the bubble says so and offers *Zoom in to spread them out*; markers at
  the very same place stay under the one pin at every zoom. Pins inside an area keep their own fan
  and counted pin, described above.
* **Members follow their group.** A marker that is a member of a group (an army, a company, a household,
  a country) is wherever the group is, with nothing more entered on the member. A membership is any tie of
  the type *Member of*, entered from either side: the fact "Member of" on the person, or a fact type of
  your own on the group (such as "Members") whose role has the tie type "Member of" and the tie direction
  "the other marker → this marker". With no dates it counts for all time; with From and Until it is one
  spell; leaving and rejoining is two facts. A group that has a Begins or an Ends has members only while it
  exists.
  * Every place of the group is a place of the member too: a "Located at" or "Moved to" on the group, and
    each part of a journey the group travels on (the start, the way, each stop, the end).
  * On the map the group and the members who are with it share the one numbered pin, named after the
    group ("Army +4"). Its bubble lists them, and under **Members elsewhere at this date** the members
    who have a pin somewhere else. A name drops off the pin at the membership's Until and comes back at
    the next From.
  * The member's information lists these places under "Where and when", each marked "with (group), as a
    member". The Gantt tab's place bars say the same.
  * **A place of the member's own at a different time is a split.** A dated place of their own, somewhere
    other than where the group is on that date, takes the member away from the group from that date. The
    group's later moves do not take them along. They are with the group again when you say so: at that
    place's Until, or at the From of a later "Member of" fact (a second one may be added while the first
    still runs). A place with a From **and** an Until always holds between those dates.
  * Not a split: a place of their own with no date (it gives way to the group's first dated place); a
    place that is where the group is on that date; a journey both are named on as travellers. A member
    with a dated place of their own and a membership with no dates is split from that date for good: give
    the membership a From date for them to follow the group.
  * **The same time is a conflict.** When the member's own place and the group's place begin on the same
    date (or neither has a date) and are different places, the app does not choose. It is listed under
    the ⚠ conflicts button in the top bar, with both facts, their sources and grades and an Open button
    for each; the member is drawn at both places, each marked "?" and fainter; "Where and when" marks both
    lines. You settle it by grading: the confidence of the member's own place fact is set against that of
    the membership fact, and the higher is taken (High, Reasonable, not graded, Low, None). Or correct a
    date, or end the membership. A group drawn as an area gives no conflict.
  * Groups inside groups follow in the same way. Two groups each entered as a member of the other follow
    neither. A group drawn as an area does not move: its members are shown inside it.
  * Someone who is also named as a traveller on the group's journey is placed by the journey alone.
* **Facts that apply to the members, and the Except box.** In Library → Fact types, a fact type has a
  tick **applies to its members**. A fact of that type entered on a group is then a fact of everyone who
  is a member on its date (members of a member group too; a fact with no date reaches every member):
  * It shows in each member's information, in the Timeline and the Gantt tab as "As a member of (group)",
    with the group's date, source and grade. It is typed and corrected once, on the group.
  * When the fact type begins or ends the marker, it begins or ends each member too: "Died in battle" on
    the army ends every member. A member with a Begins or an Ends fact of their own keeps their own.
  * The fact has an **Except** box naming the members it does not apply to. It offers only members of the
    group, and the line under it says who the fact reaches. Leaving out a member group leaves out those
    who are members only through it.
  * The Except box is also on every fact that gives the group a place, ticked or not, because members
    follow the group's places anyway. Someone left out of a move stays where the group was, and is away
    from the group until a later "Member of" fact with a From date, as with a split.
  * Membership decides who is reached, not where someone is: a member who has split from the group is
    still reached unless you leave them out or end the membership.
* **A party that travels together.** In Library → Fact types, each role has a tick **they go there too**.
  A fact of that type that has a place then puts everyone named in the role at that place as well, over
  the fact's dates. So a journey is entered once: a fact type such as "Moved to" with a role "Took with
  him", entered on the leader with the destination as its place and the companions named in the role,
  moves every pin together. It carries one date (or one set of limits) and one source. Each
  companion's information shows the line as coming from the leader's fact, "which also places this
  marker", and their own facts are not changed. Untick the role and the companions stay where their
  own facts put them.
* **A journey with a start and an end.** In Library → Fact types, a fact type has a tick **a journey: has
  a start place and an end place**. A fact of that type shows two more boxes, **Starts at** and **Ends
  at**, each choosing a marker (Ur, Haran). The app then places whoever travels with no arrival fact and
  no tie: at the start place before the journey, at the fact's own place (the route) from From to Until,
  and at the end place from Until onward, until their own next location. Who travels: everyone in a role
  ticked "they go there too", and the marker the fact is on when that marker is a pin (a person); a route
  or an area does not travel along itself. The rules:
  * The start place is used only for a traveller whom nothing else places before the journey.
  * A traveller's own dated location during the journey means they left the party: they leave the route
    on that date and the journey does not bring them to its end place. A later location of their own
    takes over from its date, as always.
  * If Until is known only by limits (between this and that), the arrival carries the same limits. With
    no Until, they arrive on the From date.
  * A journey with no date and no limits places nobody at its start or end; the fact card says so.
  * The traveller's information says the location is "the start" or "the end" of that journey fact.
* **Places along a journey.** Between "Starts at" and "Ends at" a journey fact has a list, **Places along
  the way**, kept in the order the places were reached (↑ ↓ change the order). A place is a marker, or a
  point picked on the map that can be given a name. Each place is one of two things:
  * **a stop:** it has **Arrived** and **Left** dates, each with earliest / latest boxes and the ⛓ tie
    buttons like any other date. The travellers are at the stop between the two dates and on the route
    between stops.
  * **a place passed:** no dates and no stay. It is recorded in the fact's wording ("by way of …") and
    under that place's "Mentioned in"; it changes nothing on the map.

  The app keeps the dates in order by itself, the way activities in sequence are kept in Primavera P6:
  From, then each stop's Arrived and Left in turn, then Until, each not before the one before it. So a
  stop with no date shows the window its neighbours leave it, and a date typed out of order is listed
  under ⚠ Conflicts as "The order of the journey". A stop with no Arrived date and no window places
  nobody; a stop with no Left date lasts until the next dated place. With no route drawn, the travellers
  stay at each place until they reach the next.
* **Who makes which part of a journey.** Once a journey has a stop, each traveller named on it has two
  boxes under their name: **joins at** (the start, or a stop) and **leaves at** (a stop, or the end).
  Someone who joins at a stop is not placed by the journey before the party arrives there; if nothing
  else places them, they are shown waiting at that stop. Someone who leaves at a stop stays there until
  their own next location, and the journey does not bring them to its end place. Left alone, a traveller
  makes the whole journey. The marker the fact is on always makes the whole journey.
* **A short journey that is part of a longer one.** One source may describe only a stretch of a journey
  that another source describes whole. Each is entered as its own journey fact with its own source, and
  on the short one the box **Part of a longer journey** (under "Ends at") names the long one. It does not
  matter which was entered first. From then on:
  * Where the short journey starts or ends at the long journey's start, end or one of its stops, the two
    dates are the same moment, and a date known in one shows as the window of the other. Where there is
    no matching place, the short journey must only fall inside the long one. The editor says which.
  * If the two sources give dates that cannot both be true, it is listed under ⚠ Conflicts. The app
    changes neither date: correct one, or clear the box.
  * A traveller named on both is placed once, by the long journey. A traveller named only on the short
    one is placed by the short one.
* **Rough borders.** An area outline can carry a second, lighter dashed outline: the **largest possible
  extent** ("Draw extent"). Each edge of either outline can be marked **firm** (solid: a coast, a
  river, a treaty line) or **rough** (dashed over a soft band). Press "Firm / rough edges…" and the
  corners are numbered on the map while you tick.

## Editing shapes: nothing moves by accident

Pins and outlines are never draggable on their own. Editing always starts from a button, happens in a
clearly marked mode, and reaches the marker only when you press **Done** and then **Save**; **Cancel**
throws the change away. (So does Esc, but it asks first.)

* **Move pin** (beside a point fact's coordinates): the pin becomes a draggable handle; drag it or click
  the map, then Done.
* **Typing a position.** Whenever the map asks you to click a spot (placing a new point, *Place on map*,
  *Move pin*), the yellow bar also has a box to type the coordinates instead: latitude then longitude,
  as decimals (`31.7683, 35.2137`), with hemisphere letters (`31.7683 N 35.2137 E`) or in degrees,
  minutes and seconds (`31°46'06"N 35°12'49"E`). Enter or *Go* uses it. The same forms can be pasted
  whole into the editor's lat box and fill both boxes.
* **Edit border / Edit route / Edit extent** (beside an outline): every corner becomes a handle you can
  drag; a small **＋** on each edge adds a corner there; click a corner to select it and press
  *Delete corner* (or right-click it). **Simplify** drops corners that barely bend the outline at the
  current zoom (zoom out to merge more), **Undo** steps back. Firm and rough edges keep their marks
  through all of this: a split edge passes its mark to both halves, merged edges are rough if either was.
* **Change border here** (in an area's bubble): borders over time are one dated outline per period, and
  the slider shows the one in force. Move the slider to the date of the change, press the button, and
  the border in force is copied into a new fact dated at the slider; you then drag only the corners that
  moved. The earlier border stays exactly as it was.
* **Start from the border before this date** (in the marker editor): the same from the fact's side. On a
  border fact that is "not drawn yet", it copies the outline of the latest earlier border into the fact
  and opens it with its corners to drag. The earlier border stays as it was.
* **Redraw** starts the outline again from nothing (click the corners); the old outline is replaced
  when you finish.

## Drafting borders from a picture

An old map, a scanned atlas page or a photograph of a wall map can be laid over the real map and traced.
Press **Picture overlay…** in the Map sidebar.

1. **Choose the picture** from the image library (or upload it on the spot). It appears see-through in
   the part of the map the panel does not cover. The panel sits at the right edge; click its title to
   fold it down to a bar when it is in the way, and again to open it.
2. **Line it up** with control points: press *Add control point*, click a spot you can recognise on
   the picture (a city, a cape, a river mouth), then click the same spot on the real map underneath.
   Two points fit the picture's scale, rotation and position; a third also corrects stretch and skew,
   and the panel reports the worst mismatch in pixels. The points are saved with the image, so the
   picture is ready next time (and on your other devices).
3. **Draft an outline.** *Fill region*: click inside a tinted territory on the picture and its outline
   is traced from the pixels (every pixel of a similar colour that touches the one you clicked).
   *Trace line*: click a drawn border line and the app follows it as far as its colour continues; a line
   that closes on itself becomes an area, otherwise a route. The *colour tolerance* slider decides how
   similar a colour must be: lower it if the fill floods the page, raise it if it stops short. The
   result always opens in the edit mode above, simplified, for you to correct corner by corner before
   it reaches the editor. Nothing is guessed: no coordinates are invented, only pixels you clicked on
   are followed.
   The same two buttons appear beside an existing fact's "where" in the editor while an overlay is on,
   so a picture can supply the border of a marker you already have.
4. **Put it away.** *Off map* takes the picture off the map and keeps it in the library with its
   control points. *Delete…* removes it from the image library on every device (and from any marker
   that used it). The 🗑 on each tile of the picture chooser deletes a picture too, which is the quick
   way to clear a duplicate upload.

## Time gaps (dates that depend on other dates)

Many texts give gaps instead of dates: "When Adam had lived 130 years, he fathered Seth." A **time
gap** records exactly that: *Seth · Born = Adam · Born + 130 y*, with the source and the wording.

* In the editor, press **⛓** beside any fact's date, or use the *Time gaps* section.
* A date is either an **anchor** (🔒, you typed it and it is fixed) or **reckoned** (⛓, worked out
  from an anchor through the time gaps; shown in italics with "reckoned from Adam · Born + 130 y").
  Change an anchor and every reckoned date in the chain moves with it. Time gaps work in both
  directions, so anchoring the other end instead makes the maths run the other way.
* When you create a time gap, whichever end already has a typed date becomes the anchor. To type a
  date into a reckoned slot, anchor it first.
* A chain with no anchor is **not yet anchored**: its markers exist and show in the Ties and Network
  views but not on the time slider.
* A time gap with no date at either end still carries what is known: if the earlier date is only
  "between X and Y", the later one reads "between X and Y" moved by the length of the gap, and the same
  backwards. As soon as one end has a date, the other is worked out exactly.
* A date that a time gap works out is not a typed date. If its chain loses its anchor (the anchor is
  emptied, or the tie to it is deleted) the reckoned dates go blank; they do not stay behind at the old
  value. Type a date into any one of them and the rest follow. To keep a reckoned value, anchor it (🔒).
* **Conflicts.** If two chains place one date differently, or an anchor disagrees with a time gap,
  a ⚠ badge appears in the top bar, and a ⚠ beside the marker's name in the lists. The conflicts panel
  says in one sentence what disagrees, then shows where each side comes from, step by step, back to what
  was typed; **Open** on a step takes you to that date box. When one conflict follows from another, the
  panel says which to start with. For two chains that disagree, choose *Use this* (the losing time gap is kept but marked *overruled*, so the
  disagreement stays on record) or *Mark undeterminable* (the date shows as "?" and the marker leaves
  the slider until you decide). Two year-precision dates in the same year are not a conflict.
* Time gaps sync between devices like everything else, and every device recomputes the same results.

### Limits: a date known only as "after this" and "before that"

A date has three parts: the **earliest** it can be, **the date** itself, and the **latest** it can be.
Any of the three can be typed, or tied to another date on the same marker or a different one. A tie on
the date is the time gap described above. A tie on an end is a limit:

* **Earliest** tied to Sarai · Born says the marriage is *not before* her birth.
* **Latest** tied to Sarai · Died says it is *not after* her death.
* A length can be added: Earliest, 13 years *after* Sarai · Born. Latest, 9 months *before* a child's birth.

An end can carry several ties. The latest of the "not before" limits governs the earliest end, and the
earliest of the "not after" limits governs the latest end. A typed Earliest or Latest counts as one more
limit. A date with limits and no date of its own shows as its window, "between 2156 BC and 2029 BC", or
"after…" / "before…" when only one end is bounded. No date is invented for it: the map shows it across
the window at the reduced strength used for approximate dates, and the Timeline gives it a row of its
own labelled with the window. A marker whose Begins is only "before…" is on the map before that date
too, at the reduced strength (the left list shows "on map ?"), since nothing says it had not begun; one
whose Ends is only "after…" stays on the map after that date in the same way.

**Checks the app keeps by itself.** Three rules need no entry. They report and narrow; they never change
a date you typed, and a fact with no date and no tie is left exactly as it is.

* **Until before From.** A fact whose Until falls before its From is listed under ⚠ Conflicts.
* **The lifetime rule.** A marker's facts fall between its Begins (Born, Founded) and its Ends (Died,
  Destroyed), and whoever takes part in a fact was alive for some of it. A birth is let off the second
  half (a father may die before his child is born). "Also named" is let off, and so is any fact type
  ticked **may fall outside the lifetime of its marker** in Library → Fact types.
* **Parent and child.** A child is not born before its parent.
* **One journey after another.** For a traveller who makes both, a journey that sets out from the place
  where another arrives does not set out before that arrival. It is not applied where the dates already
  say otherwise. There and back (to Egypt and home again) is kept in order when a journey before or
  after it settles which came first; alone, the places do not tell, and nothing is said. It has its own tick
  in Library → Time gaps.

A date that already has a tie is narrowed by these and says so ("not after … Died (the lifetime rule)").
Where dates carry wide ranges, the limits are also checked against the most likely dates alone, and what
fails only there is listed as **The most likely dates are out of order**. The three rules are switched in
Library → Time gaps (a setting of each device).

**Date rules of your own, on a role.** A role of a fact type can carry date rules that you write once
and the app then keeps for every fact of that type, with no tie to enter. In Library → Fact types, press
the pencil on a fact type; in a role's box press **+ Add date rule** and choose the line: From or Until
(a fact type with one date says "Its date"), **is not before** or **is not after**, a length in years,
months and days (leave it empty for none), after or before, and **the Begins** or **the Ends** of whoever
is in this role. The app writes the rule back in words, for example "Its date is not after 1 year after
the Ends of whoever is in this role": on Born → Father that closes every birth at the father's death.

* The Begins and the Ends are the same as for the lifetime rule: the marker's fact of a type ticked
  "begins the marker" (Born, Founded) or "ends the marker" (Died, Destroyed). If the marker in the role
  has no such fact, the rule waits.
* Nothing is written on the facts. Change or remove a rule and every fact of that type follows at once.
* Unlike the lifetime rule, a rule gives a window even to a date that has no tie: a birth with no date
  reads "before …" or "between … and …" as soon as the other date is known.
* A date that breaks a rule is listed under ⚠ Conflicts and under its date box, with the fact type and
  the role named. There is no Overrule: the **Fact type** button on that line opens the rule.
* To let one fact off, open it in its marker and tick **does not follow its type's date rules**. The
  rules of its type are written beside the tick.
* The rules sync with the fact type, and the tick with its marker.

**Where and when.** A point marker's information, and a section of the same name in the marker editor
(so it can be read on any tab), lists every place it is, in order: the place, from,
until, how long (when both ends are known dates) and which fact puts it there, whether that is a fact of
its own or a journey it travels on. The line that applies at the slider's date says so. This answers "how
long did they live at Ur?" without looking at the map; where an end is only a window, the line shows the
window and gives no length.

**A window or a range is shown by its two ends.** When a date is known only by its earliest and latest (or
one of them), the app says "between X and Y", "after X" or "before Y". A date that has a range (typed, or
worked out by a time gap from a date that has one) reads the same way, "between X and Y": the most-likely
date between them is kept in the editor's date box and is not shown elsewhere.

**Editing a time gap.** Every time gap has an **✏️ Edit** button, in the marker editor's Time gaps list
and in Library → Time gaps. It opens the tie dialog filled in: change the date it belongs to, the part it
sets, on / after / before, the length, give or take, the other date, the source, verse and note, then
press Save changes. A row added with "+ Add another tie" is saved as a new tie.

Every limit is used both ways, the way Primavera P6 works out early and late dates. If a journey is not
before a marriage, the marriage is not after the journey, and you enter that once. A fact with a from
and an until date carries one limit of its own: the until date is not before the from date.

**The tie dialog.** Press ⛓ beside a date, or beside its Earliest or Latest box. Each row is one tie:
the part (Earliest, The date, Latest), where (*on* the other date, or a length *after* or *before* it),
the other marker and which of its dates. *Reads as* spells the row out in words. *Add another tie* adds
a row. The source, verse, note and confidence at the bottom are typed once and saved on every row; a row
can carry its own verse. The Result line shows what the rows give before anything is saved. On a "The
date" row, *give or take* opens the smallest and largest the length could be.

**In the editor**, the lines under a date's boxes name the tie that governs each end and how many others
there are, with the width of the window.

**Conflicts.** A window that has closed (its earliest is after its latest) is a conflict. The panel
says it in one sentence ("… is too early. It is …, and it cannot be before …"), then lists why it cannot
be before or after that date and where its own date comes from, each step with an **Open** button.
Correct the date where it was typed, or press **Edit tie** or **Overrule** on the tie that does not hold.

**A circle.** Limits can also lead back to where they began. "Born is not before 5 years after Died", chosen by
mistake for "before", says together with the lifetime rule that Born is 5 years after itself. The app finds that
at once and lists it as one conflict that names every limit in the circle, with **Edit tie** and **Overrule** on
yours. Until you correct one of them, your own limits in that circle are left out of the reckoning (they stay on
record, marked "left out: in a circle") and every other date is worked out without them. The tie dialog says so
before you save: its Result line reads "not possible: …".

**Earlier workarounds.** A time gap of nothing ("0 years after") says the two dates are the same. If it
was meant as "some time after", Library → Time gaps offers *make it "not before"* and *make it "not
after"* on that row. The date it had placed is cleared and the limit takes over.

A date that was reckoned from a time gap is now cleared when that gap is deleted or overruled, instead
of lingering as if it had been typed.

**Approximate gaps.** Tick *approximate gap* and give the smallest and largest it could be ("at least
500 y, at most 600 y"). The top box is the most likely gap and is what places the date; leave it
blank and the app uses the middle of the range (550 y). Leave one limit blank for a one-sided gap
("at least 500 y").

## Grading: Reliability and Confidence

Two separate grades, judged independently, so that a weak source with one solid detail, or a strong
source read with doubt, can both be recorded honestly. Anything ungraded is simply blank.

* **Reliability** belongs to a **source** and says how far that text or person can be trusted in
  general: *Highly Reliable*, *Reliable*, *Questionable* or *Unreliable*. Set it in the Library's
  Sources table. It shows as a small tag beside every citation in the bubble and nowhere on the map.
* **Confidence** is **your own grade** on a single fact, field or time gap: *High*, *Reasonable*,
  *Low* or *No Confidence* ("recorded because a source says it, but I do not believe it"). It is never
  taken from the source or its wording. A **reason** box sits beside every grade for the why:
  an ambiguity, a cross-reference, circumstantial evidence. In the editor the grade sits under each
  fact's source row and in a field's 📖 row; the time-gap dialog and the Library's Time gaps table
  have their own.
* **On the map and in the graphs.** A graded fact shows a small corner **badge** on its pin
  (✓✓ dark green High, ✓ green Reasonable, ? amber Low, ✗ red No Confidence), at the centre of an area,
  and at the midpoint of a tie line; the Ties and Network graphs put the same badge on the edge. The
  badge is always drawn at full strength, so a faded pin with a ✓✓ badge reads as "a trusted date that
  is only roughly known". Hover a badge for the grade and the reason. In e-ink mode the badges are
  black and white.
* **In the bubble.** Every fact line, field and time gap carries its badge; the reason follows on the
  next line.

## Dates

Written as `YYYY-MM-DD`, `YYYY-MM` or `YYYY`. Add ` BC` for before Christ (`44 BC`, `500 BC`).
Precision is kept: a marker that "disappears" in `1776` stays until 31 December 1776.

## Tips

* To make a hierarchy for an event (the Declaration and its signers), give each signer a "Signed" fact
  naming the document, or give the document "Signed by" facts naming the signers. Open the Ties tab with
  the *Signed by* tie type and the document as centre.
* Conflicting sources? Record each claim as its own fact with its source and page. The Facts list in
  the bubble shows the whole itinerary with the source beside each step, and the source filter on the map
  shows one text's version at a time.
* Detective use: suspects and witnesses are point markers with "First seen" / "Last seen" fact types;
  sightings are "Located at" facts; calls, meetings and transactions are facts with roles; the crime scene
  is an event; the Network tab with 2–3 degrees shows who connects to whom.
* Export before big changes. There is no undo.

## Files

```
index.html        page layout
css/style.css     styling
js/dates.js       flexible date parsing (BC dates, year/month precision)
js/isbn.js        ISBN lookup (Open Library, then Google Books)
js/facts.js       fact types, derivation of spans/locations/ties, conversion of old data
js/store.js       data model, saving, import/export
js/room.js        the line above the tabs when the storage is nearly full or full, and what to do about it
js/sample.js      the sample dataset
js/map.js         Map tab (markers, time slider, pick/draw and edit modes)
js/overlay.js     picture overlay: georeferencing, fill and trace tools
js/editor.js      marker editor (side drawer on a PC; on a tablet a full-screen view that parks while the map is in use)
js/graph.js       graph drawing (used by Ties and Network)
js/ties.js        Ties tab
js/network.js     Network tab
js/family.js      Family tab (family tree)
js/timeline.js    Timeline tab (facts of chosen markers in date order)
js/gantt.js       Gantt tab (chosen markers as bars over one time axis)
js/data.js        Library tab
js/photos.js      photo library (images in IndexedDB), picker, lightbox
js/sync.js        Google Drive sync (sign-in, Drive folder, per-record merge, photos)
js/rescue.js      the page in place of the app when the data on the device cannot be read, and the ways on from there
js/log.js         problems log (loaded first; errors, background and restart record, shared through Drive)
js/config.js      deployment settings (Google client ID)
js/version.js     release stamp (written by tools/stamp_release.py before each commit; shown in Library → Backup)
js/app.js         tabs, e-ink mode, start-up, service worker registration
manifest.webmanifest  installable-app description (name, icons)
sw.js             service worker: offline cache of the app files
assets/           icons
```
