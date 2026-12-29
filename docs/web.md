# Answer, Ask and Picker on the phone

Three windows of the picker, served as web apps (PWA): **Answer** (the questions
of your sessions) at `/answer/`, **Ask** (start a new task on the PC) at `/ask/`
and **Picker** (the session list) at `/picker/`. A small service runs on the machine where the sessions live, serves the
same `sessions.html` and talks to the window manager of your Windows PC through
an SSH tunnel.

```
phone ──https──> nginx ──> 127.0.0.1:5791 (web/server.js) ──> ccfzf (this machine)
                                        └──> 127.0.0.1:9732 ══ssh══> PC 127.0.0.1:9722 (windows11-manager)
```

## Requirements

- Node 24 and `ccfzf` in `~/bin` on the server.
- A key-based SSH login from the server to the PC, already accepted once by hand
  (`ssh <pc> exit`): the tunnel runs with `BatchMode=yes`.
- windows11-manager on the PC with its HTTP server on port 9722.
- An HTTPS name for the server. Keep it on the local network or a VPN.

## Install

1. Clone this repository to `~/projects/js/ccfzf-picker` (or fix
   `WorkingDirectory` in the unit).

2. Create `~/.config/ccfzf-picker/web.env`:

   ```sh
   umask 077
   cat > ~/.config/ccfzf-picker/web.env <<END
   WEB_KEY=$(node -p "require('crypto').randomBytes(32).toString('base64url')")
   WEB_ORIGIN=https://answer.example.com
   MANAGER_SSH=pc.example.com
   WINDOW_HOST=my-pc
   END
   ```

   | key | meaning |
   |---|---|
   | `WEB_KEY` | the sign-in secret; the service does not start without it |
   | `WEB_ORIGIN` | the exact address the phone opens, scheme and host; requests from any other origin are refused |
   | `MANAGER_SSH` | SSH host of the PC with windows11-manager |
   | `WINDOW_HOST` | the name the PC's window tracker goes by (`host` in `windowHosts` of `ccfzf --state`); Ask needs it to start a session and Picker to raise a window, Answer works without it |

3. Start both services:

   ```sh
   cp deploy/ccfzf-web.service deploy/ccfzf-web-tunnel.service ~/.config/systemd/user/
   systemctl --user daemon-reload
   systemctl --user enable --now ccfzf-web-tunnel ccfzf-web
   loginctl enable-linger   # keep them running without a login session
   ```

4. Put nginx in front:

   ```nginx
   server {
       listen 443 ssl;
       server_name answer.example.com;
       ssl_certificate     /etc/ssl/example.com/fullchain.pem;
       ssl_certificate_key /etc/ssl/example.com/privkey.pem;

       location / {
           proxy_pass http://127.0.0.1:5791;
           proxy_set_header Host $host;
       }
   }
   ```

## Update

The pages are served from that clone, so a new version of the picker reaches the
phone only after the clone is updated and the service restarted (the unit
rebuilds the pages on start):

```sh
git -C ~/projects/js/ccfzf-picker pull --ff-only
systemctl --user restart ccfzf-web
```

## Sign in

Open this link on the phone once (print it on the server, do not paste it into a
chat or a log):

```sh
. ~/.config/ccfzf-picker/web.env && echo "$WEB_ORIGIN/answer/login#k=$WEB_KEY"
```

The key sits after `#`, so it never reaches the nginx access log. The phone keeps
a cookie for a year, counted from the last time the page was opened. One sign-in
covers all the apps. Then open `/answer/`, `/ask/` and `/picker/` and use
Chrome's menu → **Install app** on each: they install as separate apps with
their own icons.

To revoke every signed-in device, change `WEB_KEY` and
`systemctl --user restart ccfzf-web`.

## Answer

The questions come once, under the agent's text, right above the buttons; a long
text is read from its start and scrolls down to them. Tap an option, then **Send**. The bar at the bottom: **Reply** (your own text),
**Next**, **Seen**, **Refresh**. While a text field is open the bar holds **Send**
(or **Save**) and **Cancel**.

The [task summary card](interface.md#task-summary-card) of a finished task is
shown here too: the service runs `claude-wt task summary` on its own machine.

Only answering is available: closing a session, opening its window or files and
task status stay on the desktop. A message is never sent
twice on its own: if the reply does not come back, check the session window.
While the PC sleeps the page says `the PC is not reachable`.

## Ask

The task field takes the top of the screen, under it the project and the
modifiers, then the row of presets, at the bottom **Start**. Enter of the phone
keyboard starts a new line.

- It opens on the last project (the first one in the list on the first run); tap
  the project name to change it. The text of each project is kept as a draft,
  also when Android closes the app.
- `/` suggests the skills of the project and `@` the live sessions (after a command
  with its own list, such as a Telegram skill, its usernames); tap to insert.
- The modifiers and the presets are the built-in ones, and the start is always
  hidden: `ask.modifiers`, `ask.presets` and `ask.background` of the PC's
  `config.yaml` are not read on the phone.
- The session is named after the task (`ccfzf --session-name`, as on the
  desktop), or after the project directory when there is no name.
- After a start the screen says `Started <name>`; **New task** brings the field
  back.
- A start is never repeated on its own. `the PC is not reachable` means nothing
  was started. `No answer from the manager` means the session may have started:
  check the list before pressing **Start** again. The text is kept in both cases.

## Picker

The session list: state dot, title and age. A session with a vault task shows
the task as the title (up to two lines), with the session name and the project
under it; without one the name is the title and the project is under it. Live
sessions stand in groups by status (**Needs you**, **Working** and the rest), and
a child session is indented under its head when both stand in the same group. Tap a group header to fold it. The
search field is at the top; the keyboard does not open by itself. **Refresh**,
**View** and **+ Task** (opens Ask) are at the bottom.

**View** changes the list: **Group by: Status**, **Project type** or
**Machine**, and **Task as title: on** / **off** (off: the name is the title and
the task stands next to the project). The choice is kept on the phone and
changes nothing on the PC; the view settings of the PC windows are not read.

- Tap a session: it opens in Answer, whatever its status. When there is nothing
  to answer, Answer says why.
- Long press a session: **Mark seen** / **Mark unread**, **Raise window on the
  PC**, **Session info**, and **Answer** (on a working Claude Code session its last
  message is shown, and a reply typed there is queued in it).
- Tap a section header to fold it; tap a project (`/p` in the search) to start a
  task in it.
- Snapshots and transcript search (`*`) are not available on the phone.

Nothing happens on the PC without your tap: the list only reads.
