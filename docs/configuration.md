# Configuration

Copy `config.example.yml` to `~/.config/ccfzf-picker/config.yaml` (on Windows,
`%USERPROFILE%\.config\ccfzf-picker\config.yaml`) and set `sshHost`. Without it
the picker says the config is not set up: there is deliberately no default host.

Every field is documented by a comment right in `config.example.yml`.

## Sessions from this machine

`localSource: true` adds a second source: the picker runs `ccfzf --state` here,
as a process, without ssh. Both lists are shown as one — a session keeps the
machine of its window, and a session with no window belongs to the source that
reported it. This machine's list is read every ten seconds, and at once after
your own action in the picker.

`ccfzf` is taken from `PATH`. If it is not there, the picker unpacks the copy
built into the binary (`~/.config/ccfzf-picker/ccfzf`) and runs it through
`bash`. `PATH` comes first on purpose: on a machine where `ccfzf` is already
installed, it is the one that rewrites `~/.ccfzf.sessions.json` — the dump the
window tracker, the Home Assistant export and the openHASP panel live on.

`ccfzf` is a bash wrapper around an embedded python program. On native
Windows there is no `bash` to run the wrapper with, so the picker cuts the
python program out of the bundled copy and runs it directly — `python` or
`python3` has to be on `PATH`.

With `localSource` on, `sshHost` may be left empty — one source is a working
setup. On macOS local sessions get their window mark and Enter-to-focus too:
macos-windows-manager writes its tracker file for the local aggregator as well
(its `features.localSource`). On Windows the tracker still writes for one
aggregator only, the one behind its shared folder, so local sessions there have
no window mark yet; that is a separate task.

## Mapped directories and folder actions

If the remote host's directories are mounted on this machine, set `pathMap` — a
pair of "path there ⇄ path here". With it the picker adds folder-opening
actions from `actions` to every session: Explorer, Finder, an editor — whatever
you write there.

One folder action is built in: `^O` (or `o` in the `^K` menu) opens the
session folder in your editor, and the same editor opens the session's spec and
plan. Leave `editor` empty to take the first installed of Zed, VS Code and
Cursor, set it to `zed`, `vscode` or `cursor` to pick one, or write any other
application name or a full path. The Paths tab of the settings window has the
same choice as a drop-down.

For everything else the picker knows no applications by name; it substitutes
the path into `argv` and runs it, and you supply the command and the hotkey. A `^K` menu item can
additionally be bound to a bare letter with `menuKey`; it only works while the
menu is open, which is why it can take even the letters the picker keeps for
itself under Ctrl.

Without `pathMap` these actions do not exist, and a session whose directory is
outside the shared tree does not get them either.

## Layout snapshots

If `windowHost` matches the machine where the windows are and that machine's
manager is reachable — the tracker announced its http address — the picker gains
snapshot mode — `/s` in the search line.

Everything the picker asks of a window manager goes over http. An `mqtt:` block
left in `config.yaml` by an earlier version is ignored and kept as it is.

A layout snapshot is remembered by the window tracker once the set of open
sessions has settled. Enter on the header raises the whole layout, Enter on a
session row raises just that one. Snapshots arrive in the same aggregator
response as the list; the picker has no client of its own for them.

Asking the tracker to tile or cascade windows is described in
[window-layouts.md](window-layouts.md).

## Background refresh

The picker polls the aggregator with the window closed too: once a minute, and
less often when nothing happens — 2, 4, 8 minutes — then back to once a minute
as soon as something changes.

That way the list is ready for the next opening, and `ccfzf --state` keeps its
own dump fresh, the one the Home Assistant export and the openHASP panel live
on. Turned off with `backgroundRefresh: false`.

## Statusline

The two blocks on the left of the statusline — the sort switch and the session
menu hint — are shown by default and can be hidden with `statusline.sortControl`
and `statusline.menuHint`, or on the Statusline tab of the settings window. The
change applies at once, without a restart.

`claudeUsageUrl` adds a usage block after them:

```
5h: 43% -117m 54m left | week: 87% +1.4d
```

The offset says how far usage runs ahead of (`+`) or behind (`-`) an even pace:
in minutes for the five-hour window (red above `+15m`), in days for the week.
The picker fetches the JSON once a minute; data older than about five minutes
or a failed fetch turns the whole block grey, keeping the last known values,
and the failure is written to the Log tab. Empty — no block.

## Letters between sessions

