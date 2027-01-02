# ccfzf-picker

A picker for Claude Code sessions living on a remote machine. The list arrives
over ssh from the `ccfzf` aggregator, the window and global hotkeys are Tauri 2,
and a session opens in the terminal of your choice.

![fullscreen mode](assets/fullscreen.png)

*[Русская версия](README_ru.md)*

## Features

- **One search line for every panel** — out of the way until you need it: start
  typing, press `/` or click the magnifier at the bottom; `Esc` clears and hides
  it. Five mode prefixes (`/l`, `/r`, `/h`, `/p`, `/s`) narrow to one panel, and
  `/a` is answers mode. Words separated by spaces must all match, in any order; sessions are also searched
  by the last request and the agent's reply. A forgotten keyboard layout still
  finds it: `зшслук` matches `picker`. `е` and `ё` are one letter.
- **Search what was said** — `*parser price` looks through your messages and the
  agent's replies in every Claude session on the machine reached over ssh, not
  only the newest ones in the list. Each hit is a session with the matching
  fragment; Enter opens it. The first query builds an index and takes about a
  minute; it needs a ccfzf there that has `ccfzf --search`.
- **Sessions from every machine** — yours on the left, other machines' in the
  middle, grouped by host and ordered by freshness.
- **Projects panel** — favourites, session counts, per-project hotkeys, and a
  dim of everything that does not belong to the project you point at.
- **Stale sessions are dimmed**, and so are the ones whose window is minimized;
  **dim stale** turns that off. Age and an old compaction do not dim a session
  while another one down its head tree is working.
- **Status at a glance** — a colored circle per session (working, asking,
  finished-unread, background command running, idle, closed), the terminal it is open in,
  minutes left on the prompt cache (yellow under 30, red under 15), context used
  (lighter from 150k tokens, yellow from 200k, orange from 300k; percentages and
  thresholds in settings), and the age
  of the last activity.
- **The vault task as the row title** — with the `task title` column on, a
  session that has a task is listed by it, larger than the session name, which
  moves to the line below (in the wide view, compact child rows put it at the
  end of the columns line). Off by default.
- **Subagents under their session** — a session that launched subagents shows
  a `↳` row for each below it: description, status (when not `completed`),
  model family and cost `≈$4.48` (an estimate from token prices, already
  counted in the session's own cost, so it is in no total). Finished ones are
  faded like a dimmed session, and so are all of them under a dimmed session. A click opens the
  session's window. They are the current turn's only: they disappear after the
  next prompt from you or a head session. Needs a `ccfzf` that reports
  `subagents`; the last 8 are shown, older ones as `+N more`.
- **Child sessions, three ways** — a button in the status line cycles the rows
  of a head's child sessions: `full` (like any other row), `compact` (no reply,
  project at the end of the name line, or next to the session name under a task
  title) and `minimal` — one row under the head
  with a status circle (and the deploy mark, amber for test stands
  only) per descendant; a click on the row
  unfolds it, a click on a circle opens that session.
- **Claude usage in the statusline** — `5h: 43% -117m 54m left | week: 87% +1.4d`:
  how far you run ahead of an even pace in the five-hour window and the week,
  red when the five-hour lead passes 15 minutes, grey when the data is stale.
  Set `claudeUsageUrl` to a JSON with the limits.
- **Keep the list on a second monitor** — with **Keep the list open after opening
  a session** (General settings, off by default) the list stays when you open a
  session, a terminal, Answer or the settings from it; `Esc` and the hotkey still
  close it. Going to a list or Answer window that is already open never moves or
  resizes it.
- **Windows come back after a restart** — with **Reopen after restart** (General
  for the list, Answers for Answer, off by default; needs the “keep open” checkbox
  above it) a window that was open when the picker was restarted or the computer
  rebooted opens again, with the same pin and without taking the focus.
- **Fixed window zones** (Windows) — with **Open in a fixed zone** (General
  settings for the list, Answers settings for Answer) the window opens in a
  FancyZones zone of your choice, from the hotkey, the tray or a click. Needs
  windows11-manager on the machine.
- **Enter opens the session** — in a terminal, or back inside Claude Desktop for
  the sessions that came from it.
- **Codex sessions** — codex agents that joined the claude-wt bus on the ssh
  host show up with the OpenAI icon after the name (or the word `codex` — see
  `vendorMark` in [settings](docs/settings.md)). Enter raises a running one's
  window and resumes a closed one with the permissions it was started with
  (`ccfzf --session`); `Enter` leaves a running codex without a window here
  alone, and `^K` → **Reopen session** brings back one that has no window at all:
  after a confirmation the process is stopped, its current turn cut off, and the
  session resumed in a new window.
  `^K` → **Open in Codex** starts a new codex in the folder of a project or a
  Claude session, **Continue in Codex** resumes a closed codex. Rows from the
  ssh host only; needs `ccfzf` and `claude-wt` there.
