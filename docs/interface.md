# Interface reference

## Panels

- **Your live sessions** — on the left. The panel is always shown, even empty.
- **Other machines' live sessions** — in the middle, as one block; machines are
  named by subheadings (`mac`, `macbook`) and ordered by freshness.
- **Projects** — on the right: a favourite star, the session count and how many
  of them are live (`125 · 1●`), a per-project hotkey (`Ctrl+F11` opens a
  terminal in the project directory, bypassing the picker; with
  a model set in Settings → Hotkeys (`projectHotkeyShiftModel`), the same key with `Shift` opens a new session
  on that model (or on the [backup model](settings.md) when it is already the default); with `Win` — the [task window](#task-window) for that project) and how long ago it was last worked on. The circle on the left distinguishes three states: green —
  there are live sessions, grey — there were, transparent — there never were
  any. Projects with live sessions come first, then the rest; each half is
  ordered by freshness.
- **Snapshots** and **History** are collapsed by default (`Snapshots - 20`,
  `History - 92`) — the count is visible anyway.

In wide mode, two or more collapsed panels at the bottom of a column share one
line: `⋯ Zellij 2 · Projects 83 · History 577` (cut off if it does not fit; the
tooltip has the full text). Click it or press `Enter` on it to show their
headers below a bare `⋯`; do the same again to hide them. It stays open until
then or until the window is shown again — nothing is saved. A panel you expand
leaves the line, and a collapsed one returns to it. A single collapsed panel
keeps its header, and so does every panel in a column with nothing expanded
(the waiting line does not count). There is no `⋯` while searching or under a
mode prefix, in the narrow list, or for the project-type sections. To drag a
panel hidden in the line, open the line first.

Panel headers can be dragged between columns with the mouse, and the order
survives a restart. Wide mode has three columns by default, and up to five by
dragging. Columns share the width equally; the Layout panels tab in settings
can give the first column two thirds when only columns 1 and 3 are on screen.

A group header (a panel title, a snapshot day, `Closed`, `Snoozed`) is highlighted only
while the mouse is on it: move to empty space or out of the list and nothing is
selected until you move onto a row, press `↓` / `↑` or type. Session and project
rows keep the highlight.

**Hovering or selecting a project row dims the rows that do not belong to it** —
across every panel at once, so what belongs to the project and what does not is
visible. It does not engage in a list of projects alone: there is nothing to
separate there.

## Windows

The picker has up to five windows, and all of them can be open at once: the
**list**, the [task window](#task-window) (Ask), the Answer window
([answers mode](#search)), the [View window](#view-window) for pictures and
markdown and the [Messages window](#messages-window). Task, answer, view and
messages windows are Windows only.

- The picker's hotkey always opens the list and leaves Ask and Answer as they
  are. Every window hotkey works the same way on its own window: hidden — show;
  open but not focused — bring to the front; focused — close. The task hotkey of
  *another* project switches the project instead of closing.
- The tray icon has its own colour setting, **Tray icon** (`As system`, `White`,
  `Black`), separate from the theme. `As system` on Windows turns the icon black
  on a light taskbar and white on a dark one, within five seconds of the change;
  the unread disc and the broken-link dot keep their colours.
- On Windows the tray icon counts unread sessions: those that wait in answers
  mode and have not been seen, whatever **Include already seen sessions** says.
  The orange disc sits in the lower right corner (`9+` from ten on), the tooltip
  names the number, and the manager of this machine is asked every five seconds
  (not while you are away) and at once after you send an answer. While there are any, a left click on the icon set to
  show the list opens Answer on the longest-waiting one and leaves a pinned list
  where it is; a click while the list or Answer is open and focused closes it.
  Sessions that closed themselves and still have an [unread summary](#closed-sessions)
  are counted too.
  The number appears after the first poll of the list: with `backgroundRefresh:
  false`, once a picker window has been opened. The middle click does only what it is set to.
- On Windows only one picker runs per user session: a second start exits at once,
  adding no tray icon and no hotkeys, and the running one is left as it is. To
  start another copy, quit the running one from the tray menu first.
- The session list is read from the aggregator every second only while the list
  is shown — over one long `ssh` connection when the host's `ccfzf` offers a
  stream, by a separate request each time otherwise or when the stream breaks.
  Sessions of this machine (`localSource`) are read every ten seconds, and at
  once after you open or change something in the picker.
  With only Ask and Answer open it is read every ten seconds, so the
  session status, ages, cache timer and `@` suggestions there can lag by that
  much; showing any picker window, a sent answer and a written task status read
  it at once. The questions and text in Answer come from the window manager and
  do not wait for it.
- **`Esc`** closes only the window it is pressed in (in the list, while the
  [search line](#search) is shown, the first `Esc` clears and hides it). Closing after a sent answer, a started task or an
  opened session, and `Alt+F4`, also close that window alone. Raising a
  session's window from Answer (`e`, a child dot, a session name in the text)
  closes nothing.
- **Answer** opened from the list (`^R`, `^K`, the waiting line, `/a`)
  closes the list; an Answer window that is already open switches to the chosen
  session. `/a`, and `^R` with no session to answer selected, only give an open
  Answer the focus: the question, the scroll, the draft and the sessions you have
  already passed stay. The other way round, a click on the session name in the
  Answer header opens the list on that session and leaves Answer open.
- Going to a list or Answer window that is already open does not move or resize
  it, so each can stay on its own monitor: a window is placed only when it opens
  from hidden, when `^F` changes the list's layout and by `Alt`+arrows. A
  minimized window (`Win+D`) is restored where it was.
- With **Keep the list open after opening a session** (`listPersistent`, off by
  default) the list is not closed by what is opened from it: a session, a
  terminal, a project, a snapshot or a tile layout, the editor, a pull request,
  Answer, the settings; the project, tile and group hotkeys leave it on screen
  too. Without pin it switches to “until closed”, so that the opened window can
  cover it; the search is cleared and its line hidden, the `^K` menu is closed and
  the same row stays
  selected. The selection then follows that row when the list is refreshed or
  re-sorted (without the setting it stays at the same position). `Esc` and the
  list hotkey close it as usual. The list window stands without the system
  shadow, so that it does not shade a window next to it; on Windows its corners
  are then square.
- With **Reopen after restart** (General for the list, `listReopen`; Answers for
  Answer, `answersReopen`; both off by default and only together with the “keep
  open” setting of the same window) a window that was open when the picker was
  restarted, or the computer rebooted, opens again on start: with the same pin,
  without taking the focus and without dimming the desktop, in its fixed zone if
  it has one (otherwise in the usual place; a window moved by hand is not
  remembered). A window closed before the restart stays closed. On Windows and
  macOS; the ask, view and messages windows are not reopened.
- Without pin, moving the focus to another application hides all the picker's
  windows; switching between the picker's own windows hides none. With pin none
  is hidden; “until closed” lasts until the last window is closed.

On Windows the list and Answer can each have a **fixed zone** (**Open in a fixed
zone**, `listZoneOpen` / `answersZoneOpen`, both off by default). A hidden window
then opens with its visible edges on that FancyZones zone, whatever opened it and
also with **Show on active display**. Turning the checkbox on or changing the
zone moves a visible window at once; a window you drag away stays there until it
is closed. `^F` changes the list's layout but not the frame, and `Alt`+arrows do
nothing there — the status line says the size is set by the zone. The zone comes
from windows11-manager on this machine. With an unknown zone, with its monitor
disconnected or before the manager has answered, the window opens as usual; while
the manager restarts, the last frame it gave is used.

## View window

A picture (`png jpg jpeg gif webp svg bmp`) or a markdown file (`md markdown`,
any case) opens in the picker's own window instead of PowerToys Peek: on a
click on its path in Answer, on a link inside another markdown file, or by
`ccfzf-picker.exe --view <absolute path>` from a terminal. Other files, folders
and `Shift`+click (Obsidian) work as before.

- The window is not created at picker start. It appears on the first open, or is
  prepared, hidden, when the mouse is over a suitable link in Answer. Closed, it
  stays for 10 minutes (`view.keepMinutes`) and is then destroyed; a new open or
  hover restarts the count.
- `Esc` and `Alt+F4` close only the View window; Answer under it keeps its draft
  and gets the focus back. Losing focus to another application and pin work as
  for the other windows.
- The top line shows the file name (the full path in its tooltip) and drags the
  window. `Alt`+arrows change the size, written to `pickerSize.view`.
- A picture is fitted into the window; a small one is not stretched. `Ctrl`+wheel
  and `Ctrl =` / `-` / `0` zoom it; the scale is not remembered.
- Markdown is drawn like the agent's text in Answer, with headings of levels 1–3
  in different sizes and frontmatter as a code block. `Ctrl`+wheel and
  `Ctrl =` / `-` / `0` change the text size, which is remembered. Arrows,
  `PgUp` / `PgDn` and space scroll.
- Local pictures (`![](path)`, relative to the file) are shown; pictures by
  `http` are not loaded, and HTML in the file is not run. `http(s)` links open in
  the browser, links to files open like paths in Answer (a picture or markdown in
  the same window). A `[text](path)` link relative to the markdown file works for
  any file; a relative path written as code or plain text is clickable only when it
  is a picture or markdown. `[[Note]]` stays text.
- An empty file or one over 64 MB is named in the window; a missing one is
  reported in Answer, as before. The pictures of one markdown file are loaded one
  by one, up to 256 MB together.
- `--view <absolute path>` hands the path to the running picker, which opens it
  as a click in Answer would (so a kind set to **PowerToys Peek** opens there),
  and exits with 0. It exits with 1 when the picker is not running, did not answer
  within 10 s or could not open the file (not found, not an absolute path) — the
  caller then opens Peek itself. The exe has no console: a script waits for the
  code with `start /wait` or AutoHotkey's `RunWait`.

## Messages window

What Claude Code sessions wrote to each other with `SendMessage`; Codex and agy
sessions (the `claude-wt msg` bus) are not included. It opens with the envelope
before the card button in the list, or with **`Ctrl+Shift+M`** there; an open
one is brought forward. If one of your own hotkeys in `config.yaml` or
`closeSessionKey` is the same combination, yours works and the envelope stays the
way in.

- On the left are pairs of sessions, the latest letter on top: both names, their
  tasks (a shared one is named once), the start of the last letter and the number
  of letters. **Unrelated only** hides pairs of a head and its child, **All**
  shows them; the choice is remembered. The list is paged by 200 pairs — **Show
  more** reads further.
- On the right are the letters of the chosen pair (the last 500), oldest on top,
  with the time and a line at every new day. The text is drawn like the agent's
  text in Answer; `http(s)` links open in the browser.
- **Search** (`Ctrl+F`) looks for all the words in the letters' text, leaves the
  pairs that have a match and highlights the words. `Esc` clears it, a second
  `Esc` closes the window.
- A click on the name of a live session brings its window forward and leaves the
  Messages window open.
- `↑` / `↓` choose a pair, `Ctrl`+wheel and `Ctrl =` / `-` / `0` change the text
  size, `Alt`+arrows the window size (`pickerSize.chat`).
- The letters are read from `ccfzf --messages` every five seconds while the
  window is visible. The first read on a machine takes up to 20 seconds —
  `Loading…` stands until it answers. With an older `ccfzf` the window says
  `Update ccfzf on <host>`. The source is `sshHost`, without it this machine.
- The window only reads: nothing is sent from it. It is created on the first
  open and destroyed after `view.keepMinutes` hidden, like the View window.
- A click on an [envelope or a last letter](#letters-in-the-list) opens it on
  that pair: the search is cleared, the pair is selected and its letters stand at
  the last one. The button and `Ctrl+Shift+M` leave the window where it was.

### Letters in the list

Windows only; not on the phone. Only pairs of unrelated sessions (not a head and
its child) with a letter in the last `letters.keepMinutes` (60), only on live
sessions: not on closed ones, search finds or history (a closed peer is still
named).

- **Envelope** — after the session name and its marks, one per peer, at most
  three, then `+N`; the freshest first. `↑` — this session wrote the last letter
  of the pair, `↓` — received it. The colour belongs to the pair, so both sides
  have the same one.
- **Last letter** — one line under the row (on a card, under the status line):
  arrow, peer, time, the start of the text. Compact child rows have only the
  envelope.
- **Hover** an envelope: after a quarter of a second a popup shows the names, the
  peer's task and the last three letters. Both envelopes of the pair light up.
- **Click** (or middle click) on an envelope or the letter line opens the
  [Messages window](#messages-window) on the pair; the session itself is not
  opened.
- **Answer** — envelopes and the letter in one line under the task status (no
  status — under the task title). The pinned first line does not change, and a new
  letter does not disturb what you are typing.
- The list asks `ccfzf --messages` every 15 seconds while the window is visible.
  A lost connection keeps the last letters until their time runs out; an older
  `ccfzf` shows nothing.

## Sign-in request window

Windows only. It opens when an agent asks to sign in
([what to set up](configuration.md#sign-in-for-agents)) and shows the service,
the address of the Chrome tab, the session name and the reason - the reason is
the agent's own text and is marked so.

- **Deny** has the focus; `Enter` on it, `Esc` or the close button refuse.
- **Sign in** asks Windows Hello. One confirmation is one sign-in: there is no
  "allow for a while". Approve a Windows Hello prompt only after your own
  **Sign in**.
- The master password field is there only while the vault is closed and there is
  no [saved key](configuration.md#sign-in-for-agents) to open it with: at the
  first sign-in, or after the key stopped working. `Enter` in it is **Sign in**.
  A wrong password can be typed again.
- After a restart of the picker the Windows Hello prompt of **Sign in** opens the
  vault too (a second prompt follows while the saved key is under ten minutes
  old). If the saved key turns out to be useless, or Windows Hello fails with it,
  the field appears in the same window.
- After Windows Hello the window closes and the picker fills the form in Chrome:
  the login, the password, then the code of the second factor if asked, on one
  page or in several steps. On a Google phone confirmation it waits up to two
  minutes. With an entry that has no password it types the login only and waits
  the same two minutes for you to confirm on the phone.
- One request is shown at a time; an unanswered window goes away after 30
  minutes, and at once when the agent stops waiting.

## Search

A single line at the top filters every panel at once. The list opens without it:

- start typing — the character goes straight into the query, also after a click
  on a row or a checkbox has taken the focus away (`Space` stays with what has the
  focus);
- or press **`/`** (the same physical key on a Russian layout), or click the
  magnifier in the [status line](#status-line): the line appears empty. The next
  `/` is an ordinary character, so a mode typed from scratch is `//p `. While the
  line is shown and the focus is elsewhere, `/` brings it back;
- a query put there by the picker shows it too: `Ctrl+P`, `Ctrl+L`, `Ctrl+H`,
  `Tab` on a project, a mode from the tray or a hotkey, a session name clicked in
  Answer.

`Esc` or the magnifier clears the query and hides the line, and so does opening
something from a list that stays on screen. Erasing the text with `Backspace`
keeps the line. The Answer and Ask windows and the phone have their line as
before.

Five mode prefixes
(`/l`, `/r`, `/h`, `/p`, `/s`) leave one panel on screen. A forgotten keyboard
layout is not a problem: `зшслук` finds `picker`. `е` and `ё` are one letter,
both ways: `отчет` finds `отчёт`.

Words separated by spaces must all match, in any order: `picker snooze` and
`snooze picker` give the same rows. Sessions are also searched by the last
request and the agent's reply, even with the prompt and answer columns off — the
row tooltip shows both. A session is found by the start of its id too.

### Transcript search

A line starting with `*` — `*parser price` — searches what was said instead of
what the list shows: your messages and the agent's replies in every Claude
session on the ssh host from the config (`sshHost`), including those far older
than the list reaches. Tool output, thinking and subagents are not searched, nor
are Codex and agy sessions or the local sessions of this machine.

- The query is sent 0.4 s after the last keystroke, from 3 characters on.
- A word matches by its beginning, case does not matter, and all words must be
  in one message. A forgotten layout works both ways: `gfhcth` finds `парсер`.
  `е` and `ё` are one letter here too, with a ccfzf on the host new enough to
  know it.
- Up to 50 sessions, the freshest match first, one row per session. The second
  line is `you:` or `agent:` and the fragment with the words highlighted; the
  age on the right is the age of that message.
- Enter does nothing until the answer to the line as typed has arrived; the rows
  of the previous query stay on screen meanwhile and can be clicked.
- A session older than the list reaches has no `Edit comment` and no `Type:` —
  its comment and project directory are not known here.
- Enter opens the session as usual. A session whose directory is gone is dimmed,
  and Enter only says why — unless it is running and its window can be raised.
  `New session`, `Open terminal` and `Open on <host>` say the same.
- A match inside a background fork shows as the row of the session it came from,
  with the fork's fragment.
- Deleting the `*` brings the list back.

Under the list: `Type at least 3 characters`, `Searching transcripts…` (the
first query builds the index and takes about a minute), `Nothing found in
transcripts.`, `More than 50 sessions, add a word`, or `Transcript search needs
a remote source` when the config has no `sshHost`. It needs a ccfzf on that host
that has `ccfzf --search`.

## The session row

Name, project, the human's last request and the agent's reply.

**Deploy mark** — `↑` in a filled circle after the name: the session holds a
deploy target (`claude-wt deploy`), so its branch is running on that machine.
The circle is amber when every held target is a test stand (`minipc`,
`popstas-pc`) and crimson when at least one is any other machine. The tooltip
lists the targets with branch and PR.

A session recorded under a vault task shows the task after its name. With the
`task title` column on (it needs `task`) the task takes the name's place —
larger, up to two lines, a closed one green with `✓` — and the name moves to the
line below, next to the project. The compact rows of child sessions get the
same title; in the wide (full screen) view their name and project end the line
of columns, right of the age, instead. Rows without a task look the same either
way.

**Task status** — whose move it is, judged from the last answer (see [task
status](#task-status)); it is shown when the session has one and is gone while
the agent works. The `Status in the session list` setting picks one of three
looks: a framed label after the name (a name longer than 20 characters is
cut); the coloured name after the project name (`home · Решить`; on the name line
of a compact child or a search hit, at the end of the second line with `task
title`; alone there when the row does not show a project); or a 4 px bar at the
left edge of the list. Hovering shows the name and confidence. The colour is that
of whoever is responsible for the status — by default amber is your move, the
project's grey the agent's, purple someone else's, cyan nobody's, dim grey
unclear; a finished task is green.

### Steps of the task

A session can declare the steps of what it is doing with `claude-wt steps`
(name and share of the whole task, done or not); the picker only draws them and
needs a `ccfzf` whose `--state` carries them (`steps`, and `stepsTime` for the
time).

- **Bar in the list** — by default 3 px along the bottom of a row, and of a card
  from edge to edge. A segment per step, as wide as its share: a done step is
  filled, the one in progress (the first not done) is muted and fills with time
  (below), the rest are grey. The colour is that of the
  [step type](#step-types), so the bar shows what the session is busy with.
  Hovering a segment shows its number, name, share and state. A finished list stays full
  until a new one is declared. The row keeps its height. Compact child rows have
  the bar too.
- **Fill of the step in progress** — the time since the step began (the latest
  `steps done`, or the start of the list) against its plan (its share of the
  forecast), in whole percents up to 90: an overdue step does not look finished,
  only `steps done` completes it. It moves once a second without redrawing the
  row, with the `step text` column off too. Left to right; at the left and right
  edges top to bottom. Without a forecast, or with a `ccfzf` that sends no
  `nowStartedAt`, the whole segment stays muted.
- **Where it stands** — **Step progress bar** in Settings → **Columns**
  (`stepStrip` in `config.yaml`): **Top edge**, **Left edge**, **Right edge**,
  **Under the step line** or **Bottom edge**, the default. At the left and right
  edges the bar is 4 px wide and its segments go from top to bottom; at the left
  it moves right of the task status bar. Under the step line it is 250 px wide
  (narrower when the text is), inside the text of the row, which gets 7 px
  taller; without a step line it takes its place.
- **One bar per block** — at the bottom edge, when a head's row of child circles
  follows it, the bar stands under the circles (that row is a little taller
  then). On a card it is at the bottom of the whole block: under the circles or
  the subagent rows glued to the card. In the plain list subagent rows leave it
  on the head row. At the other four places it stays on the head's own row or
  card.
- **No bar** on closed sessions, search hits, zellij rows and on the phone.
- **Step line** — a line under the session name (in a card, the last line above
  a bottom bar): `Шаг 3 из 5: Пикер, 50%, время: 12:34 из 20:00`. The step is the
  first one not done, the percentage is the sum of the shares of the done steps;
  a finished list reads `Готово 5 из 5, 100%`. The time runs from the first
  declaration of the list; `из` is the forecast and is left out when there is
  none. It ticks every second, turns amber past the forecast and stops when the
  last step is done; from an hour it reads `1:12:34`. A long name is cut with
  `…`, the percentage and the time are not; in a narrow row (the line under
  260 px) only the word `время:` is left out. Without `stepsTime` the line ends at
  the percentage. No line on closed sessions, search hits, zellij rows, compact
  child rows and on the phone.
- **Answer** — the same segments with their names in a line under the pinned
  first line, and under them the step line, the same text as in the list, with the
  time ticking; both scroll with the text. A name that does not fit ends with `…`
  and is whole on hover. Shown on the phone too. Neither is shown for a closed
  session. Marking a step done does not disturb what you are typing. A segment
  is coloured as in the list; the one in progress has a frame of its colour and
  fills left to right.
- In Settings → **Columns** the checkboxes `list` and `answer` of `steps` turn
  off the bar in the list and the named segments in Answer; those of `step text`
  turn off the step line in the list and in Answer. All four are independent.

#### Step types

Every step has a type: by default research (cyan), code (blue), review (purple),
check (amber), deploy (crimson), text (green) and other (grey). `ccfzf` decides
it: an `id:` prefix an agent wrote (`claude-wt steps set '45 code: Picker'`),
else the first word of the name that starts with a word of some type, else
`other`. The step line has no colour of its own. The list of types — colours,
names, words, order — is edited in [Settings → Step types](settings.md). Each of
the ten colours has two tones for steps, a bright one for what is done and a
muted one for the rest of the step in progress, about equally bright across the
colours; `project` is white (near black in the light theme). Task statuses share
the names of the colours, not these tones. The bar is blue with **Colour steps by
type** off, and with a `ccfzf` that sends no colours; the step in progress fills
in blue too.

Stale sessions are dimmed — and so are the ones whose window is minimized on
this machine; the `dim stale` checkbox turns that off. A session is not dimmed
by age or by an old compaction while another one down its head tree is working —
running a turn or a background command, and heard from within
`stale.sessionHours`: it is waiting, not abandoned. So `hide dimmed` keeps its
row and `hide dimmed windows` its taskbar button. A minimized window and a
snooze still dim it. Dimmed rows are also
excluded from a tile layout. With nothing left to arrange, the tracker is not
asked and the picker stays open: the status line says `nothing to tile` (or
`nothing to cascade`).

Sessions sharing a name are told apart by a mark: the machine name first, and if
that matches too, the tail of the id.

**The status circle** — green: the agent is working; yellow: it is asking;
orange: it finished and the result has not been looked at; grey: idle;
transparent: the session is closed.

**Row columns** — the letter of the terminal the window is open in (`k` — kitty,
`i` — iTerm2, `z` — WezTerm), the machine, the short session id, the minutes
left on the one-hour prompt cache (yellow under 30, red under 15; empty while
the agent works and once the cache is cold), the share of context used, the age
of the last activity. Which columns to draw is a setting.

**PR link** — `↗ #19` on the session it was opened from.

**Executor model** — a head's child session without children of its own shows
the first letter of its model in the right corner under the session id (`O` —
Opus, `S` — Sonnet, `H` — Haiku); hover it for the full model id. The `model`
column checkbox hides it.

**Cost** — `$6` in the right corner under the session id, left of the executor
model letter (`$3 S`), in the same dim small type: it is needed rarely and
stays out of the main field of view. On a head row the sum for its whole tree
follows — `$6 · Σ$28`, closed executors included; `Σ≥$28` when some
descendant's cost is unknown, so the sum is a lower bound. The `Σ` sign is half-transparent, paler than the
numbers. The `cost` column
checkbox hides both numbers.

**Child sessions** — sessions a head session opened. The button next to the
hierarchy one in the status line cycles three views of their rows (remembered in
`ui.json`, `full` by default):

- `full` — rows like any other;
- `compact` — no agent reply, the project moves to the end of the name line
  (with a task title it stays next to the session name);
- `minimal` — all descendants of a top head (coordinators, executors,
  grandchildren) that stand in the same panel become one row under it: a status
  circle per session, lined up with the head's text, with the deploy mark where
  it holds a target. A click on the row past the circles or Enter unfolds
  compact rows below and folds them again (the row's tooltip says which); a
  click on a circle opens that session (Shift+click marks it seen or unseen), its name is in the
  tooltip. Circles that do not fit are counted as `+N`; a closed session is an
  empty ring. A dimmed head dims the row, and a child hidden by `hide dimmed`
  is not in it. A child whose head is not in the panel stays a compact row.
  While the search field is not empty nothing is folded.

**Claude Desktop sessions** are marked with a `c` in the window column, and
Enter returns them to the app itself rather than opening a terminal. The old
route remains as the `Resume in terminal` item in the `^K` menu. This works for
sessions of this machine: the app resumes a session by its transcript, and the
transcript lies where the session was opened.

## Card view

Moving the pointer to empty space in the list clears the card selection.
Enter then has no session to open. Moving over a subagent keeps the card selected.

**`Ctrl+J`**, or the button before the settings gear, switches the list between
rows and cards; the choice is kept in `ui.json` (`cards`). Only live Claude Code,
Codex and agy sessions become cards — history, projects, snapshots, zellij and
search hits stay rows, and the phone keeps the list.

A card shows the task (the session name when there is no task or the `task`
column is off) with its badges and the columns on the right; a status label —
`Working`, the task status, `Question`, `Unseen` or `Idle` — and next to it the
question, or what the session waits for, or the agent's reply; then the request,
the reply (when the line above holds something else), the background command and
your note; and the name, project, window host, model, id and cost. The column
checkboxes are the same as in the list. A card that needs you is tinted yellow,
an unseen result orange.

Cards stand in the order the sessions were created, the oldest on top, so the
sort switch is hidden. Child sessions follow the [child sessions](#the-session-row)
button: `full` — cards of their own, indented; `compact` — the same without the
text; `minimal` — circles glued to the parent's card. Subagents are glued to the
card too.

## Groups by status

With `Group active sessions` set to `By status` (Settings → General), live
sessions stand in groups: **Needs you** (a question, an unseen result or your
turn), **Waiting for someone**, **Later**, **Done**, **Working** and **Idle**;
apart from a question, an unseen result and running work, the group comes from
the task status. A head and its children stay together: a question anywhere in
the tree puts it in **Needs you**, running work in **Working**, otherwise the
head decides. Drag a group header to reorder the groups; the order is kept in `ui.json`. It
works both with rows and with cards. `By project type` groups them by the
project type instead, `By machine` — the default — by the machine.

Picker on the phone does not read this setting: it groups by status from the
start, and its **View** button changes that (see [web.md](web.md#picker)).

## Snooze

**`Ctrl+S`** on the highlighted row (the one under the mouse), or **`Snooze…`**
in the `^K` menu (or a right click), puts a session aside for a while. It is
offered for live sessions of this machine and for unread self-closed sessions
(in `Closed` or already in `Snoozed`), not for ordinary History or already-seen
closed sessions; on a session already snoozed it sets a new period. In answers
mode the key is `s`, for the session on screen (including unread self-closed
sessions).
The second screen lists `30m`, `1h`, `2h`, `3h`, `4h`, `6h` and `8h`, each with
the time it ends, then `Custom…`. Once you have snoozed something, the first
row is the last period you chose, such as `18h (last)`, with the key `s` / `ы`:
`Enter` or `s` snoozes for that long again (the same duration, not the same end
time), so `s`, `s` in answers mode puts several sessions aside in a row. Holding
`s` down does not pick it. The key of a period is its number of hours:
`1`, `2`, `3`, `4`, `6`, `8`, with `` ` `` / `ё` (the same physical key) for `30m`; `c` is `Custom…`. That key,
`Enter` or a click picks one; `Esc`, `←`, `Backspace` or `← Back` returns to the
menu, or closes the screen when a key opened it.

Snoozing marks a live session seen, so its taskbar button can be hidden at once;
its child sessions are not marked. A turn the agent finishes during the snooze
is unseen again. Unread self-closed sessions are not marked seen when snoozed,
so they remain unread until you press `q` or mark them seen. While snoozed, any
snoozed session (including questions, dialogs, unread closed sessions and
children of a snoozed head) is removed from the Answer queue, the tray counter,
`N sessions waiting` and the OpenDeck waiting slot, whether `hide dimmed windows`
is on or off. Cancelling the screen leaves the mark alone.

`Custom…` turns its row into a text field: type `2h30m`, `2h 30m`, `90m`, `3h` or
a bare number of hours such as `24` (whole hours and minutes, not zero), the end
time shows on the right, and `Enter` snoozes. Input that does not parse is highlighted and keeps the menu open; `Esc`
returns to the list of periods.

A snoozed session (its whole tree of child sessions for a live one, or a
snoozed unread self-closed session) leaves your live sessions or `Closed`
for the `Snoozed - N` sublist at the end of them (with grouping by project type
or status, a section of its own). It is collapsed by default, and a non-empty search opens
it. Snoozed rows are dimmed, so `hide dimmed windows` and tiling skip them;
`only live` and `hide dimmed` keep the sublist (under `/l`, `/r` and `/h`,
closed snoozed sessions stay in History). Opening a snoozed live session does
not wake it; reopening a snoozed closed session or marking it seen drops its
snooze. The picker does not
keep the children of a snoozed session warm
([Keep child sessions warm](settings.md)): they are compacted as usual. Nor does
a snoozed branch keep its parents warm (**Keep parent sessions warm**).

An agent can snooze its own session with `claude-wt session snooze` (needs a
ccfzf that reports it). The list window applies each request once, on its next
poll, to a live session: the session is marked seen as with your snooze, leaves
Answer and returns to unread when the time is up or on `Unsnooze`, even if you had
already read it. `Unsnooze` is final for that request. The agent can withdraw
only a snooze its request made, not one you set, a request does not replace a
snooze you set after it, and your `(last)` period does not change. A Codex
session leaves Answer but keeps its taskbar button: ccfzf does not mark its turn
as quiet, so the end of the turn that asked counts as unseen.

Something new wakes it before the time is up — what would call you by its taskbar
button:

- your prompt or answer, mail from outside delivered into the session (Telegram,
  agent bus), a new question or permission request — in the snoozed session or in
  any of its child sessions;
- the loud end of a turn of the session you snoozed, also one that started before
  the snooze.

Results and reports of child sessions, quiet turns, a head's prompt to its child
and opening the window do not wake it. The wake-up looks like the end of the
time: the tree comes back and the button blinks. Mail and new questions need a
ccfzf that reports their time, and a snooze saved by an older picker is left
until its time.

**Codex** and **Antigravity** (`agy`) sessions report less: mail does not wake
them, and ccfzf gives no time of your prompt or of a new question. A snoozed
`agy` session still wakes at the loud end of its own turn; a snoozed Codex
session waits for the time or `Unsnooze`. Neither wakes a parent's snooze.

**`Unsnooze`** wakes the whole tree (or returns a closed session to `Closed` and
Answer) at once, silently. When the time runs out instead, the tree comes back
and the taskbar button of a live session you snoozed blinks yellow for up to an
hour (windows11-manager, a session with a window); a closed session returns to
`Closed` and Answer without blinking. If a live session was waiting or unread
when snoozed (or was snoozed with `s` from Answer), waking by timer or
**`Unsnooze`** returns it to unread, Answer and the tray counter (with a yellow
blink on timer, silently on `Unsnooze`); an already-seen quiet live session
snoozed from the list does not return to unread or Answer.
Its HTML dashboard does not show snoozed sessions at all. Snoozes survive a
restart of the picker.

## Auto extend

With **Auto-compact** on, check **Global Auto extend** just above **Settings…**
in the tray menu or in **Settings → Auto-compact**. Both checkboxes control
the same setting. Every eligible remote Claude Code session gets a dot after
52 idle minutes regardless of `extendAfter`. Snoozed and dimmed sessions are skipped.
After the first global extension, 3 hours without your input trigger one
Telegram reminder. At 12 hours global extensions pause until you write again.
Turning this off also drops the dots still waiting in the queue, and leaves
manual timers and parent or child rules in effect.

With **Auto-compact** enabled (`autoCompact.enabled`), `^K` / right-click on any
live remote Claude session offers **`Auto extend…`** right after
**`Auto-compact: on/off`** (when active, **`Stop auto extend`** appears right
before **`Auto extend…`**). It does not require **Keep child sessions warm** or
**Keep parent sessions warm**, and it works even when **Auto-compact: off** is
set for that session (sending `claude-wt session extend --force` and never
falling back to `/compact` while Auto-compact is off).

The second screen (`<name> — Auto extend`) works like [Snooze](#snooze):
`1h`–`8h` on keys `1`–`8`, `Custom…` on `c` (same parser: `2h30m`, `2h 30m`,
`90m`, `3h`, or bare hours), the last chosen duration as `<dur> (last)` on `e`,
and `← Back` (`Esc` / `←` / `Backspace`). While active, the row shows a compact
flame icon and remaining time next to the name (tooltip `Auto extend until HH:MM`),
and **Session info** shows `auto extend: 3h 40m (until HH:MM)`. Timed auto
extends ignore `extendThreshold` and dimmed/snoozed checks, survive a restart
(`auto-extend.json`), and are automatically pruned when expired or closed.

All auto-extended sessions (both manual and automatic parent-child) are sent to
windows11-manager in `POST /claude-wt/cache-warn` (`autoExtend`), even when
`cacheWarnMinutes` is `0`, so its dashboard and StreamDock do not mark their
cache red.

## To background

**`Ctrl+B`** on the highlighted row, or **`To background`** in the `^K` menu
(under `Snooze…`; `b` there), minimizes the session's window and takes its button
off the taskbar until the session has something to ask — the same as
`claude-wt window taskbar <session> background`. Windows only, and only for a
session with a window on this machine (windows11-manager does the work). The
picker stays open; the key does nothing in answers mode.

While that window is in the background, the same place in the menu reads
**`From background`** and `Ctrl+B` / `b` do the reverse: the mark is removed
(`claude-wt window taskbar <session> auto`), so the taskbar button returns, and
the window is raised. The picker stays open with the same row, search and scroll;
with pin off it takes the "until closed" pin, so losing focus does not hide it.
Pressing `Ctrl+B` twice in a row therefore sends the window away and brings it
back, without waiting for the list to catch up. The keyboard goes to the raised
window: click the picker before the next `Ctrl+B`. A window you raised from the
background with Enter offers `To background` again. With an older windows11-manager or ccfzf that does not
report the state, the item always reads `To background`.

`Ctrl+B` belongs to this action now: a `hotkey: Ctrl+B` of your own action in
`config.yaml` is ignored, give it another combination.

## Autopilot

A head session may carry an **Autopilot** item in the `^K` menu (under
`To background`, no letter): **`Autopilot on`** or **`Autopilot off`**. It types
`autopilot on` / `autopilot off` into that session the same way an answer from
Answer mode is sent; in a working session the phrase is queued. The status line
says `autopilot on sent`, the reason nothing was sent (`a dialog is open`), or
`check its window - the command may have been sent` — the picker never retries
on its own.

While autopilot is on, a crossed-out person stands next to the session name, in
the list and in the Answer header (the `answer` checkbox of the `autopilot` row
in Settings → Columns hides it there). The choice in the `list` column of that
row (`autopilotMark`) moves it in the list only: `Always, after the name` (the default), `On hover,
after the name` (the place is kept, so nothing shifts), `On hover, after the
time` (past the age of the row) or `Never`. The mark follows what `ccfzf --state`
reports, not the menu item: it changes once the session itself has recorded the
new state.

**Show the autopilot mark on** (`autopilotMarkFor`, under the table in
Settings → Columns) picks which sessions are marked. `Sessions on autopilot
(crossed-out person)` is the default and is what is described above. `Sessions
without autopilot (person)` turns it around: a person stands next to every live
session that is not on autopilot, and autopilot sessions have no mark. Ordinary
sessions (Claude, Codex and agy without a head role) count as not on autopilot,
while head sessions of all three follow their `autopilot` field; closed
sessions, zellij rows and executors and coords of a head have no mark. A nested
head with autopilot off does. Both settings of the `autopilot` row work on
either mark.

The item is there on Windows only, for a live session with a window on this
machine, and only when `ccfzf --state` reports the `autopilot` field (Claude,
Codex and agy head sessions; an older ccfzf does not report it at all). For
Codex and agy, toggling via `^K` works while the session is waiting (while it
is working, the manager rejects it).

## Telegram mark

A session with a Telegram chat connected to it (`claude-wt telegram connect`,
the `/telegram-connect` skill) carries a paper plane next to its name — in the
list, on a card and in the Answer header. Hovering it names the chat:
`Telegram: Anna Example (@anna_example)`, plus `, topic 12` for a forum topic. The
login is there only for a chat connected as `@login`; one connected by a numeric
id, a link or `last` shows its title only. There is nothing to click and no
setting. The mark follows the `telegram` field of
`ccfzf --state`: an older ccfzf does not report it, and a closed session has
none.

## Keys

**The `^K` menu** — actions on a session; an item fires on a bare letter,
without Ctrl. For your own actions from `config.yaml` the letter is set by the
`menuKey` field. The menu of a session starts with **Show** — the same as
`Enter` on the row — and **Answer** (Windows only; on a Mac it is just
**Show**), with a separator under them; neither has a letter, and **Show** is
the highlighted item when the menu opens. Project, snapshot and zellij rows and
the phone menu have no **Show**.

A disconnected session has a red broken-chain icon right after its name, in the
list and in the Answer header, and a hollow circle. The icon's tooltip says which
case it is: `Disconnected: the window is left, the agent is gone`, or
`Disconnected: the ssh link is stuck, the agent is running`. After a link is lost
in the middle of work the icon and **Reopen session** appear in about 3 minutes,
for an idle session in about 1. A session whose
agent is gone stays among the live ones, Codex and Antigravity too, and `Enter`
raises its old window.

**Reopen session** brings such a session back. With the agent gone nothing is
stopped or asked, for Claude Code, Codex and Antigravity alike: windows11-manager
on this machine closes the dead window and resumes the session in its place;
without the manager a new terminal opens and the old window stays (always so on
a Mac: its window manager does not take this request). Otherwise it
stops the session's process (`SIGHUP`) and resumes the session, after a
confirmation. That one is there for a stuck ssh link (the agent runs, its link is
dead) and for a running Codex or Antigravity session with no window anywhere —
the ones in **Live without window**. For
Claude Code the session is resumed in a new terminal on this
machine. For Codex and Antigravity the confirmation warns that the current turn
will be cut off; if there is nothing to open the session with on this machine,
the picker says why before asking and leaves the process running. Otherwise it
waits up to 15 seconds for the process to leave the
list and then opens the session the way `Enter` opens a closed one (through the
window manager when there is one), so the new window belongs to the row. If the
process is still running, nothing is opened. `Enter` on a running Codex or
Antigravity session without a window only says the window was not found and
points here. A row needs a folder — and a process id, unless the agent is gone —
and a local session on Windows has no item. The tray's **Reopen disconnected
sessions** takes the disconnected ones only; its confirmation lists the ones with
a running process, and those with the agent gone are brought back even if you
cancel it. Right after the picker was hidden for a long time, with both kinds at
once, it brings back the ones with the agent gone; press it again for the stuck
ones.

**Close window**, right after **Reopen session** on a row whose agent is gone,
only removes it: windows11-manager on the window's machine closes the dead
window and opens nothing — for a row with nothing to resume, say. Nothing is
asked. The status line says `Closed <name>`, or `Could not close <name>:` with
the manager's reason (`update windows11-manager` for one that does not know the
command yet). The item is there when that machine's window manager has announced
its HTTP address — not on a Mac window, a local session on Windows, a Claude
Desktop session or the phone — and has no hotkey.

**Click and Ctrl+click** (`Cmd+click` on a Mac) on a session row do what
`Click on a session` and `Ctrl+click on a session` say: `Show the session` (the
default for both) or `Open Answer`. `Open Answer` works where the row has an
**Answer** item; a project, snapshot or zellij row, and any row on a Mac, opens
as usual. `Enter`, `Ctrl+Enter`, `Shift`+click, the child circles and the
waiting line do not change.

**Ctrl+Enter or Ctrl+click** (the click only while it shows the session) — open
the session on whichever display the mouse
is on, and leave the window there: the window tracker will not pull it to where
this session lived yesterday, nor to a rule from its own config. This works
where the window manager opens windows (Windows); it does not consult the
`Open sessions on active display` checkbox — that one is about every opening at
once, while the modifier is about one.

**`^F`** unfolds the window into wide mode: the session is shown as a card with
the request and the agent's reply, while groups, projects and snapshots stand
next to it as blocks, each with its own scroll. `↑/↓` move inside a block,
`←/→` between blocks. Everything else — search, prefixes, actions, Enter —
works exactly as in the narrow list; the mode is remembered in `ui.json` and
survives a restart.

**`Ctrl+J`** switches between rows and [cards](#card-view).

**`Ctrl+Shift+M`** (Windows) opens the [Messages window](#messages-window).

**`/s`** opens snapshot mode, when the window manager is reachable — see
[Configuration](configuration.md#layout-snapshots).

**Answers mode** (Windows only) answers a session's questions without raising
its window, in an [Answer window](#windows) of its own. Open it with **`Alt+Win+F10`** (the session whose window you are
in, if it has something to answer — it is marked unread first; a working Claude
Code session is shown too and is not marked — otherwise the first waiting
session), `^R` in the list (the selected session; with no session selected —
the first waiting one, or the Answer that is already open, as it is), the waiting line, `^K` →
**Answer** (every session has it, whatever its status), or `/a` in the search line. The panel shows the questions and options in full, with the
agent's last message below them: a digit (`1`–`9`) or a letter picks an option
of the current question and moves on, `↑` / `↓` move between questions,
`Backspace` undoes the last pick, `Enter` sends (`1a 2b`). The mouse does the
same: click an option, a question or **Send**; double-clicking an option picks
it and, once every question is answered, sends. Picking an option of the last
question, or moving to it, also scrolls **Send** into view (unless the current
question would then be pushed off screen). In an AskUserQuestion dialog a
digit or a click picks the option at once. `Ctrl+R` refreshes the open
answer in place: picks and scroll stay if the questions have not changed.

**`Shift` marks a pick** as a question the agent should have decided by itself:
`Shift` with a digit, a letter or a click picks the option, marks it and moves
on, and the answer line reads `1a! 2b`. `Shift` by itself never sends — not on
the last question, not on the only one, not on a repeat: `Shift` on a marked
option takes the mark off and keeps the pick. Once every question is answered,
the last picked option pressed again without `Shift` sends as usual, mark
included; any other press of a marked option without `Shift` drops the mark. The
mark travels with the answer and windows11-manager types it as `1a!` (an older
one types `1a`). There is no mark in an AskUserQuestion dialog (a digit or a
click still sends at once there), on your own answer to a question, on the phone
or from the deck. `Shift+7` in a Russian layout stays `?`; pick the seventh
option by its letter or a click there.

Options stay clickable while a comment or own-answer field is open: the click
picks, and the field keeps its text and focus. A click that sends (a double
click, `Ctrl`+click on the last unanswered question, the picked option again)
saves what you have typed and sends it in the same answer. With the `?` field
open such a click does not send, so the question you are typing is not lost.
**Send**, `✎`, links and question headers only return the focus to the field.
Text selected with the mouse stays selected while a comment, own-answer or reply
field is open, and `Ctrl+C` (`Cmd+C` on a Mac) copies it. The next letter you
type goes to the field again.
A comment or `?` on text selected in a question opens its field under that whole
question, so the options of the question stay uncovered.

**`Ctrl+Enter`** sends like `Enter` and stays: the window keeps this session,
whatever `answersAfterSend` says, and its next answer or question appears by
itself, usually within a second or two. Where `Enter` opens the reply field, so
does `Ctrl+Enter`. `Ctrl`+click on **Send** does the same; `Ctrl`+click on an
option picks it and, once every question is answered, sends and stays. With pin
`off` it becomes `once`, so a click in another window does not hide Answer. In a
comment field `Ctrl+Enter` does nothing. A plain `Enter` still follows the
setting.

The first line of the panel — the session, its state and the waiting counter —
stays at the top while you scroll; the task and its status scroll away with the
text. Moving the choice with the keys never leaves it under that line.

While Answer is open, the right side of its header refreshes by itself every five
seconds: the waiting counter, the queue for `Tab` (new questions join it in the
manager's order; a session you left with `q`, `w` or `s` is offered again only
after it has left the queue and come back) and the `closed` mark, with the keys
of a closed session; typed text stays. The text under the header is not swapped
while you may be reading it: when the session on screen answers again, the header
says `new answer · ^R` (`new answer` on the phone, where **Refresh** takes it).
Only a panel with nothing to lose — `nobody is waiting`, or `the agent is working`
and other reasons with nothing typed — takes the new text at once; on the panel
of a session it is asked for every second. On an older
answer only the counter and `closed` change. While an answer is being sent or a
session closed, and on a failed request, the header keeps what it had. The status
dot, child dots and figures keep their own pace (every 10 seconds with only
Answer open).

The keys of a panel are not spelled out on it: hover the `?` icon pinned at the
top right of the answer area (right below the header when one is shown). The
line under the questions (under the text on a finished answer) shows only
`draft` when a reply is typed but not sent, and the number of comments while the
reply field is open; when empty it is hidden. On `nobody is waiting` the empty
header is hidden too.
`q` marks the session seen and moves to the next waiting one. **`Shift+Q`** is for a session that should not have called you: it does the same and
saves the panel's text — the answer, the questions with their options, or the
dialog — to the false-call file on the aggregator machine
(`claude-wt session false-call` over ssh; the file is
`~/.ccfzf/stats/false-calls.jsonl`). It works in any layout; in a reply or comment
field it types the letter. It does nothing on `Loading…` and on older answers.
If the text is not saved, the status line says why (`update ccfzf` for an older
one), and the session is seen anyway; if the window has already closed on the
last session, the reason shows the next time Answer opens.
The panel header is the session's list row: its name and marks, and on the right
the prompt cache timer, the context used, the message count (hidden below
`prompts.showFrom`, yellow from `prompts.warn`, red from `prompts.hot` — defaults
`10 / 30 / 50`) and the age, with the
colours and the `context` / `cache` / `prompts` switches of the list (a session
that is not in the list gets only its name and state; the session id is not shown). In a narrow window the
name is cut, not these figures.

After the name and its marks stands a dot for each running child session
(children, their executors and so on), the same status circle and deploy mark as
in the [`minimal` child rows](#the-session-row), with the child's name in the
tooltip; closed children are not shown. The dots give way before the name:
those that do not fit are counted as `+N`. A click on a dot brings that
session's window forward the way `e` does, and Answer stays on its own session.
On the phone the dots only show.

A click on the name opens the list with this session selected, and Answer stays
open. If the row is folded away (a collapsed panel, a `minimal` child row), the
search line appears with the name in it; if it is not in the list at all, the status
line says `Session is not in the list`. Not on the phone.

`e` brings the window of the session on screen forward — the same way `Enter`
opens its row in the list — and Answer stays open on it: with pin off it is
pinned until closed, so the raised window ends up on top. If the window cannot
be raised, the panel says why and the pin goes back.

The scrollbar starts below the Answer header. The eye and cross stay at the
right edge after both counters, even when a scrollbar appears. Log entries
show `log` before the history counter, as in `log · 6 of 6 · 11:11`.

In the Answer header, click the first number in `10 of 11` for an older answer
and the second for a newer one. In `[1 of 2 waiting]` the numbers go to the
previous and next waiting sessions (`Shift+Tab` and `Tab`). Click `new answer`
to refresh (`Ctrl+R`).

Right-click the name or press `Ctrl+K` to open the session menu. If the
session is in the list, left-click its name to show it there. The eye marks
the session seen and moves to the next waiting session (`Q`). The cross asks
for confirmation before closing it (`W`).

If the session has no list row, the menu uses its ID. **Mark seen** works
like `Q`, even on closed sessions. **Show** is available for live sessions.
**Snooze** is available for live sessions and unread closed ones. Closing
requires a live session with an idle agent and a configured SSH host.
If no actions are available, the status line says so.
Settings → Columns → answer lets you hide either button.

`Ctrl+↑` / `Ctrl+↓` page through the session's recent significant answers —
questions and the summaries the agent marked — and the header then says
`2 of 3 · 00:19`. The mode opens on the
newest unanswered one if there is any. Unanswered questions can be answered from
an older message too; answered or superseded ones are read only, and the panel
says why. Picks and typed text stay with their own message.

For a Claude Code session the first `Ctrl+↑` also reads the session log
(`ccfzf --answers`, up to 50 earlier answers; turns that only went to wait for
something are skipped), so the answers the picker never saved are in the same
row: `log · 7 of 23 · 19:04`. The answer of the last turn is in that row
only when the live panel has none (no window, nothing to answer) and the agent
is neither working nor waiting on a dialog. Such an answer is read only
(`read only: from the session log`). The list is read again for another session,
after a sent answer, after `Ctrl+R` and when Answer is opened anew; `Ctrl+R` on
an answer from the log keeps it on screen. If the log cannot be read (an older
`ccfzf`, ssh is down), only the saved answers are paged and the panel says
`session log unavailable: …`. Codex and agy page the saved answers only.
A working Claude Code session takes a reply too: open **Answer** on
it, and on the `the agent is working` panel press `r` or `Enter`; the text is
typed into the session, where Claude Code queues it (`queued`). Codex and agy do
not. It is not counted as waiting.

Under `the agent is working` the panel shows the session's last message with its
time (`last message 05:47`): the newest text of the running turn, or the answer of
the turn before when this one has written none yet. It is read from the session
log a moment after the panel opens, and again on `Ctrl+R` (**Refresh** on the
phone) and after a reply is sent. By itself it is read again only when the
session has finished a turn and started the next one while nothing is typed;
within one turn it does not update. `Ctrl+↑` then goes to the answers before it. Claude Code does not always write a mid-turn
remark to the log, so the window may already show something newer. If the log
cannot be read, the panel stays as it is. Codex and agy show none.

When an answer is not sent —
refused, unclear, or the questions changed — the comments and reply text are no
longer tied to their message: they move to the panel you see next, and to the
session's following messages, until you send or delete them; so does text
typed on the `the agent is working` panel and not sent. A reply field left open
by such a refusal is scrolled into view; the reason is in the
[status line](#status-line). On a panel that
cannot take them they are listed as lines. Picks stay with their questions. A
refusal can put the reason in place of the questions (a non-empty input box, for
instance); when they come back, the panel is scrolled to where you were. This
needs a matching windows11-manager; with an older one the panel takes no reply.
Any question can also be answered in your own words: press `Alt+Q` (the key from
Settings) with nothing selected for the current question, or click `✎` at the end
of a question. The field opens under that question; Enter saves and moves on to
the next unanswered one, saving an empty field removes the answer. The text shows
under the question's options, goes together with a picked option or instead of
it (`122+`, `123b+` in the `answer:` line), and is sent as `122 - text`. If an
unsent answer's number now belongs to a different question, the text moves to the
comment list quoting the old question and the new one counts as unanswered. Hover over `✎` in the right margin beside a commented passage to read the comment.
Click it to edit the comment there. Saving an empty comment removes it and its pencil.
With a selection `Alt+Q` still comments on it, and `r` still writes a general reply. This needs a
windows11-manager that keeps the history; with an older one nothing changes.

**Allow button** (shield icon at the end of a question, before `✎` and `?`): one
click types the question's command into another session and answers `a`. It is
there when all of this holds: the question says `(ок)` or `(ok)`, names exactly one
open session as `@name` (not the one asking), has `insert`, `paste` or `встав…` in
its text or in option `a`, and the message holds exactly as many code blocks as
there are such questions (`message` blocks are not counted) — they pair up in order. A read-only item and a message
cut short (it ends with `…`) get no button. Hover or focus shows
`Send to @name, then answer 248a` and the whole command. The click types the
command and Enter into `@name` (a working Claude Code session queues it); `a` is
picked only after it was sent, and the answer goes out at once when nothing else is
unanswered. The command is never typed twice: after it was sent the button only
picks `a`, and after an unclear outcome it only asks you to check that window. A
refusal (a dialog there, a non-empty input box, no window) sends nothing, shows the
reason under the questions and can be retried. If you leave the question while
the command is going out, it is still sent but the question stays unanswered.

### Compact before running a plan

When an agent asks to approve a plan and its context is large, it can add a line
with the words `compact` and `prompt` (or `промпт`) and a code block with a
prompt to continue after compacting — the same block that gets the compact
button. Answering such a message then sends `/compact` first, and the answer with
that prompt as one message after it:

```
1a

<the prompt>
```

All of this has to hold, otherwise the answer goes out as usual: it is the latest
answer of a live Claude Code, Codex or Antigravity (`agy`) session (not a history item); every
question is answered and there is no comment or own answer; at least one question
says `(ок)` or `(ok)` and each of those got its first option; the message holds
exactly one such block; the session's context is at least
[`autoCompact.beforeRun`](settings.md) tokens (250000, `0` turns it off) and
Auto-compact is not turned off for it in `^K`.

While the session is in the middle of a turn the answer goes out as usual and is
queued, without compacting. If the second half fails, the answer with the prompt is copied to the clipboard
and the hint says whether `/compact` went out; sending again from the same frame
types the plain answer. Answers from Telegram or from the deck are sent without
compacting.

Questions already answered, by an option or in your own words, fade, so the ones
left stand out. The current question never fades: move to an answered one or click
it to read it at full strength. **Dim answered questions** on the Answers settings
tab (`answersDimAnswered`) turns this off.
Once every question is answered, the focus moves to **Send**: a bar marks the
`answer:` line, the button gets a frame, and no question is current, so all of
them fade. `Enter` sends and the last letter again still does; another letter
changes the last answer and leaves the focus where it is. `↑` goes back to the
last question, `↓` to the first, `Backspace` takes the last pick back, a click on
a question moves to it; while everything is answered, **Send** is one more stop
of `↑` / `↓` after the last question.
When a question lacks context, press `?` (in any layout) for the current question,
or click the `?` button next to `✎`: type what is unclear — or nothing, meaning
"explain in more detail" — and press Enter. A second click on the same `?` sends
too (so does a double click), with whatever you have typed. `asking…` appears
under the question and is replaced by the explanation, a `▾ Details: <your words>`
block; answering goes on meanwhile, several questions can be asked at once, and
asking again about the same question builds on the earlier details. A failure
shows its reason and `retry`. A click on the header line folds a block to
`▸ Details: <your words>` and back; a folded block stays folded when its answer
arrives and after a restart. The explanation is written by a background fork of
the session (`claude-wt session clarify` on the ssh server, same model, no tools,
nothing saved); the session itself never sees your question or the answer, and
neither goes into what you send. Details are kept until the answer is sent.
To ask about particular words, select them in a question, an option or the
agent's text and press `?`: the same field opens under the selection, and the
block, `▾ Details: «the words» - <your words>`, lands under the paragraph, list
item, code block, table or option that ends the selection, with the words
highlighted. If the words are no longer in the text, the block stays at the end.
Folding, `retry`, keeping and asking again work as above. It works on a frame with
questions and on a finished answer without them (with nothing selected `?` there
says `select text first`). Selecting works in the Windows window only: the phone
page has no `?` key.
Both kinds work
for Claude Code sessions on the ssh server; otherwise `?` says why not. A fork costs
money: a few cents when it reuses the session's prompt cache, the price of the whole
context when it does not.
Picks, comments, reply text and message cards are kept until sent: closing the
window or restarting it does not lose them (the 50 most recently edited messages,
plus up to 200 with a message that was already tried, and every one with an unknown outcome; the `answersDrafts` key of
`ui.json`).
The reply field and the comment field (comments, own answers, details) suggest
`/` commands and `@` sessions or usernames as the [task window](#task-window)
does: the same list under the field, the same order, search and keys. While the list is open the
arrows, `Tab`, `Enter` and `Esc` belong to it: `Enter` inserts instead of sending
or saving, `Esc` closes the list and keeps the field; with a name typed in full
and the arrows not used, `Enter` does what the field does, and `Shift+Enter` is
still a new line. Commands are those of the project of the session you answer,
for Claude Code sessions only (codex and agy take none, so `@` offers them
sessions only); without its row in the list, with an older `ccfzf` or no
connection there are none.
A reply that starts with `/` or `!`, with no option picked, is refused, because
Claude Code would run it. **Allow replies starting with /** on the Answers
settings tab (`answersAllowCommands`) lets the `/` ones through as commands;
quoted text you selected stays in quotes and is never run.

### Messages to people

An agent can put a draft of a message to a person into its answer as a code block
labelled `message` (not nested in a list or quote, with its closing fence). Answer
draws it as a card: **Message → <chat> (Telegram)** (`<chat>, topic 12` for a
forum topic), the text and a **Send with
the answer** checkbox. A plain `message` block goes to the chat connected to the
session ([Telegram mark](#telegram-mark)). The text is literal: `**` and
`[text](url)` are shown and sent as they are. Without a connected chat the card
says `no chat connected` instead of the checkbox; editing and copying still work.

The agent may name the addressee and the message being answered in the block's
label:

````
```message to=@login reply=12345 topic=12
Text of the message
```
````

- `to` is `@login`, a `t.me/login` link or a numeric id, never a name; without it
  the message goes to the connected chat. `reply` is the id of a message in that
  chat, `topic` a forum topic. All three are optional. An unknown or malformed
  parameter gives a card without a checkbox and `bad block: …`.
- Such a card does not trust the agent with names. The picker asks Telegram once
  for all cards of the answer (`claude-wt telegram resolve`, recent ccfzf) and
  shows what it returned: **Message → Name** in larger type, `@login`,
  `group, 34 members` or `channel`, and under the header the quote of the message
  being answered (author, `DD.MM HH:MM`, up to three lines). Until the answer
  comes the card says `looking up…` and has no checkbox.
- If Telegram does not find the addressee or the message, or the request fails,
  the card gives the reason and a `retry` button; nothing is retried by itself.
- The checkbox remembers the chat, topic and message you saw, and the message goes
  there. Without `to` the connected chat must still be the same; with `to` it does
  not matter. If a later lookup returns another chat or topic, the mark is cleared.
- With a reply the message is not sent at all when the original is gone.
- History and the phone do not ask Telegram: the header shows `to` and `reply` as
  the agent wrote them.
- Several cards can go to different people; each has its own checkbox, and `m`
  works only when the answer has one card.

- **Mark** with the checkbox, or with `m` when the answer has one card and the
  current question has no option `m`. Nothing else marks a card, any change of
  the text clears the mark, and the mark is not kept over a restart.
- **Send** is sending the answer. Marked messages go first, one by one, then the
  answer to the agent with a line
  `[sent to Telegram: <chat>, id <n>] as drafted` (for a card with parameters
  `[sent to Telegram: <name> @login, id <n>, reply to <m>]`), or with the final
  text quoted under it if you changed the text. If a message does not go out, nothing is
  typed to the agent. If it went out and the answer was refused, the line goes
  with the session's next answer.
- On an answer without questions a marked card adds a **Send** button and Enter
  sends at once; `r` writes a reply to go with it. With a saved reply draft Enter
  opens the field first.
- A double click on an option sends as usual, marked messages included. From the
  deck an answer with a marked message is not sent: send it from the window.
  [Compact before running a plan](#compact-before-running-a-plan) is skipped.
- **Edit by hand:** `✎` or a double click on the text; the double-clicked word
  stays selected in the editor. `Enter`, `Ctrl+Enter` or leaving the field saves,
  `Shift+Enter` is a new line, Esc cancels. Saving sends nothing.
- **Rewrite by instruction:** select words in the card (or nothing, for the whole
  text), press `Alt+Q` and type what to change, for example `shorter`. The
  selected words are already in the field as `> ` lines, with the cursor under
  them. Select more of the same card and press `Alt+Q` again to add another quote
  with its own comment; what you typed stays. A field that holds only quotes is
  not sent: the bottom line asks for an instruction. A fork of the session
  rewrites the message (`claude-wt session rewrite-message`, Claude Code only);
  `undo` takes one step back. The instruction is not a comment to the agent.
- **Both at once:** the instruction field stays open until Enter or Esc in it, so
  you can fix words by hand and collect remarks for the agent in any order.
  The text below moves down to make room for the field, so the next card stays
  in reach.
  - `✎` or a double click opens the editor, the field stays under the card.
    Double click and `Alt+Q` quotes that word: the edit is saved and the quote is
    added to the field.
  - `Enter` in the editor saves, Esc drops only the edit; both return to the
    field. Clicking from one into the other saves the edit.
  - `Enter` in the field saves an open edit and rewrites the text as it is now.
    `undo` keeps the field, and after a rewrite brings back your hand edits.
  - Another card can be edited meanwhile. `Alt+Q` on it says
    `finish the open rewrite first` if the field holds more than quotes. On a
    card that is being rewritten or is already sent it does nothing, and the
    quotes stay in the field.
- **`unknown whether it was sent`** (a timeout, a broken connection): the card is
  locked on that text. `check` looks for the message in the chat: found means
  `sent`, `not found in the chat` unlocks the card so you can mark it again.
  During the first minute after the attempt `not found` does not unlock, since
  the message may still be on its way.
- A message holds up to 4096 characters. If the session was connected to another
  chat after you marked a card without `to`, sending is refused until you mark it
  again.
- If a newer answer arrived while you were reading this one, nothing is sent:
  press `^R` first.

Cards can be marked and edited only on the latest answer of a waiting session,
in the desktop window. In history, on the phone, and for a working or closed
session they can only be read and copied. Sending needs a session on the ssh
server with `claude-wt telegram send` from a recent ccfzf (an older one says
`update ccfzf`) and a windows11-manager whose panel takes replies.

### Deck keys

With an OpenDeck or Stream Deck board driven by windows11-manager and the
streamdock-http-button plugin, the keys follow Answer while it is the active
window: the options of the current question, **Enter** once everything is
answered, and actions on the session — mark seen, close, next and previous,
show its window, snooze, task status. A press does what the key or the click
does; holding an option picks it and opens your own answer to that question,
sending nothing. While a field is open only Enter, Esc, next and previous get
through; while a screen such as Snooze is open, only Enter and Esc. On a closed
session the picker marks what it tells the manager (including whether snooze is
allowed for an unread self-closed session), so that a matching
windows11-manager leaves off the keys Answer refuses there; a past answer is
marked the same way, for the task status key. The picker
tells the manager of its own machine what is on screen — the session, the
option letters, whether a field is open — never the text of questions, answers
or comments. The deck can also open Answer and the list. With an older manager
the board stays as it was.

### Task status

The task of the session stands under the header of an answer in larger type, up to
two lines (the session host sends at most 120 characters), whatever the `task` column switch of the
list says. The line below it shows whose move it is, in the same colours as in the
session list. The task is the open item of a vault `tasks.md` signed with this
session's name; its status is the `Статус:` sub-item. The status line appears for
sessions on the ssh server that have a message to judge.

- **`t`** (or the `t` button) asks the model to judge the last message and writes
  the status. When the line already shows a detected status that differs from the
  file, `t` saves it (**Save** `t`); when the file already holds it, `t` detects
  again. `t` does not work on past answers (`Ctrl+↑`, read-only ones) or while a
  reply field is open.
- Below the confidence threshold nothing is written: `not sure, pick:` offers the
  three likely statuses. If the model says the task is finished, **Close task**
  is one of the choices.
- After a write the line shows `was: <previous>` and **undo**.
- Clicking the status name opens the list of all statuses; picking one writes it.
- On a finished task the line offers **Close task**: it sends the session a plain
  text request to close the task, for every agent. With a recent ccfzf the text
  also names the vault's `close-task` rules file, so a session outside the vault
  can follow it. The button is missing when the panel cannot take a reply.
- With no open task signed with the session (a finished one does not count) the
  line is hidden; `t` judges the message and shows the status, but never writes it.
- With two tasks signed the status is shown but never written.
- Until the answer from the session host arrives, the line shows the status the
  session list already has.
- With **Detect when a message opens** on, the status is determined once per
  message, 0.3 s after it opens; not for working sessions or past answers. The
  detection settings of the session host apply: with **Only sessions linked to a
  task** others are left alone, with **Skip messages with questions** such a
  message gets the deciding status without asking the model, and the task file is
  written only with **Update the task file automatically**. A failure stays on
  the line and is not retried; `t` retries.
- With **Detect at the end of every agent turn** the same happens on the session
  host when a Claude Code turn ends; codex and agy statuses appear only from
  Answer.

A session can move on while its question is still open. When it declares, after
the question, that it waits for someone else (`claude-wt wait set --kind
external`), a note appears above the questions (above both copies, see below):
`HH:MM · waiting for: …`, and under it the first two lines of its last reply,
unless it is working. It appears and goes away by itself, within the ten seconds
of the next state poll, and changes nothing else: what you picked and typed stays,
and the answer can still be sent.

When the agent's last message is too long to fit on screen, the questions are
repeated below it, so you can answer without scrolling back up. A quote in the
agent's text (lines starting with `>`) is shown with a bar on the left. `http://` and
`https://` links in the agent's text (not in questions or options) open in your
browser on click.

A code block in that text (also inside a quote or under a question's details)
shows a copy icon in its top right corner while the mouse is over the block. A
click copies the whole block without the ``` lines; the icon turns into a green
check for 1.5 seconds. It works while the comment field is open too, answers
nothing, and keeps the focus and your selection. There is no hotkey for it.

**Compact, then continue.** A second button, always visible in the block's top
right corner, appears when the last non-empty line before the block contains the
word `compact` and «промпт» or `prompt`. One click, without a confirmation,
sends `/compact` to the session and then the text of the block as the next
message. It is there only in the last answer of a live Claude Code, Codex or Antigravity
(`agy`) session that is not working (not in older answers or closed sessions),
and only when windows11-manager supports it. The button is dimmed while sending
and turns into a green check after it; the same block of the same message is
not sent again until the picker restarts, while the same text in a newer message
can be sent. If it is not clear what reached the
session, the button turns red, the block is copied to the clipboard and a
message says what happened. Your drafts and comments are kept; while the reply
or comment field is open the click does nothing. There is no hotkey for it.

File paths in the same text are links too. A path counts when `pathMap` can
translate it to this machine: an absolute one under the mapped root (`~/…` is
that root, and `file:///…` / `file://localhost/…` URIs are mapped the same way),
a relative one with `../` resolved from the session's folder (including folders
and extensionless files, as long as there is a real segment after `../`), or a
relative one with a folder and an extension. Absolute paths and `file:///…`
URIs work in `[text](path)` links, inline code, and plain text; `../` paths
work in `[text](path)` links and inline code (not as plain text). An explicit
`[text](path)` link also accepts relative paths without an extension, strips
`#fragment`, and decodes `%`-encoding. A `:12` line suffix is ignored. Click
opens a picture or markdown in the [View window](#view-window), another file in
PowerToys Peek and a folder in Explorer (`file:///…` links never go to the
browser / `open_url`). `Shift`+click opens a file that lies in an Obsidian vault
in Obsidian, in a new tab: the vault is matched by the last two folders of its
path, so a local synced copy of the remote vault works, and the picker waits up
to 3 s for the file to arrive. A missing file says `not found: …`, a file
outside every vault says so too. Without PowerToys the file's folder opens
instead — the file is never handed to its default program, because the path
comes from the agent's text. Masks (`*.png`), bare `..`/`../`, plain `a/b` in
inline code without an extension, a bare file name, paths escaping above
`pathMap` or root, non-localhost `file://` hosts, code blocks, and the text of
questions and options are not links.

In a session whose folder is inside an Obsidian vault of this machine,
`[[Note]]` in the agent's text (`Details` too) is a link as well, shown without
the brackets: `[[Note|label]]` shows the label, `[[Note#Heading]]` goes to the
heading and shows its `#` in gray. Inline code that is exactly such a link counts; code blocks and the
text of questions and options do not. The vaults come from `obsidian.json`, and
a folder is matched by the last two folders of the vault's path. A click, with
or without `Shift`, opens the note in Obsidian in a new tab and brings its
window forward. Obsidian finds the file by name; the picker does not check that
the note exists. In other projects `[[ … ]]` stays text.

The name of an open session is a link too, in that text, in the text of a
question and in its options: `@name` anywhere, or inline code that is exactly
`name` or `@name`. Questions and options are not rendered as markdown, so their
backticks stay visible. Clicking a name there neither picks an answer nor moves
to that question, and in a dialog it sends nothing; a click on the rest of the
option picks it as before.
It has to match the session's name in full,
and exactly one session with that name must have a window that can be focused
from this machine; otherwise it stays plain text, and so does a session whose
window was closed, from the next refresh on. A click brings the named session's
window forward and leaves the Answers window open, with whatever you picked or
typed: with pin off it is pinned until closed, so it stays behind that window
instead of hiding or covering it (pin is shared, so an open list or task window
stays too). The Answers hotkey brings it back — as on any press, on the session
whose window is in front, so right after the click that is the named one; picks
made for the previous session are kept. `Esc` closes it and drops that pin. The click only raises a window: if it is gone by then, a windows11-manager
reached over http opens nothing, and Answers shows the reason, with pin as it
was. A manager of an earlier
version ignores "only raise" and opens a terminal for that session.

`t` judges or saves the [task status](#task-status) of the session on screen.

`s` puts the session on screen aside: it opens the same list of periods as
[Snooze](#snooze), with the same keys (for live sessions and unread self-closed
sessions). Picking one snoozes the session (marking a live session seen and
returning it to unread on wake or `Unsnooze`; leaving an unread closed session
unseen) and moves to the next waiting one (on the last one the window closes); `Esc`, `←`, `Backspace`, `← Back` or a click outside returns to the same
answer. `Tab` / `Shift+Tab`
go to the next / previous waiting session, `Esc` closes the window. What
happens after sending is a setting (`answersAfterSend`; `Ctrl+Enter` stays
for that one send). Waiting sessions go
oldest first; those whose questions you have already looked at are included
unless `answersIncludeSeen` is off. The frame and the typing are done by windows11-manager on this machine; without its http address
the panel says so.

### Task summary card

When the task of a session is done, the last answer of the session has a card
right under its text, above the key hints:

- **Done** and the steps of the task: how many are finished, how long they took,
  the first forecast and how far the fact is from it
  (`4 steps · 34m of 60m forecast, 1.7× faster`; under 1.1× it reads
  `on forecast`);
- **Time** — the whole span, then work, waiting for you and idle; after a `·`,
  how much the deploy queue added when it is a minute or more
  (`9m lost in deploy queue`) — it overlaps with the other parts, so they are not
  added up;
- **Cost** — the total, then the session itself and its child sessions; `≥` when
  only a lower bound is known;
- **PRs** — links, opened in the browser like the links in the answer;
- **Decisions** — taken by the autopilot (or the head session) and by you;
- **Review** — the review rounds;
- **Models** — the session's model and, after the arrow, those of its children.

Hovering that line (tapping it on the phone) opens a table of the pieces the
steps were finished in: **Step**, **Plan**, **Fact** and the difference; a step
added along the way is marked `added`. There is no table when `claude-wt` sends
no pieces — the forecast was changed, or ccfzf is older.

A row or a part with no data is left out. The card is shown on a finished
session's answer, open or closed, and not on past answers (`Ctrl+↑`) or on
questions. It is read once per message from `claude-wt task summary` on the
session host; `^R` asks again when nothing came. A refusal, a timeout or an older
ccfzf leave the answer without a card and without an error. **Task summary** on
the Answers settings tab (`answersTaskSummary`) turns it off.

### Nobody is waiting

The window closes by itself when there is nothing left to go to: you sent the
last waiting answer (with **After an answer is sent** on *next*), or marked seen
(`q`, `Shift+Q`), closed (`w`) or snoozed (`s`) the last waiting session. With
**Keep the window open when nobody is waiting** (`answersPersistent`) it stays on
a `nobody is waiting` panel instead. A new question appears there by itself
within 5 seconds, without taking the focus. Sessions you have already gone through
with `q`, `w` or `s` do not come back by themselves, even though they are still
listed as seen; one that leaves the queue and asks again does. `Esc`, the hotkey
and the pin work as usual, and *Close the window* after sending still closes.

With the same setting the Answer window stands without the system shadow (with
square corners on Windows) and without the `/a` line at the top: there is
nothing to type in it, and keys work as before.

### Closed sessions

A Claude Code, Codex or Antigravity (`agy`) session that closed itself (`claude-wt session close --self`) with
a final summary stays in Answer until it is read, for up to 7 days. It comes
after all live sessions, its header says `closed`, and the keys under `?`
are `q seen · e reopen · s snooze · ^R refresh · Tab next · Esc close · Shift+Q false call`
plus the paging keys (on an already-seen or ordinary History closed session, `s`
is omitted and answers `the session is closed`). `w` works like `q` here, marking the session seen and moving to the next one.
`t` answers `the session is closed`; so do `r` and `Enter` when the session cannot be replied to. `s`
snoozes an unread self-closed session without marking it read and moves it from
`Closed` and Answer to `Snoozed` until the time is up or you pick `Unsnooze`. `q` marks it read (and drops its snooze if it was snoozed);
so does its window having come to the front after the summary — just showing it
in Answer does not. `e` reopens it the way `Enter` opens its row in the list, leaving Answer
open (a
session that is no longer in the list says so). Reopened, it is an ordinary
session again (and any closed snooze is dropped). The `N sessions waiting` line of the list counts these sessions
with the live ones (excluding snoozed ones). Sessions closed by a head session, by hand or with `/exit`
do not appear in the queue. Needs ccfzf and windows11-manager recent enough to
report closed sessions; with older ones everything works as before.

**Replying to a closed session.** A closed Claude Code, Codex or Antigravity (`agy`) session — one that
closed itself, or any closed one Answer shows because it has no window — can be
replied to on its latest message: the header says `closed`, and choices, `r`, `Enter`, `Send` and comments work
as usual. Sending starts the session again minimized, without a taskbar button
and without taking focus, and passes the answer as its first message; meanwhile
the status line says `reopening the session…` (up to 30 seconds): the reply field is
read only, `e` waits (it would start a second copy), and other sessions can
still be answered. A failure that arrives after you have moved on names the
session. The answer counts as sent only when the session confirms it (dropping
any closed snooze): otherwise
the text and the chosen options stay, with the reason in the status line. `w` marks the session seen and moves on.
`t` answers `the session is closed` (and `s` does on sessions that are not unread
self-closed); the Allow button and **Close task** do not
reopen a session, and no task status is detected or set on such a frame. Older
pages are read only; replies starting with `/` are still rejected by the manager
for Codex and `agy` (including `resumable` frames), and a reply over 8 KB is
refused. Needs a windows11-manager recent enough to reopen sessions.

In the list the same sessions stand in a `Closed - N` group at the end of your
live sessions, right before `Snoozed` (with grouping by project type or status,
a section of its own), and not in History. It is there only while something is unread, is
expanded by default and folds like `Snoozed`; `only live`, `only windowed` and
`hide dimmed` keep it, and a search looks in it too. `Enter` and the row menu
work as on a History row, plus `Snooze…` (`^S` / `^K`) to move it into `Snoozed`
(and `Unsnooze` / `Snooze…` there). After `q` the row leaves the group for
History within five seconds. The `/l`, `/r` and `/h` prefixes have no `Closed`
group: there the session is in History.

## Task window

Windows only. Every per-project hotkey gets a `Win` twin (`Ctrl+F11` →
`Win+Ctrl+F11`) that shows a small input window for that project. A combination already used by one of the
picker's own hotkeys (show, projects, history, answers, tile, group layout) is
not taken over: the picker's key wins, silently. `Alt+P` in the task window
reaches such a project.

- **`Enter`** starts a session with the typed task, **`Shift+Enter`** breaks the
  line, **`Esc`** closes an open list first and then hides the window.
- The session is **named after the task**, 2–3 English words such as
  `picker-snooze`, with `-head` when the task has a `/head-session` line (a
  toggle or typed by hand); a taken name gets `-2`. The name is asked from the
  session host before the start (`ccfzf --session-name`, which sends the task
  text to the Anthropic API; key and model are set there, see the `ccfzf`
  README) — the text is dimmed while the task is being sent. No key, an older
  `ccfzf`, an error or no answer in 4 seconds, and the session is named after
  the project directory, as `^N` does.
- Typing **`/`** at the start of a line or after a space lists the skills and commands
  of the project and of `~/.claude` under the buttons, the most used in the
  project first and a name typed in full on top; built-in commands of Claude
  Code and plugin skills are not listed. `↑`/`↓` choose, **`Tab`** or **`Enter`** (or a click) insert
  `/name `, **`Esc`** closes the list until the next `/`. Once the name is typed
  in full and the arrows were not used, `Enter` starts the task. A forgotten
  keyboard layout is understood. The list comes from the session host
  (`ccfzf --skills`); with an older `ccfzf` or no connection there is none, and
  the window works as before.
- Typing **`@`** at the start of a line or after a space lists the live sessions:
  icon, `@name` and the vault task of the session. Head sessions come first, then
  ordinary ones, then child sessions, each group in the list's sort order. Once
  you type, the match decides first: a name typed in full, then names starting
  with it, then names containing it, then sessions whose task text alone matches;
  the head / ordinary / child order applies within each of these. The search
  understands a forgotten keyboard layout. The list ignores the filters of the
  main list; closed sessions are not offered. With `sshHost` set, only sessions
  of that host are offered: the task starts there and could not reach this
  machine's own sessions (`localSource`) by name. Keys and mouse are the same as for
  `/`; `@name ` is inserted (`@"my session" ` for a name with a space). Sessions
  with the same name are told apart in the list (`name · host`), but the bare
  name is inserted. When nothing matches (`@src/file.js`, `a@b`), there is no
  list and `Enter` starts the task.
- After a command that has a list of its own — such as a Telegram skill —
  **`@`** suggests that list instead: `@username` and the person's name. Which
  command reads which file is set on the session host
  (`~/.config/claude-wt-suggest.json`, sent by `ccfzf --skills`; see the `ccfzf`
  README). The last `/command` before the cursor counts, and only one that the
  `/` list of the project has or that such a list is set for:
  `/telegram-download-chat today @` works, a path like `/tmp` is not a command,
  and after a following `/create-task` `@` offers sessions again. The search matches the username and the name, ignoring case and
  a forgotten keyboard layout: the username typed in full, then usernames starting
  with the text, then containing it, then matching names, each group in the order
  of the file. Keys and mouse are the same; `@username ` is inserted. When nothing
  in the list matches, the sessions are suggested as usual. Without that file of
  settings, with an older `ccfzf` or no connection, `@` suggests sessions.
- After `/do-task`, `/close-task` and `/prepare-task` (the commands are set in the
  same file) **`@`** suggests the open tasks of the Obsidian vault the project
  folder is in: the top-level `- [ ]` lines of its `tasks.md`, each with its
  section on the right; a long line is cut off with `…`. This works in a subfolder
  of the vault too, where the `/` list does not show the vault's skills. The one
  word after `@` is looked for anywhere in the task text — not in the section
  name. Choosing a task types its text in place of `@word`, without `@` and
  quotes, and `Enter` does that even when the word is a whole task. Sub-tasks and
  checked tasks are not offered. Outside a vault, or when no task matches, `@`
  suggests sessions.
- The **agent button** — an icon at the right end of the button row — lists
  **Claude**, **Codex** and **Antigravity**. **`Alt+A`** cycles through
  **Claude → Codex → Antigravity** directly without opening the list (keeping
  focus in the text field); clicking the button still opens the list upwards
  over the window and does not change its height; in the lowest window it covers
  the button row. The choice lasts until the window closes or the task starts;
  every opening is Claude again, and the draft does not remember it. The one
  exception is a task that did not start — refused, or not showing up within a
  minute: its agent comes back together with the text. `Esc` closes the list
  first. For Codex and Antigravity:
  - there is no `answer` toggle, so Answer does not open
    by itself;
  - presets still set the toggles and the prompt template, but their model and
    effort are not shown and not sent — the agent takes them from its own config,
    and `Ctrl+Enter` / `Ctrl+Shift+Enter` answer `Model choice is for Claude only`;
  - Codex gets the commands of the toggles and of the preset template as
    `$create-task`, Antigravity as `/create-task`; `brainstorming` is
    `$superpowers:brainstorming` for Codex, the plugin name it knows the skill by.
    What you typed yourself is not changed. With Codex the `/` list shows and inserts `$name` too (it still opens
    on `/`), and `@` after such a command offers its list;
  - in the session name, characters other than letters, digits, `-`, `_` and `.`
    become `-` (a folder `My Project` gives `My-Project`).

  It needs a `ccfzf` and a windows11-manager recent enough: an older manager
  refuses and the text is kept. Codex may ask to trust a folder it has not seen
  before it reads the task.
- **`Ctrl+Enter`** starts the same task on the model named in
  [`projectHotkeyShiftModel`](settings.md), and the `?` tooltip names it
  (`Start it on opus`). A failed start of this kind is retried with `Ctrl+Enter`
  again. Without the key there is no such line and `Ctrl+Enter` does nothing.
  When that model is already the default on the session host, both the tooltip and
  the launch use [`projectHotkeyBackupModel`](settings.md).
- **`Ctrl+Shift+Enter`** starts the same task on the model named in
  [`ask.strongModel`](settings.md#task-window) — meant for a stronger model. The
  `?` tooltip names it (`Start it on fable`), a failed start is retried with
  `Ctrl+Shift+Enter` again, and no backup model replaces it. Without the key there
  is no such line and `Ctrl+Shift+Enter` does nothing.
- Pressing the same project's combination again hides the window; another
  project's combination switches to it.
- **`Alt+P`** or a click on the project name lists the projects, with a filter
  that matches like the search line: words in any order, forgotten layout too.
  A project that has no text of its own takes over what is typed.
- The buttons under the field are **modifiers**: each adds its command after the
  text (`/create-task`, `/brainstorming`, `/head-session …`), one toggle per
  `Alt+digit`. Only `autopilot` starts `/head-session`: when it is off (and your
  text has no line of its own starting with `/head-session`), `autoclose` adds
  `/session-close autoclose` instead. `answer` adds nothing to the text: it
  starts the session in the background and
  [opens Answer on its first reply](#answer-opens-by-itself). With **Keep the
  window open when nobody is waiting**
  ([`answersPersistent`](settings.md#settings-window)) on, there is no
  `answer` button and no `Alt+6`: the chosen preset alone decides it, so `quick`
  and `router` still do it. The buttons return to their defaults after a start.
  The list is set by
  [`ask.modifiers`](settings.md#task-window) in `config.yaml`.
- A session started from this window **does not take the front**
  ([`ask.background`](settings.md#task-window), on by default for all three agents). A Claude prompt that
  calls `/head-session` also gets the word `background`, so the head hides its
  child sessions too.
- **Presets** are the column on the right: a set of toggles, a prompt template, a
  model and an effort in one click. The built-in ones:

  | Preset | Key | Toggles | Prompt | Model | Effort | Projects |
  |---|---|---|---|---|---|---|
  | `quick` | `Ctrl+O` | `autoclose`, `answer` | | | | all |
  | `router` | `Ctrl+R` | `answer` | `/router-sessions <text>` | `opus` | `low` | all |
  | `new-task` | `Ctrl+N` | `create-task`, `autoclose` | | `sonnet` | `medium` | `home`, `ExpertizeMe` |
  | `full` | `Ctrl+F` | `create-task`, `brainstorming`, `autopilot`, `autoclose` | | | | all |
  | `default` | `Ctrl+D` | the defaults | | | | all |

  An empty model or effort means the default of the session host (an older
  windows11-manager ignores the effort). A click or the key picks a preset; a
  **double click** picks it and starts the task (an empty field starts nothing).
  A toggle the preset names but the project does not have stays out. A toggle you press after the preset changes only that toggle: the
  preset's prompt, model and effort stay. `Ctrl+Enter` and `Ctrl+Shift+Enter`
  win over the preset's model, its effort stays. The draft remembers the preset;
  after a start the window goes back to `default`. In a window up to 640 px wide
  the presets are a wrapping row under the field. The list is edited on the
  [Task window tab](settings.md#task-window).
- The keys are not written on the window: hover the **`?`** in the top right
  corner of the text field to see them all.
- **The text is never lost by hiding**: each project keeps its own draft. It is
  cleared only when the manager confirms the start; a refusal or a timeout
  leaves it in place and names the reason. If the session does not show up in
  the list within a minute, the next opening brings the text back with a note.
- The height follows the text, up to 70% of the screen, and is not less than the
  preset column; `Alt+←/→` changes the width, `Ctrl+=` / `Ctrl+-` / `Ctrl+0`
  the text size. A task is at most 8 KB.

It needs windows11-manager with an http address for this machine: without one
the window says so and keeps the text.

### Answer opens by itself

With the `answer` toggle on, the first time the new session asks a question, asks
for a permission or finishes its turn, the [Answer window](#windows) opens on it
— on top of the other windows, **without taking the focus** and without the
backdrop, so typing in another window goes on. A click or `Alt+Win+F10` gives it
the keyboard and keeps the same session, `Esc` closes it. It happens once per
start. While an Answer window is open the new one waits for it to close; a
session you have already looked at does not open. The picker checks every 5
seconds, only while you are at the machine, and forgets the waiting sessions when
it is restarted — the taskbar button is still there. Windows only: neither macOS
nor the phone has the toggle. With the window pinned it still opens above the
other windows, but does not stay on top: a click in another window covers it.

## Status line

Sorting, the `^K` menu hint, filter checkboxes (`project`, `only windowed`,
`show all`, `dim stale`), the magnifier that shows and hides the
[search line](#search), the key reference, the wide-mode switch, pin, the
hierarchy and [child sessions](#the-session-row) buttons and the settings gear.
The Answer window keeps the key reference, the bell, pin and the gear: the rest
is about the list, and Claude usage is not shown there. The
[card view](#card-view) button stands right before the gear in the list. Its
place on the left is where Answer says `sending…`, why something was not sent and
its other notices, so you see them however far you have scrolled; a long one
wraps. The reason of a refused send stays until you do something or the session
answers again. On the phone the line appears only while there is something to
say.