`letters.keepMinutes` (60, from 1 to 1440) is how long the
[envelopes and the last letter](interface.md#letters-in-the-list) stay in the
list after a pair's last letter. It is the field under the table on the
**Columns** tab; the `letters` and `last letter` checkboxes there are kept in
`ui.json`. With all four of them off the picker does not ask for letters.

## Prompts column thresholds

`prompts` controls the message-count column (`🗨︎N`) in the session list and the
Answer header (configured on the **Columns** tab):

- `prompts.showFrom` (default `10`, integer `0–100000`): hide the count below
  this number; `0` shows every session including `🗨︎0`.
- `prompts.warn` (default `30`, integer `0–100000`): highlight yellow from this
  number; `0` turns yellow off.
- `prompts.hot` (default `50`, integer `0–100000`): highlight red from this
  number; `0` turns red off. Must be higher than `warn` when both are non-zero.
  `showFrom >= warn` is allowed.

Each key is normalized independently: an invalid value falls back to its own
default. Changes apply immediately without a restart.

## Sign-in for agents

Windows only. An agent asks for a sign-in with
`claude-wt login <service> --reason "<why>"`; the request comes to the picker
through windows11-manager, and the picker shows the
[request window](interface.md#sign-in-request-window). The password never goes
to the agent.

It needs, on the machine with the picker:

- windows11-manager with sign-in requests;
- Windows Hello (face or PIN);
- the official Bitwarden CLI `bw`, and a **separate Bitwarden account** that
  holds only the entries of the sites below, without two-step login - the picker
  cannot answer its prompt;
- Chrome with remote debugging on `127.0.0.1:9222`;
- `~/.config/ccfzf-picker/logins.yaml`:

```yaml
server: https://vault.example.com
email: agent-logins@example.com
bw: bw.exe                   # or its full path
sites:
  demo-admin:                # the name the agent asks for: one word
    title: Demo admin        # shown in the window and in Windows Hello
    item: 00000000-0000-0000-0000-000000000000   # id of the vault entry
    origins: ["https://admin.example.com"]       # scheme, host and port only
```

A name that is not listed is refused. Nothing is typed into a sign-in form that
posts to another address until that address is in `origins` too, and a form that
would put what was typed into the page address (`GET`) is not submitted. `bw`
syncs before every sign-in: without the server there is no sign-in. After a
failed sign-in the picker takes the password it typed out of the page. A
changed `server`, `email` or `bw` asks for the master password again. An origin
must be exactly
`https://host[:port]` - no path, no `*`; `http` is allowed for `localhost` and
`127.0.0.1` only. The login and the password come from the entry, and so does the
code of the second factor when the entry has an authenticator key (the picker
computes the code itself, no Bitwarden Premium needed).

An entry without a password is for a site that asks for the login only and then
a confirmation on the phone. The picker types the login, presses `Enter` once
and types nothing more: it is `signed_in` when the login field goes away on a
listed address, and `phone_pending` when the field is still there after two
minutes or the page asks for a password or a code. If the password field is
there next to the login from the start, nothing is submitted. An entry without a
login is an error.

The master password of that account is typed in the request window once and is
never written to disk. After that Windows Hello asks twice: to confirm the
sign-in and to save the session key of `bw` into
`%APPDATA%\ccfzf-picker\login-key.json`, encrypted with a signature of a Windows
Hello key, so the file cannot be opened without your face or PIN. After a restart
of the picker one Windows Hello prompt opens the vault and confirms the sign-in;
that prompt does not name the site, the request window does. Cancelling it
refuses the sign-in and keeps the file, and so does leaving it unanswered for two
minutes. A second prompt, the usual confirmation,
follows in the first ten minutes after the key was saved, or when the first one
was answered in under a second: Windows can use a fresh key without showing
anything.

The master password is asked again after Windows Hello was reset (a new PIN) or
answered with an error, the master password was changed, `bw` was logged out, or `server`, `email` or `bw`
changed; deleting `login-key.json` does the same. On a Windows without
window-owned Hello keys nothing is saved, and the password is asked after every
start of the picker.

A program running under your account can raise its own Windows Hello prompt for
the same key, so approve a prompt only after your own **Sign in**.

`bw` runs with its own data folder, `%APPDATA%\ccfzf-picker\bw`, and gets the
password and the session key through environment variables.

Each request is one line in `~/.config/ccfzf-picker/login.log`: time, service,
address, session, result - no reason and no credentials.

The agent gets one of these:

| Result | Meaning |
|---|---|
| `signed_in` | the form went away after the password; without a password - the login field went away |
| `denied` | **Deny**, `Esc`, the window closed, Windows Hello cancelled or not available |
| `unknown_service` | the name is not in `logins.yaml` |
| `no_tab` / `several_tabs` | Chrome must have exactly one tab on the listed address |
| `wrong_origin` | the tab is, or went, somewhere else, or its form sends to an address not in `origins`; nothing was typed there |
| `form_not_found` | no sign-in form on the page (a form inside a frame or with two password fields is not filled, nor a page with two login fields and no password one, unless one of them is marked `autocomplete="username"`) |
| `rejected` | the site did not take the password or the code; the picker does not try again |
| `phone_pending` | the site waits for the person: a confirmation or a code on the phone |
| `vault_locked` | the vault did not open |
| `timeout`, `busy` | from windows11-manager: nobody answered, or too many requests |
| `error` | the rest; the picker's log says more |

What this does not protect against: an agent that replaces the picker itself,
and the page after the sign-in, which the agent can use as before.

## Feature usage log

The picker notes which of its features you use, to tell which ones are never
used. One line per action goes to `~/.config/ccfzf-picker/usage.jsonl`
(`%USERPROFILE%\.config\ccfzf-picker\usage.jsonl` on Windows):

```
{"id":"list.open","t":"2026-12-26T10:00:00+05:00","via":"key","win":"picker"}
```

Time, feature id, window (`picker`, `ask`, `answers`, `tray`, `global`, `login`) and
`key` or `mouse` - nothing else: no search text, session names or ids, paths or
project names, and configured actions and project types are not named. The file
stays on this machine and is only appended to (a few MB a year at most). The
phone page is not counted. There is no switch; deleting the file starts over.

The report, from a checkout of this repository (files from several machines add
up):

```
node scripts/usage-report.js [--days 30] [--ui ui.json] [--config config.yaml] usage.jsonl...
```

It lists every feature with the last day it was used, the days with a use out of
the last 30 and the total, unused ones first; features that are rare by nature
are marked. With `--ui` and `--config` it also says which passive features
(columns, checkboxes, config switches) are on, and whether each list panel is
open, collapsed or hidden in the narrow and the wide view - from the config only
those `true`/`false` values are read out.