- **Open in Antigravity** — `^K` → **Open in Antigravity** starts a new `agy`
  in the folder of a project, a Claude session or a Codex session. Rows from
  the ssh host only; needs `ccfzf` and `agy` there. The `agy` sessions are
  listed with the Antigravity icon after the name (or the word `agy`): Enter raises a running one's window
  and resumes a closed one (**Continue in Antigravity** in `^K`); `Enter` leaves
  a running `agy` without a window here alone, and **Reopen session** works for it
  as it does for codex.
- **Reopen disconnected sessions** — a session that lost its ssh link (the
  laptop slept, the network dropped) gets a red broken-chain icon after its name
  and a hollow circle. `^K` → **Reopen session**, or **Reopen disconnected
  sessions** in the tray menu, brings it back. If the window is left but the
  agent is gone, nothing is asked: windows11-manager closes the dead WezTerm
  window and resumes the session in its place (without it, a new terminal opens
  and the old window stays). If the agent is still running, it is stopped after a
  confirmation and resumed in a new terminal; the dead window is left as it is.
  `Enter` still raises the old window. The signs come from `ccfzf`. To only get
  rid of a row whose agent is gone, `^K` → **Close window**: windows11-manager
  closes the dead window and opens nothing.
- **Auto-compact before the cache expires** (off by default, settings →
  Auto-compact) — an idle session with 16% of context or more gets `/compact`
  at the 58th minute after its last reply, while the prompt cache is still warm.
  Only sessions in a WezTerm window on this machine; `^K` → **Auto-compact**
  turns it off for one session. Needs `claude-wt` from ccfzf on the ssh host.
  With **Keep child sessions warm** (`autoCompact.extend`, off by default), a
  child session with a live, not dimmed parent up its head tree gets `.`
  instead: after 52 idle minutes (`extendAfter`, at most 55) and again every
  cache period, and it does not blink before its cache expires. Dimmed means a
  minimized window or the **dim stale** thresholds, ticked or not; a parent left
  bright only by the work below it counts as dimmed here. The `.` has
  its own context threshold, `extendThreshold` (10%): a child between it and
  16% gets `.` but never `/compact`. If the `.` cannot be sent, `/compact` goes
  out as usual for a session that has enough context for it.
  **Keep parent sessions warm** (`autoCompact.extendParents`, off by default,
  independent of the child switch) does the same for a head session while a
  session anywhere down its head tree is running a turn or a background command.
  A child silent for the **dim stale** hours (2) no longer counts, so a
  forgotten background server does not hold the head forever; a minimized child
  window does not matter, a snoozed branch is not kept warm.
  **Global Auto extend** (`autoCompact.extendAll`, off by default) sends `.` after
  52 idle minutes regardless of `extendAfter` to live remote Claude Code
  sessions except snoozed or dimmed ones. Toggle it in the tray or in **Settings → Auto-compact**. From the first
  successful global extension without further input from you, Telegram warns
  you after 3 hours and global extensions stop after 12 hours for that session.
  For any single live Claude session, `^K` → **Auto extend…** (right after
  **Auto-compact**) keeps its prompt cache warm for a chosen duration (`1h`–`8h`
  or `Custom…`), regardless of parent-child trees, **Keep child/parent sessions
  warm**, `extendThreshold`, or **Auto-compact: off** (`Stop auto extend` cancels
  it early; remaining time shows next to the name and in **Session info**). All
  auto-extended sessions (manual and parent-child) are also reported to
  windows11-manager so its dashboard and StreamDock do not mark their cache red.
- **Compact before running a plan** — when an agent asks to approve a plan
  (`(ok)` / `(ок)`) and puts a prompt to continue after `/compact` in the same
  message, answering with the first option in Answer sends `/compact`, then the
  answer and that prompt. From 250,000 tokens of context
  (`autoCompact.beforeRun`, `0` turns it off).
- **`^O` opens the folder in your editor** — Zed, VS Code or Cursor, whichever
  is installed, or the one you pick in settings. With Zed, **Use SSH Remote**
  opens remote sessions over SSH instead of a network drive, so Zed notices
  files the agents change and warns before overwriting them.
