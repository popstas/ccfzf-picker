# Settings window

Opened by the gear on the right of the status line, or with `Ctrl+,` (`Cmd+,` on
a Mac). Tabs on the left, the page on the right.

- **General** — the session host, the terminal, whether to show only working
  sessions, whether to hide the windows when the picker loses focus, **Keep the list
  open after opening a session** (`listPersistent`, off by default: a session,
  terminal, Answer or the settings opened from the list do not close it; `Esc` and
  the hotkey do; the list window has no system shadow), **Reopen after restart**
  (`listReopen`, off by default, only
  with the previous one: a list that was open before a restart opens again, see
  [the window](interface.md)), **Open in a fixed zone** and **Zone (monitor-position)**
  (Windows; `listZoneOpen`, `listZone`, `1-1` by default, numbered as in
  windows11-manager; `1:1` and `1,1` are accepted and saved as `1-1`), whether to poll with
  the window closed, dimming of stale sessions and projects, and the name of
  this machine (Enter uses it to decide whether to raise an already-open
  window).
- **Window popup** — the theme first: `As system` (the default, following the
  desktop), `Dark` or `Light`. It repaints both windows at once, this one
  included, without reopening them. Under it, `Tray icon` (`trayIconColor`):
  `As system` (the default), `White` or `Black`, chosen apart from the theme and
  applied on save. `As system` on Windows follows the taskbar — a black icon on a
  light one, white otherwise — and picks up a change within five seconds; on a
  Mac the menu bar paints the icon itself. Then, how the list marks Codex
  and Antigravity sessions after their name (`vendorMark`): `Vendor icon` (the
  default — the OpenAI and Antigravity logos, the same as in the `^K` menu) or
  `Word (codex, agy)`; the tooltip is the same either way. Then **Click on a session** (`sessionClick`) and **Ctrl+click on a session**
  (`sessionCtrlClick`), each `terminal` — **Show the session**, the default — or
  `answer` — **Open Answer**, which works only on rows with an `Answer` item
  (Windows). Then width and height per layout, narrow and wide: a `Default`
  radio button (the built-in size, identical on any screen), a share of the
  screen, or your own pixel count in the field next to it. On a large monitor,
  `80% of screen` for the narrow list's height fits noticeably more sessions.
  Alt+arrows write the wide pair in wide view and the answers pair in answers
  mode (the answers size lives on the Answers tab), so an open settings window
  shows the new value. The share is counted without the taskbar (on a Mac, the
  menu bar and the Dock), so the window never goes under it. Also here: dimming the desktop behind the picker, with a separate checkbox per
  layout.