- **Raises windows instead of opening new ones** — together with a window
  tracker for your system, see [Stack](#stack).
- **Tile and cascade layouts** — a global hotkey asks the tracker to arrange the
  windows in the order you see in the list.
- **Layout snapshots** — `/s` in the search line restores a whole remembered arrangement of
  sessions, or one window out of it. When there is nothing to show, the
  Snapshots block stays and says why — `no data` while this machine's tracker
  is silent, `0` when it simply hasn't taken any yet.
- **Answer questions without raising the window** (Windows) — `Alt+Win+F10`,
  `^R` (the selected session) or `^K` → **Answer** shows a session's questions in full,
  with the agent's last message below them. **Answer** is offered on every session,
  whatever its status; when there is nothing to answer, the panel says why. On a
  working Claude Code session it shows the last message, and the text
  you type is queued in it. Pressed while a session's window is in front,
  `Alt+Win+F10` shows that session first — a waiting one that was seen is marked
  unread, a working one is not; if it has nothing to answer (already answered), the order is
  the usual one. Pick options with digits, letters or the mouse (`↑↓` moves
  between questions); `Shift` with a digit, letter or click marks that pick as a
  question the agent should have decided itself (`1a!`) and never sends by
  itself; Enter or **Send** types the answer into its WezTerm
  window. `Ctrl+Enter` (or `Ctrl`+click on **Send** or on the last option) sends
  and stays on the session, and its next answer appears by itself. Answered questions fade except the current one, so the ones left stand
  out (**Dim answered questions** on the Answers settings tab, on by default);
  after the last answer the focus moves to **Send** and every question fades. A
  digit or a click answers an AskUserQuestion dialog, Tab walks the
  waiting sessions (the queue, its counter and the `closed` mark refresh every
  five seconds while the window is open; a new answer of the session on screen is
  announced as `new answer · ^R`, not swapped under your eyes), `Ctrl+↑` /
  `Ctrl+↓` go back and forth through the session's earlier questions and marked
  summaries (answered ones are read only). For a Claude Code session the earlier
  answers come from its log too, so `Ctrl+↑` reaches the ones the picker never
  saved (up to 50, marked `log`, read only).
  If the panel has no answer to show (no window, for example) and the agent is
  not working, `Ctrl+↑` starts from the last answer.
  Only the answer scrolls. The eye and cross stay at the right edge of the
  header, after both counters. A log entry shows `log` before its number.
  Click the left or right number in either header counter to go back or forward
  through answers or waiting sessions. Click `new answer` to refresh. Right-click
  the name or press `Ctrl+K` for the session menu. The eye marks the session seen
  and the cross asks before closing it. Hide either in Settings → Columns → answer.
  Even without a list row, the eye and **Mark seen** in the menu work like
  `Q` and move to the next waiting session.
  When the session has moved on since it asked — it now declares that it waits for
  someone else (`claude-wt wait set --kind external`) — a note above the questions
  says since when, what for, and how its last reply begins; the questions stay and
  can still be answered.
  Any question can be answered in your own words: `Alt+Q` with nothing selected
  (or `✎` at the end of the question) writes an answer to the current one, with
  or without a picked option. Select any text and press `Alt+Q` to comment on it,
  or `r` to write a general reply. All of them are sent along with the answer, or
  on their own, and `✎` edits them. Hover over `✎` beside a highlighted passage to read
  its comment, or click to edit it there. A question that asks you to paste a command
  into another session (`(ок)` / `(ok)`, an `@name`, the command in a code block)
  has a shield button before `✎`: one click types the command there, presses
  Enter and, only if it was sent, picks `a`; hover it to read the command.
  Short of context? `?` (or the `?` button next
  to `✎`) asks for details on a question: a background fork of the session explains
  it under that question, and the session itself sees none of it. Select any
  words of a question, an option or the agent's text and press `?` to ask about
  just them, also on a finished answer without questions; the explanation lands
  under that paragraph (in the Windows window only: the phone page has no `?`
  key). Both work for Claude Code sessions on the ssh server and need `claude-wt`
  from a recent ccfzf there; a fork costs money, more when it misses the prompt
  cache. The reply and comment
  fields suggest `/` commands of the session's project (Claude Code only) and
  `@` sessions (or Telegram usernames and vault tasks), as the task window does. A reply starting with `/` is run by Claude Code as a
  command only if you allow it on the Answers tab; `!` is always refused.
  A draft of a message to a person (a `message` code block from the agent) is a
  card with its addressee: the chat connected to the session, or the person and
  the message to reply to that the agent named (`message to=@login reply=12345`),
  shown as Telegram knows them. Edit it by hand and by instruction (`Alt+Q`), both
  fields open at once if you like, tick **Send with
  the answer** (`m` when there is one card), and it goes to Telegram before the
  answer ([details](docs/interface.md#messages-to-people)).
  With a deck board (windows11-manager and the streamdock-http-button plugin)
  the options and actions of Answer are on its keys while it is the active
  window; holding an option opens your own answer to that question.
  A code block in the agent's text shows a copy button in its top right corner
  on mouse over. In the last answer of a live Claude Code, Codex or Antigravity
  (`agy`) session, a block introduced
  by a line with the words `compact` and `prompt` also has a button that sends
  `/compact` and then the block to the session.
  `http://` and `https://` links in the agent's text (not in questions or
  options) open in your browser on click. A path to a file
  there (`~/tmp/shot.png`, `docs/notes.md`, `../../path` in code or
  `[text](path)`, and `file:///…` links) that `pathMap` can reach from this
  machine opens on click — a picture or markdown in the View window (below),
  another file in PowerToys Peek, a folder in Explorer — and in Obsidian on
  `Shift`+click. In a session of an Obsidian vault, `[[Note]]` in that text is
  a link that opens the note in Obsidian. The name of an open session in the same
  text, in a question or in an option — `@name`, or `name` in inline code — is a link too:
  a click brings its window forward and leaves the answers open behind it (pinned
  until closed), and a click on the rest of an option picks it.
  Whatever you picked or typed stays until it is sent,
  even if you switch away or restart the picker. A working Claude Code session
  takes a reply too (`r`; it joins the session's queue), and the text of an answer
  that did not go through follows you to the panel shown next. The answers open in a window
  of their own, next to the list and the task window: `Esc` closes it, and the
  list hotkey leaves it open. `Ctrl+=` / `Ctrl+-` change the text size of this
  panel. Needs windows11-manager on the same machine.
- **View pictures and markdown** (Windows) — `png jpg jpeg gif webp svg bmp`
  and `md markdown` open in a window of the picker instead of PowerToys Peek:
  the window is kept ready after the first use (and prepared when the mouse is
  over a link), so it appears at once, and is destroyed after 10 minutes hidden
  (`view.keepMinutes`).
  `Ctrl`+wheel or `Ctrl =` / `-` / `0` zoom (the markdown text size is
  remembered, the picture scale is not), `Alt`+arrows resize it, `Esc` closes it
  and leaves Answer as it was. From a terminal or a script,
  `ccfzf-picker.exe --view <absolute path>` hands a picture or markdown to the
  running picker; it exits with 1 when nothing opened it, so a script can fall
  back to Peek. Settings → **View** switches pictures or markdown back to Peek.
- **Messages between sessions** (Windows) — the envelope next to the settings
  gear, or `Ctrl+Shift+M` in the list, opens a window with what your Claude Code
  sessions wrote to each other: pairs of sessions with their tasks on the left, the
  letters of the chosen pair with times on the right, search over their text and
  an **Unrelated only** switch that hides head–child pairs. A click on the name
  of a live session brings its window forward. It only reads; needs a `ccfzf`
  with `--messages`.
- **Envelopes in the list** (Windows) — a session that wrote to an unrelated
  session in the last hour, or got a letter from it, carries an envelope per
  peer after its name: `↑` it wrote last, `↓` it received. Both sides of a pair
  share the colour, hovering one envelope lights up the other and shows the last
  three letters. The latest letter stands as a line under the row, in cards and
  in Answer under the task status. A click opens the Messages window on that
  pair. Two columns, `letters` and `last letter`, and the hour are in Settings →
  **Columns**.
- **Steps of the task** — a session that declared its steps with `claude-wt
  steps` shows them as a thin bar under its row or card: done, in progress and
  ahead, each as wide as its share of the task; in Answer the same segments carry
  their names. A segment takes the colour of the step's type — code, check,
  deploy and so on — so you see what a session is busy with; the types, their
  colours and words are edited in Settings → **Step types**. The step in progress
  starts muted and fills with its colour as the time planned for it goes by (its
  share of the forecast): an overdue step stops at 90%, only marking it done
  completes it. A line under the name says where it is and how long it took —
  `Шаг 3 из 5: Пикер, 50%, время: 12:34 из 20:00`: the current step, the share
  done, the time since the start and the forecast. The time ticks every second
  and turns amber past the forecast. Under a head with its child circles a bottom
  bar runs along the bottom of the whole block. **Step progress bar** in Settings
  → **Columns** moves the bar to the top, the left or right edge, or under the
  step line. In Answer the same line stands under
  the named segments. The `steps` and `step text` columns in Settings →
  **Columns** turn the bar and the line off, each for the list and for Answer
  (`answer`). Needs a `ccfzf` that reports steps and their time; with an older
  one, or without a forecast, the step in progress stays muted.
- **From a phone** — a small web service on the machine with the sessions serves
  three installable apps: **Answer** to reply to a waiting session, **Ask** to
  type a task and start a session on the PC and **Picker**, the session list:
  grouped by status, with the task as the row title and child sessions under
  their head (**View** changes the grouping and the title).
  Setup: [docs/web.md](docs/web.md).
- **Task status** — in Answer, the vault task the session is signed with stands
  in larger type under the header, and the line below says whose move it is (the `Статус:` line of `tasks.md`; hidden
  without an open task until you press `t`).
  `t` asks [TypeSafe](https://typesafe.ai) Jev to judge it from the last message
  and writes it; below the confidence threshold it offers the three likely
  statuses instead, and `undo` puts the previous line back. It can also detect on
  opening a message or at the end of every agent turn (both off by default), and
  the session list shows the result — a label after the name, a word after the
  project name or a colour bar, coloured by whose move it is. The list of who can
  be responsible and their colours are edited in the settings. On a finished task it offers **Close task**,
  which asks the session to close it. Needs `claude-wt` from a recent ccfzf on
  the ssh server; the message text goes to TypeSafe with secrets masked.
- **Task summary** — once the task of a session is done, a card stands under its
  last answer: the steps and how long they took against the first forecast and by
  how much (`1.7× faster`) — hover the line, or tap it on the phone, for plan and
  fact step by step — then the time
  (work, waiting for you, idle, and what was lost in the deploy queue), the cost with the child sessions, the PRs as
  links, who made the decisions, the review rounds and the models. A row with no
  data is left out. **Task summary** on the Answers settings tab turns it off
  (on by default). Also on the phone. Needs `claude-wt task summary` from a recent
  ccfzf.
- **Review finished sessions in one place** (Windows) — a session that finished
  a turn without questions shows up in answers mode with the full text of its last
  reply. `q` marks the session seen (everywhere in this mode) and moves to the next
  one — on the last one it closes the window (or, with **Keep the window open when
  nobody is waiting** on the Answers settings tab, stays on a `nobody is waiting` panel
  where the next question shows up by itself); Tab only browses and leaves it unseen.
  `w` ends a session that is not working (`claude-wt session end` on the aggregator
  machine) and moves on the same way; `e` brings the session's window forward and leaves the panel open;
  `s` snoozes the session for a chosen time and moves on (marks a live session seen and returns it to unread when the snooze ends or on **Unsnooze**; snoozes an unread self-closed session without marking it seen).
  `Shift+Q` is for a session that should not have called you:
  it does what `q` does and saves the message to a file on the aggregator machine
  (`claude-wt session false-call`, needs a recent ccfzf).
  The keys of the panel are listed under the `?` icon pinned at its top right (right below the header when shown).
  The panel header is the session's list row, with its cache timer, context,
  message count (shown from 10, yellow from 30, red from 50 by default —
  configurable in Settings → Columns) and age on the right. A dot for each running child session
  follows the name (a click raises its window), and a click on the name shows
  the session in the list.
  Enter or `r` opens a reply box (Enter sends, Shift+Enter breaks the line, Esc cancels,
  Tab moves on and keeps what you typed). A Claude Code, Codex or Antigravity (`agy`) session that closed itself
  (`claude-wt session close --self`) keeps its final summary here, marked
  `closed`, until you press `q` or `w` — or not at all if you looked at its
  window after the summary — for up to 7 days; `e` reopens it, `s` snoozes it
  without marking it seen, and `w` works like `q` (mark seen and move on). You can still reply to a closed Claude Code, Codex or `agy` session:
  sending starts it again minimized,
  without touching focus, with your answer as its first message (only on its
  latest message; replies starting with `/` are still rejected for Codex and `agy`; a recent windows11-manager). The same goes for a closed session
  shown because it has no window. `N sessions waiting` counts it, after the
  live ones. Until then the list keeps it in a `Closed` group right before
  `Snoozed`, even with only live sessions shown. Needs ccfzf and
  windows11-manager recent enough to report closed sessions.
- **Unread sessions on the tray icon** (Windows) — an orange disc in the lower
  right corner of the icon counts the sessions that wait in answers mode and that
  you have not seen yet (`9+` from ten on), refreshed every five seconds and at
  once after you send an answer or snooze/unsnooze; the tooltip names the number. While there are any, a left click opens Answer on the
  longest-waiting one, and a click again closes it; with none it shows the list.
  Needs windows11-manager on the same machine.
- **Tray icon colour** — black on a light Windows taskbar and white on a dark
  one, or fixed to `White` or `Black` in the settings, apart from the theme.
- **Start a task without opening a terminal** (Windows) — every project hotkey
  has a `Win` twin (`Win+Ctrl+F11` for a project on `Ctrl+F11`) that opens a
  small input window: type the task, `Enter` starts a session with it,
  `Shift+Enter` breaks the line, `Esc` hides the window and keeps the text.
  Typing `/` suggests the skills and commands of the project and of `~/.claude`
  (needs a `ccfzf` with `--skills` on the session host).
  Typing `@` suggests the live sessions on the session host, with their tasks, and inserts `@name`.
  After a Telegram skill, `@` suggests Telegram usernames instead, from a file that
  `ccfzf` on the session host is set up to read.
  After `/do-task`, `/close-task` or `/prepare-task` it suggests the open tasks of
  the Obsidian vault the project is in, and types the task text instead of `@word`
  (the same `ccfzf` setting).
  The session is named after the task (`picker-snooze`, `-head` for a
  `/head-session` one): `ccfzf --session-name` on the session host asks the
  Anthropic API, so the task text is sent there. Without it — no key, no answer
  in 4 seconds — the session is named after the project directory.
  `Ctrl+Enter` starts the same task on another model — the one in
  `projectHotkeyShiftModel`, e.g. `opus`; without it the key does nothing. When
  Claude Code on the session host already defaults to that model,
  `projectHotkeyBackupModel` is used instead. `Ctrl+Shift+Enter` starts it on the
  model in `ask.strongModel`, e.g. `fable`, with no backup; without the key it
  does nothing.
  The icon button at the right of the button row picks who gets the task: **Claude**, **Codex** or
  **Antigravity** (`Alt+A` cycles through them directly without opening the list); every opening starts with Claude. For Codex and Antigravity
  there is no `answer` toggle. Both use their own model and effort
  settings (`Ctrl+Enter` answers `Model choice is for Claude
  only`), and Codex gets the commands as `$create-task` (`brainstorming` as
  `$superpowers:brainstorming`), including the ones
  picked from the `/` list. Needs a `ccfzf` and a
  windows11-manager of the same release.
  Toggles under the field (`Alt+1`…) append commands such as `/create-task` or
  `/brainstorming`. Only `autopilot` starts `/head-session`: without it
  `autoclose` appends `/session-close autoclose`. `answer` (`Alt+6`) makes the
  first reply open the Answer window by itself, without taking the keyboard;
  with **Keep the window open when nobody is waiting** on, that button and its
  key are gone, and the preset decides.
  Presets on the right set the toggles, a prompt template, the model and the
  effort at once — `quick` (`Ctrl+O`), `router` (`Ctrl+R`), `new-task`
  (`Ctrl+N`), `full` (`Ctrl+F`), `default` (`Ctrl+D`) — and a double click on
  one starts the task; edit them on the **Task window** settings tab. The new
  session starts in the background for all three agents (`ask.background`, on by default). `Alt+P`
  changes the project, and hovering
  the `?` in the top right corner of the field lists every key of the window. A combination the picker's
  own hotkey already uses stays with the picker — reach that project through
  `Alt+P`. The text is cleared only after
  the manager confirms the start. Needs windows11-manager with its http address.
- **Close sessions from the list** — `Ctrl+W` (configurable in **Settings →
  Hotkeys**, `none` disables) or `^K` / right-click → **Close session** ends
  the highlighted live SSH session (Claude Code, Codex or `agy`) right away
  without closing the picker; moving the mouse highlights the row under the
  pointer, while arrow keys take selection back. A group header loses the
  highlight as soon as the mouse leaves it. Running (`active`) sessions are
  skipped with a statusline notice. A session whose agent is already gone has no
  **Close session**.
- **Snooze a session** — `Ctrl+S` on the highlighted row, `^K` / right-click →
  **Snooze…**, or `s` in answers mode puts a live session of this machine or an
  unread self-closed session aside for 30m, 1h, 2h, 3h, 4h, 6h, 8h or a custom
  time (keys: the number of hours, `` ` `` / `ё` for 30m, `c` for custom; a bare
  number in the custom field is hours), or for the same time as last time (the
  first row, `s`), child sessions included. While snoozed, the session (and
  children of a snoozed head) leaves the Answer queue, the tray counter,
  `N sessions waiting` and the `Snoozed` sublist (collapsed by default) holds
  it, even with `only live` or `hide dimmed`, until the time is up, you pick
  **Unsnooze**, or something new happens to a live session: your prompt, mail, a
  new question (in it or a child session) or a loud turn end of its own (Claude
  Code; [details](docs/interface.md#snooze)). Live sessions are marked seen when
  snoozed; waiting or unread ones (and any live session snoozed from Answer)
  return to unread and Answer when the time is up or on **Unsnooze**, while
  already-seen quiet sessions do not. Unread self-closed sessions stay unread
  while snoozed and return to `Closed` and Answer on wake or **Unsnooze**
  (ordinary History and already-seen closed sessions cannot be snoozed). On
  waking a live session by time or by an event, with windows11-manager on this
  machine, the taskbar button of its window blinks yellow; its HTML dashboard
  leaves snoozed sessions out. An agent can snooze its own session too
  (`claude-wt session snooze`): the picker applies it like your snooze and
  returns the session to unread when the time is up.
- **To background** — `Ctrl+B` on the highlighted row or `^K` / right-click →
  **To background** (Windows) minimizes the session's window and takes its button
  off the taskbar until the session has something to ask; windows11-manager does
  it, and the item is there only for a session with a window on this machine.
  On a window that is already in the background the same item and key read
  **From background**: the button comes back and the window is raised, while the
  picker stays open.
- **Autopilot of a head session** — `^K` / right-click → **Autopilot on** or
  **Autopilot off** (Windows) types `autopilot on` / `autopilot off` into the
  session. A crossed-out person next to the name, in the list and in the Answer
  header, shows that it is on; ccfzf must report the state. In the list it can
  also show only on hover — after the name or after the time — or never
  (the `autopilot` row in **Settings → Columns**). **Show the autopilot mark on**
  below the table turns it around: `Sessions without autopilot (person)` puts a
  person next to every live session without autopilot instead — except
  executors and coords of a head — and leaves autopilot sessions unmarked.
- **Telegram mark** — a session with a Telegram chat connected to it
  (`claude-wt telegram connect`) has a paper plane next to its name; hover it
  to see the chat and the topic. ccfzf must report it.
- **Show or Answer, your pick** — the `^K` / right-click menu of a session
  starts with **Show** (the same as `Enter`) and **Answer**. **Click on a
  session** and **Ctrl+click on a session** in Settings choose which of the two
  a click does (both show the session by default; Answer is Windows only).
- **Card view** — `Ctrl+J` or the button next to the settings gear shows live
  sessions as cards: task, status, the question or what the session waits for,
  project and cost, oldest first. **Group active sessions** in Settings can
  group them by status — Needs you, Waiting for someone, Working and so on.
  Moving the pointer to empty space in the list deselects the card.
- **Wide mode** — `^F` turns the list into a dashboard: a session card next to
  blocks of groups, projects and snapshots, each with its own scroll. Two or
  more collapsed panels at the bottom of a column share one `⋯` line.
  `Alt+←/→` changes its width and `Alt+↑/↓` its height; the size is remembered.
  Answers mode keeps its own size, changed by the same keys.
- **Sign-in for agents** (Windows) — an agent asks with
  `claude-wt login <service> --reason "<why>"`, and the picker shows a window
  with the service, the address of the Chrome tab, the session and its reason.
  **Sign in** asks Windows Hello; the picker then takes the entry from Bitwarden
  and fills the form in Chrome itself; an entry without a password types the
  login only, and you confirm on the phone. The agent only learns how it ended,
  never the password. The master password of the vault is typed once: after a
  restart of the picker the same Windows Hello opens the vault. Needs
  windows11-manager, the official `bw`, Chrome with remote debugging on port 9222
  and `logins.yaml`:
  [Sign-in for agents](docs/configuration.md#sign-in-for-agents).
- **Configurable without editing files** — a settings window for hotkeys,
  columns, panel layout and window size.
- **Works with the window closed** — background polling keeps the list ready and
  the aggregator's dump fresh for Home Assistant and openHASP.

## Stack

The picker is one part of a small stack, and **the only part you have to
install**. On its own it lists the Claude Code sessions of the machine it runs
on: the aggregator is bundled into the binary. Everything else is optional, and
each piece adds features to the same window.

```mermaid
flowchart TB
  claude["Claude Code<br/>transcripts, session registry"]
  hooks["agent hooks<br/>(ship with ccfzf)"]
  ccfzf["ccfzf aggregator<br/>bundled, or installed<br/>on another machine"]
  picker["ccfzf-picker<br/>(required)"]
  w11["windows11-manager<br/>(Windows)"]
  mwm["macos-windows-manager<br/>(macOS)"]
  ha["Home Assistant<br/>+ openHASP panel"]

  claude --> ccfzf
  ccfzf -- "ccfzf --state<br/>(here, or over ssh)" --> picker
  claude -. "hook events" .-> hooks
  hooks -. "summary, context, cost" .-> ccfzf
  w11 -. "tracker file:<br/>windows, snapshots, hotkeys" .-> ccfzf
  mwm -. "tracker file:<br/>windows, snapshots" .-> ccfzf
  picker -. "http: open, raise,<br/>restore, tile" .-> w11
  picker -. "http: raise, tile" .-> mwm
  w11 -. "session slots" .-> ha
  ha -. "tap a slot: raise" .-> w11

  classDef optional stroke-dasharray: 5 5
  class hooks,w11,mwm,ha optional
```

| Part | Install it when | What it adds |
|---|---|---|
| **ccfzf-picker** | always | The session list of this machine (`localSource: true`), search and modes, the projects panel, status circles, the prompt-cache timer, Enter to resume in a terminal or in Claude Desktop, `^O` to open the folder in an editor, the `^K` menu, wide mode, the settings window. The bundled aggregator needs `bash` and `python3` on Linux and macOS, `python` on `PATH` on Windows. |
| **[ccfzf]** on another machine | the agents run elsewhere | That machine's sessions, read over ssh (`sshHost`); there it is also an fzf picker in the terminal. One remote machine, merged with this one's list. `*words` searches the text of its Claude sessions. Its `claude-wt` names the addressee of a message to a person (`claude-wt telegram resolve`) and sends it from Answer (`claude-wt telegram send`). |
| **Agent hooks** (part of ccfzf) | you want more than the status | The last prompt and the agent's last reply under each row, context used, cost, the permission request a session waits on, the PR link, a session kept live across `/clear`. They need `bash` and `jq`, so not on native Windows. Without hooks the status, the agent's question, the cache timer and the compaction mark still come — read from the transcript tail. |
| **[windows11-manager]** | Windows | Terminal windows bound to sessions: the window letter in the row, Enter raises the open window instead of starting a second one, sessions open in their Windows Terminal profile, per-project hotkeys, layout snapshots that restore, tile / cascade / group layouts, seen and unread marks shared with the tracker and the taskbar button, taskbar buttons of dimmed sessions hidden by the `hide dimmed windows` checkbox, and the WezTerm bell sound its `wezterm.lua` plays, muted from the picker's status line for every session or only for child sessions, and agent sign-in requests delivered to the picker. Its file reaches the aggregator through a shared folder; it talks to the picker over http. |
| **[macos-windows-manager]** | macOS | Terminal windows bound to sessions, tile and cascade layouts, layout snapshots (the picker restores them itself, session by session). Its file reaches the aggregator over ssh, and the bundled one as well. The picker asks it over http to raise a window on Enter and to tile; with a tracker that announces no http address it still binds windows, and lays them out from its tray menu. |
| **Home Assistant + openHASP** | a wall panel | Sessions as rows on a touch panel; a tap raises the session's window. Published by windows11-manager. |

**windows-mqtt is not part of the stack any more.** Everything it used to do for
sessions moved into windows11-manager and the picker; install it only for its
own home-automation modules.

What is written in Rust, Node, Python and shell in each part, and where the
boundaries lie: [docs/stack.md](docs/stack.md) (ru).

[ccfzf]: https://github.com/popstas/ccfzf
[windows11-manager]: https://github.com/popstas/windows11-manager
[macos-windows-manager]: https://github.com/popstas/macos-windows-manager

## Install

### Prebuilt

Every `v*` tag publishes a Windows installer and a macOS app to the
[releases page][releases].

**Windows** — download `*-setup.exe` and run it. It installs into the user
profile and does not ask for administrator rights.

**macOS** (Apple Silicon):

```sh
brew trust --tap popstas/apps
brew install --cask --no-quarantine popstas/apps/ccfzf-picker
```

Homebrew 6.0.0+ will not load casks from an untrusted tap, so `brew trust` comes
first — once per tap, not per application. A separate `brew tap` is not needed:
`brew install user/tap/cask` does it itself.

`--no-quarantine` is mandatory here: the app is not signed with a Developer ID,
and without it Gatekeeper says "damaged" — which looks more like a broken build
than like a missing signature. Intel Macs are not supported: the build is arm64
only.

[releases]: https://github.com/popstas/ccfzf-picker/releases

### From source

```sh
git clone --recurse-submodules https://github.com/popstas/ccfzf-picker
npm test                      # frontend tests
cd src-tauri && cargo test    # shell tests
cargo tauri build             # build
```

Requires Rust, Node 22+ and `tauri-cli` (`cargo install tauri-cli`); the remote
machine needs `ccfzf`. The submodules are not optional — the vendored aggregator
is compiled into the binary.

→ Layout of the source tree and what each script does:
[docs/architecture.md](docs/architecture.md).

## Configuration

Copy `config.example.yml` to `~/.config/ccfzf-picker/config.yaml` (on Windows,
`%USERPROFILE%\.config\ccfzf-picker\config.yaml`) and set `sshHost`. There is
deliberately no default host — without one the picker says the config is not set
up. Every field is documented by a comment in `config.example.yml`.

Three things worth knowing before reaching for the file:

- `localSource: true` adds a second source — the picker runs `ccfzf --state` on
  this machine as well, without ssh, and shows both lists as one. This machine's
  list is read every ten seconds, and at once after your own action in the picker.
- `pathMap` maps remote directories onto local ones, which is what turns on the
  folder-opening actions from `actions`.
- A matching `windowHost` plus a reachable manager is what enables window
  raising, layout snapshots and tiling — reachable meaning the tracker announced
  its http address. An `mqtt:` block left in an old config is ignored.

The picker also keeps a local log of which of its features you use; nothing is
sent anywhere - see
[Feature usage log](docs/configuration.md#feature-usage-log).

→ All three in full, plus background refresh:
[docs/configuration.md](docs/configuration.md).

## Settings window

The gear in the status line (or `Ctrl+,` / `Cmd+,`) opens a settings window with
tabs for General, Auto-compact, Statusline, Window popup, Columns, Layout
panels, Hotkeys, Answers, Task window, Task status, Step types and Paths.
Edits save themselves and apply at once, hotkeys included — no restart.

Note that saving rewrites `config.yaml` in full and **does not preserve its
comments**, keeping the previous version as `config.yaml.bak`.

→ Every tab, and the saving rules: [docs/settings.md](docs/settings.md).

## Documentation

- [docs/interface.md](docs/interface.md) — panels, the session row, keys, status line
- [docs/configuration.md](docs/configuration.md) — `config.yaml`, local sources, path mapping
- [docs/settings.md](docs/settings.md) — the settings window
- [docs/web.md](docs/web.md) — Answer, Ask and Picker on a phone, as web apps
- [docs/architecture.md](docs/architecture.md) — source layout, build and tests
- [docs/stack.md](docs/stack.md) — Rust, Node, Python and shell in each part of the stack (ru)
- [docs/window-layouts.md](docs/window-layouts.md) — asking the tracker to tile or cascade (ru)
- [docs/TODO.md](docs/TODO.md) — what is deferred, and why (ru)
- [AGENTS.md](AGENTS.md) — build rules and the bugs already paid for (ru)

## Related

- [ccfzf](https://github.com/popstas/ccfzf) — the aggregator this picker reads.
- [macos-windows-manager](https://github.com/popstas/macos-windows-manager) —
  the window tracker that binds terminal windows to sessions and lays them out.
- [windows11-manager](https://github.com/popstas/windows11-manager) — the same
  on Windows, plus opening sessions, snapshot restore and the Home Assistant
  export.