- **Task window** — whether its sessions start in the background, and its
  [presets](#task-window).
- **Columns** — up to three checkboxes per column: `list` — whether to draw the
  column in the row and on the card, `statusline` — whether to put its checkbox
  in the line at the bottom, `answer` — whether to show it in the header of the
  Answer window. Space in the status line is limited, and what goes there is
  your call.
  `answer` exists for `id` (off by default), `context`, `cache`, `prompts` (they
  start with the value `list` had when you upgraded), `last turn age`,
  `autopilot`, `letters`, `last letter`, `steps` and `step text` (on); it lives
  in `ui.json` next to `list`.
  **Mark seen** (`showAnswerSeen`) and **Close session** (`showAnswerClose`)
  each have just the `answer` checkbox. Both are on by default. Turn either off
  to hide the eye or cross at the right edge of the Answer header, after
  the counters. These settings also apply
  when the session has no row in the list.
  `steps` is the [steps of the task](interface.md#steps-of-the-task): the bar
  under a session (`list`) and the line with their names in Answer (`answer`),
  both on. `step text` (`showStepText`) is the
  [step line](interface.md#steps-of-the-task): current step, share done, time and
  forecast — under the session name (`list`) and under the Answer segments
  (`answer`), both on. It does not depend on `steps`.
  `letters` and `last letter` (Windows only) are the
  [envelopes and the last-letter line](interface.md#letters-in-the-list); both
  are on in `list` and `answer`. Under the table, **Show letters in the list for,
  minutes** (`letters.keepMinutes` in `config.yaml`, 60, 1–1440) is how long they
  stay after the last letter.
  `last turn age` is the time since the last turn at the end of the row.
  The `autopilot` row has a choice instead of the `list` checkbox
  (`autopilotMark` in `config.yaml`: `always` — **Always, after the name**, the
  default; `hoverName` — **On hover, after the name**; `hoverTime` — **On hover,
  after the time**; `never` — **Never**). **Show the autopilot mark on**, under
  the table (`autopilotMarkFor` in `config.yaml`), picks who gets the mark:
  `autopilot` — **Sessions on autopilot (crossed-out person)**, the default;
  `manual` — **Sessions without autopilot (person)**.
  **Step progress bar**, next under the table (`stepStrip` in `config.yaml`),
  picks where the list shows the bar of task steps: `top` — **Top edge**;
  `left` — **Left edge**; `right` — **Right edge**; `line` — **Under the step
  line** (250px wide); `bottom` — **Bottom edge**, the default. The `steps`
  checkbox still decides whether the bar is shown at all.
  **Show prompts from**, **Prompts yellow from** and **Prompts red from**
  (`prompts.showFrom`, `prompts.warn`, `prompts.hot` in `config.yaml`, defaults
  `10` / `30` / `50`, integers `0–100000`) control the `prompts` (`🗨︎N`) column
  in both the list and the Answer header: counts below `showFrom` are hidden
  (`0` shows every session including `🗨︎0`), `warn` turns the count yellow and
  `hot` turns it red (`0` disables a highlight step; when both are set, `hot`
  must be higher than `warn`; `showFrom >= warn` is allowed).
  `task title` (`showTaskTitle` in `ui.json`, off by default) makes the vault
  task the row title, larger than the session name, which moves to the line
  below (compact child rows in the wide view put it at the end of the columns
  line, right of the age); it needs the `task` column, and sessions without a
  task look the same.
  Picker on the phone reads none of this: its **View** button keeps the
  grouping and `Task as title` in the phone's browser (the `phone` key of its
  stored UI state: `group` — `status`, `projectType` or `machine`; `title`).
  The former `compact children rows` checkbox is now the three-position child
  sessions button in the status line (the `childRows` key of `ui.json`: `full`,
  `compact`, `minimal`); a checkbox that was on is read as `compact`.
  On Windows the `Other` table also holds `hide dimmed windows`: it hides the
  taskbar buttons of this machine's dimmed sessions and leaves their rows in
  the list, while `hide dimmed` hides the rows and leaves the buttons — the two
  are independent. It is off by default and sits in the status line; it needs
  `dim stale` and windows11-manager on this machine, a session that needs you
  keeps its button, and the service brings the buttons back on its own if the
  picker goes quiet. It replaces the `hideDimmedFromTaskbar` option of
  `config.yaml`: if that is `true`, the checkbox starts out on.
- **Context highlight** — how the `usage` column shows context (`contextUnit`:
  tokens like `243k`, or percent), the token thresholds of its colour (light
  text from 150k, yellow 200k, red 300k — the same for every agent), the
  percent thresholds (15 / 20 / 30) used only for sessions without a token
  count (an older ccfzf), and how many minutes before the prompt cache
  expires the taskbar button of the session window starts blinking yellow
  (`cacheWarnMinutes`, 10 by default, `0` turns it off). The blinking is drawn
  by windows11-manager, so it reaches only WezTerm windows on a machine running
  it; focusing the window stops it until the agent answers again.
- **Auto-compact** — off by default. When on, once a minute the picker looks
  for idle sessions with at least `threshold` percent of context (16) whose
  last reply was `after` minutes ago (58) and less than an hour ago, and sends
  them `/compact` through `claude-wt session compact` on the ssh host — once per
  idle, while the prompt cache is still warm. Only sessions in a WezTerm window
  on this machine; the others are skipped with the reason in the Log tab. `^K`
  → **Auto-compact: on/off** turns it off for one session.
  **Keep child sessions warm** (`extend`, off by default) changes what happens
  to a child session: while a parent up its head tree is live and not dimmed,
  the picker types `.` into it through `claude-wt session extend` after
  `extendAfter` idle minutes (52, at most 55) instead of compacting it, and
  repeats that every cache period. "Dimmed" uses the `stale` thresholds,
  minimized windows and [snoozes](interface.md#snooze), whether or not
  **dim stale** is ticked. A parent that stays bright in the list only because
  something below it is working still counts as dimmed here, so idle children are
  not kept warm on account of a busy sibling. A session that is
  kept warm does not blink before its cache expires. The `.` has its own
  context threshold, `extendThreshold` (10, from 1 to 100): a session between it
  and `threshold` gets `.` but is never compacted. If the `.` cannot be sent,
  `/compact` follows after `after` minutes as usual; below `threshold` the `.`
  is retried while the cache is alive.
  **Keep parent sessions warm** (`extendParents`, off by default) keeps the
  other end of the tree warm: a head session gets the same `.` while a session
  anywhere down its head tree is working — running a turn or a background
  command. A child that has been silent for `stale.sessionHours` (2) stops
  counting, which also means a command that runs longer than that without a
  sound no longer holds its head. A minimized or compacted child still counts, a
  [snoozed](interface.md#snooze) branch does not, and a child waiting for your
  answer is not working. The two switches are independent; `extendAfter`,
  `extendThreshold` and the fallback to `/compact` are shared.
  **Global Auto extend** (`autoCompact.extendAll`, off by default) requires
  `autoCompact.enabled`. It sends `.` after 52 idle minutes regardless of
  `extendAfter`. It uses the same context threshold and per-session opt-out for all live remote Claude Code
  sessions, including new ones. Each minute it skips snoozed branches and
  dimmed sessions. The matching tray checkbox updates immediately.
  The first successful global extension starts a timer on the aggregator.
  Without new input from you in that session, you get one Telegram reminder
  after 3 hours and global extensions stop after 12 hours. Automatic dots,
  agent messages and picker restarts leave the timer running. Manual timers
  take priority. Parent and child rules continue independently.
  For any single live remote Claude session, `^K` → **Auto extend…**
  ([details](interface.md#auto-extend)) forces `.` for a chosen duration (`1h`–`8h`
  or `Custom…`), independent of `extend`, `extendParents`, `extendAll`, `extendThreshold` and
  **Auto-compact: off** (never falling back to `/compact` when Auto-compact is
  off). All auto-extended sessions are also sent to windows11-manager so its
  dashboard and StreamDock do not highlight them red.
  **Compact before running a plan, from (tokens)** (`beforeRun`, 250000, `0`
  turns it off) — when you [answer yes to a plan](interface.md#compact-before-running-a-plan)
  in Answer and the session holds at least that much context, `/compact` goes
  first. It does not need **Auto-compact** to be on; a session with
  Auto-compact off in `^K` is left alone. The phone view reads no `config.yaml`
  and uses the default.
- **Statusline** — whether to show the sort switch and the session menu hint on
  the left of the statusline (both on by default, applied at once), and the URL
  of a JSON with Claude usage limits (`claudeUsageUrl`). With a URL the
  statusline of the list (not of the Answer window) shows
  `5h: 43% -117m 54m left | week: 87% +1.4d` — see
  [configuration.md](configuration.md#statusline). The switches live in
  `config.yaml`, not `ui.json`: they show or hide whole blocks rather than
  columns.
- **Layout panels** — the order, collapsed state and visibility of the wide-mode
  (`^F`) panels: which column a panel occupies and along which axes. Below the
  wide table, **Column widths in the wide view** switches between `Equal` and
  `2/3 and 1/3`: with the latter, when columns 1 and 3 are the only ones on
  screen, the first takes two thirds of the width.
- **Hotkeys** — the picker's global hotkey, the projects-mode hotkey, the tile
  hotkey (which asks the window tracker to lay this machine's windows out in the
  order of the list — see [window-layouts.md](window-layouts.md)), the history
  hotkey, the answers-mode hotkey (`Alt+Win+F10`, Windows only; `Off` turns it
  off), the key that comments on selected text there (with nothing selected it writes your own answer to the current question), the key that closes the
  highlighted live ssh session in the list (`closeSessionKey`, `Control+W` by
  default, no confirmation; listed in `F1` / `^?`), and the per-project
  hotkeys. Each per-project hotkey also gets a `Shift` twin that opens a new
  session on the model named in the *Model for Shift + per-project hotkey* field
  (`projectHotkeyShiftModel`, e.g. `sonnet` or a full name like
  `claude-sonnet-5-5`); empty means no twins, and a name with anything but
  letters, digits, `.`, `_`, `-` is refused on save. The *Backup model* field
  (`projectHotkeyBackupModel`, e.g. `sonnet`, same names) is used instead when
  the model above is already the default on the session host: `model` in its
  `~/.claude/settings.json`, reported by `ccfzf --state` as `defaultModel`.
  Case and a `[1m]` suffix are ignored, and a short name (`opus`) matches a full
  one of the same family (`claude-opus-5-6`). A changed default is picked up with
  the next poll; with the field empty, or a `ccfzf` too old to report the
  default, nothing is replaced. With several sources the default of the first one
  that answered counts (`sshHost` when set). On Windows the same model is
  what `Ctrl+Enter` in the [task window](interface.md#task-window) starts the
  task on; a manager too old to pass it along would start on the default model, so
  update windows11-manager first. On Windows each
  per-project hotkey also gets a `Win` twin that opens the
  [task window](#task-window). The picker's own hotkeys above win over both
  twins: a `Win` combination they already use is silently left to them, and
  `Alt+P` inside the task window reaches that project. A combination is not typed as text: click the field and
  press the keys; `Clear` switches the key off (`none`), `Reset` restores the
  built-in default. Also here: what a click and a middle click on the tray icon
  do — show the list, show projects, or tile the windows. A left click set to
  show the list opens Answer instead while there are
  [unread sessions](interface.md#windows) (Windows). The right button opens the
  tray menu and cannot be rebound.
- **Answers** — how answers mode behaves and reads. First its window size:
  width and height, like the Window popup ones. `Default` of the height keeps
  the height of the list. `Default` of the width is 1080 px: the
  whole screen on a 1080 px one, the same 1080 px on a wide monitor, where
  Alt+Left/Right widen it from the first press. The width is held between
  `Answers min width` (`Default` = 1080 px, `No limit` removes it) and
  `Answers max width` (`Default` = no limit). A max below the min does
  nothing, the min wins: to go narrower than 1080, lower the min too.
  **After an answer is sent**: go to the next waiting session, close the window, or stay.
  **Keep the window open when nobody is waiting** (`answersPersistent`, off by default):
  when the last waiting session is answered, marked seen (`q`, `Shift+Q`, or `w` on a closed session), closed (`w` on a live session) or
  snoozed (`s`), the window stays on a `nobody is waiting` panel instead of closing;
  see [Answers](interface.md#nobody-is-waiting). **Close the window** after sending still
  closes. It also removes the `answer` button and its key from the
  [task window](interface.md#task-window); presets that switch `answer` on still do. With it the window also has no system shadow and no `/a` line at the
  top. **Reopen after restart** (`answersReopen`, off by default, only with the
  previous one) does for Answer what the General checkbox does for the list.
  **Open in a fixed zone** and **Zone (monitor-position)** (Windows;
  `answersZoneOpen`, `answersZone`, `1-2` by default) do for Answer what the
  General pair does for the list; see [the window frame](interface.md). **Include
  already seen sessions** (on by default): answers mode also offers sessions
  whose questions you have already looked at. **Dim answered questions**
  (`answersDimAnswered`, on by default): questions you have answered fade, except
  the current one, so the ones left stand out; once all are answered, the focus is
  on **Send** and all of them fade. **Task summary** (`answersTaskSummary`, on by
  default): the [summary card](interface.md#task-summary-card) under the last
  answer of a session whose task is done; off, `claude-wt task summary` is not
  called. **Allow replies starting with /** (`answersAllowCommands`,
  off by default): a reply you type that starts with `/`, with no option picked,
  is sent, and Claude Code runs it as a command — `/context`, `/compact`, a
  skill. An unfinished name is completed by Claude Code's own command menu, as
  in the window. Claude Code sessions only; a reply starting with `!` is always
  refused. Needs a windows11-manager that knows the setting. It covers the
  command the shield button of a question sends too. **Review text line height** (1.5;
  from 0.8 to 3) and **Paragraph spacing** (1.2; from 0 to 4, in em, twice as
  much above headings) — a comma works as the decimal point.
- **Task status** — the [task status](interface.md#task-status) of answers mode
  and of the session list. In `config.yaml`: **Show the task status in Answer**
  (`taskStatusShow`, on; off means no line, no `t`, no calls), **Status in the
  session list** (`taskStatusList`: `name` — **Label after the name**, the
  default; `answer` — **After the project name**; `bar` — **Colour bar only**),
  **Detect when a message opens** (`taskStatusAuto`, off).
  Not in `config.yaml`, but on the session host through `claude-wt`, saved at
  once and greyed out without a connection or with an older `ccfzf`: **Detect at
  the end of every agent turn** (off), **Only sessions linked to a task** (off),
  **Skip messages with questions** (on), **Update the task file automatically**
  (off: the detected status is only shown), **Minimum confidence to write** (0.6,
  from 0 to 1; a status below it is not listed). Also there: the **TypeSafe API
  key** (sent on Enter or on leaving the field, never read back; only its last 4
  characters are shown; **Test** makes one request), **Your name in agent
  messages** (it replaces `{owner}` in status descriptions), the **Responsible**
  list and the list of statuses (name, whose move, when it fits, what to write
  after the dash, order). **Responsible** is whose move a status means: a colour
  (click the square and pick one of ten; used in the session list and in
  Answer), a name and the number of statuses; **+ Add responsible** adds one,
  **Delete** works only for one with no statuses, and never for the last one. By default: You (amber), Agent
  (the project's grey), Other (purple), Nobody (cyan), Unclear (dim grey);
  finished is always green. With an older `ccfzf` the section says `update
  ccfzf`. Both lists are saved by **Save statuses**, not automatically; **Reset
  to defaults** asks first, resets both and also puts the detection settings back
  to defaults.
  Renaming or deleting a status does not rewrite old lines: the tab counts the
  open tasks that still use it.
- **Step types** — the [types of steps](interface.md#step-types) behind the
  colours of the step bar. **Colour steps by type** (`stepTypeColors` in
  `config.yaml`, on) colours the bar in the list and in Answer; off, it is blue.
  It is a setting of this machine: the phone always shows the colours. The list
  of types is not in `config.yaml`, but on the session host
  (`claude-wt steps types`, one for all machines and agents). A type has a colour
  (click the square and pick one of ten; the squares and names show the
  [tones of the bar](interface.md#step-types), not those of task statuses), a name, an id — what agents write as
  the `id:` prefix — and words, comma separated: a step gets the type whose word
  starts a word of its name (a word of up to three letters only as a whole), the
  earlier match first, then the upper type, so **↑** and **↓** matter. **+ Add
  type** asks for an id of latin letters, digits and `-`, up to 40; a saved id is
  not edited. **other** takes everything not recognized: it cannot be deleted and
  has no words. **Save types** writes the list, it is not saved automatically;
  **Reset to defaults** asks first. With an older `ccfzf` the tab says `update
  ccfzf`.
- **View** — the [View window](interface.md#view-window) (Windows). **Open
  images in** and **Open markdown in** (`view.images`, `view.markdown`): `View
  window` (`view`, the default) or `PowerToys Peek` (`peek`). **View width** and
  **View height** (`pickerSize.view.width`, `height`): like the other sizes;
  `Default` is 70% of the screen wide and 85% high. `Alt`+arrows in the View
  window write them. **Destroy the hidden View window after, minutes**
  (`view.keepMinutes`, 10 by default): a closed window stays ready that long and
  then frees its memory; from 0.1 to 10080 (a week), anything else means 10.
  The new value works from the next time the window is closed. The markdown text
  size is not here: `Ctrl =` / `-` in the
  window keeps it in `ui.json`.
- **Paths** — the directory mapping (`pathMap`) between this machine and the
  remote one. Folder-opening actions are shown, but are edited only in
  `config.yaml`.

## Messages window

The [Messages window](interface.md#messages-window) has no tab here either.

- `pickerSize.chat` — `width`, `height` of the window, like
  `pickerSize.view`; `0` is the default, 70% of the screen wide and 85% high.
  `Alt`+arrows in the window write them.
- `view.keepMinutes` (**View** tab) also says how long the hidden Messages
  window is kept.
- **All** / **Unrelated only** and the text size are chosen in the window and
  kept in `ui.json` (`chat`).
- The envelopes in the list have their settings on the **Columns** tab.
- Its key in the list, `Ctrl+Shift+M`, is not configurable.

## Sign-in request window

No tab here: the sites are listed in
[`logins.yaml`](configuration.md#sign-in-for-agents), which the picker reads on
each request.

## Task window

The **Task window** tab sets up the [task window](interface.md#task-window).

- **Start sessions in the background** (`ask.background`, on by default) — a
  Claude, Codex or Antigravity session started from Ask on desktop or phone
  leaves focus where it is. Only a Claude prompt that calls `/head-session`
  gets the word `background`. When off,
  only Claude toggles with `background: true` (the built-in `answer`) still hide the new
  window. An empty new session (`^N`, a project hotkey) is not affected.
- **Presets** (`ask.presets`) — one row per preset: **Preset** (the name),
  **Key** (`Ctrl+<letter>`, not `A`, `C`, `V`, `X`, `Y` or `Z`; empty — mouse
  only), **Toggles** (names from `ask.modifiers`, comma-separated, or
  `default`), **Prompt** (empty, or a template with `<text>` where the task
  goes), **Model**, **Effort** (`default`, `low`, `medium`, `high`, `xhigh`,
  `max`) and **Projects** (folder names or full paths, comma-separated; empty —
  every project). `+ Add preset` adds a row, `×` removes one,
  `Reset to built-in` brings the [built-in list](interface.md#task-window) back.
  Without the key, or with `presets: null`, the built-in list is used; the first
  edit in the table writes the whole list to the file. An empty list
  (`ask.presets: []`) hides the column; `Reset to built-in` brings the built-in
  presets back.

  The preset named `default` is the one selected when the window opens (unless
  the draft remembers another one) and after a start. Without it nothing is
  selected and the toggles take their own defaults. If your own `ask.modifiers`
  has no `create-task`, remove or edit the `new-task` preset: otherwise the text
  goes to `sonnet` as an ordinary task.

  While a preset is not valid (no name yet, a prompt without `<text>`, a taken
  key), nothing is saved on any tab that writes `config.yaml` until it is fixed,
  also when it was written into `config.yaml` by hand; the status line names it.

  ```yaml
  ask:
    background: true
    presets:
      - name: router
        key: Ctrl+R
        toggles: [answer]
        prompt: /router-sessions <text>
        model: opus
        effort: low
      - name: new-task
        key: Ctrl+N
        toggles: [create-task, autoclose]
        model: sonnet
        effort: medium
        projects: [home]
      - name: default
        key: Ctrl+D
        toggles: default
  ```

Three more `config.yaml` keys shape the window. They have no controls here, and
saving from this window keeps them.

- `pickerSize.ask` — `width`, `minWidth`, `maxWidth`, like
  `pickerSize.answers`; `0` is the default, 1080 px. There is no height: it
  follows the text. `Alt+←/→` in the window writes the width.
- `ask.strongModel` — the model of
  [`Ctrl+Shift+Enter`](interface.md#task-window), a short name like `fable` or a
  full one. Without the key the combination does nothing; a value that is not a
  model name is ignored and named in the Log tab.
- `ask.modifiers` — the toggles under the field. Without the key the built-in
  list is used; with it the list is replaced whole. Presets turn toggles on by
  their names; a name the list does not have is skipped. A list of your own has
  no `answer` toggle until you add it.

  ```yaml
  ask:
    modifiers:
      - name: create-task        # button label, unique
        text: /create-task       # appended after the task, on its own line
        key: Alt+1               # Alt+letter or digit; Alt+A and Alt+P are taken
        on: true                 # default state
        projects: [home]         # only there (folder name or full path)
        icon: create-task        # create-task, brainstorming, autopilot, autoclose, background, answer
      - name: brainstorming
        text: /brainstorming
        key: Alt+2
      - name: autoclose
        text: /head-session autoclose
        alone: /session-close autoclose   # sent instead of text, see below
        key: Alt+4
        on: true
      - name: answer
        key: Alt+6
        background: true         # do not bring the new window to the front
        answer: true             # open Answer on the first reply (Windows); text is optional here
  ```

  `turnsOff: [name, …]` on a modifier switches the named ones off when it is
  turned on; they can be turned back on by hand, and presets ignore it. No
  built-in modifier sets it.

  `alone` is what goes into the prompt instead of `text` when nothing else calls
  its command (the first word of `text`): no other toggle that is on uses the
  command without an `alone` of its own, and no line of your task starts with it.
  An empty string adds nothing; without the key `text` is always used. The
  built-in `autoclose` sets it, so only `autopilot` starts `/head-session`. A
  list of your own needs `alone` written out for that.

  Modifiers with the same command are glued into one line
  (`/head-session autopilot autoclose`). A broken entry is dropped
  and named in the Log tab.

## Saving

An edit saves itself 400 ms after a pause in typing; the Save button does the
same immediately, without waiting for the pause.

The Columns and Layout panels tabs write `~/.config/ccfzf-picker/ui.json`, the
rest write `~/.config/ccfzf-picker/config.yaml`. Changes apply at once, hotkeys
included: no restart needed.

Snoozed sessions are not a setting: the picker keeps them next to these files,
in `snooze.json` (see [Snooze](interface.md#snooze)). Timed manual auto extends
live next to it in `auto-extend.json` (see [Auto extend](interface.md#auto-extend)).

**`config.yaml` loses its comments after the first save from the window.** The
file is rewritten in full, and there is nothing to preserve the notes with. The
previous file is left next to it as `config.yaml.bak`, and a description of
every key always lives in `config.example.yml`.

Saving closes both files to outsiders (`0600` where such permissions exist): the
config may hold a password (an old `mqtt:` block, which the picker neither reads
nor touches).
