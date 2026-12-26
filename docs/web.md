# Answer on the phone

The Answer window of the picker, served as a web app (PWA). A small service runs
on the machine where the sessions live, serves the same `sessions.html` and talks
to the window manager of your Windows PC through an SSH tunnel.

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
   END
   ```

   | key | meaning |
   |---|---|
   | `WEB_KEY` | the sign-in secret; the service does not start without it |
   | `WEB_ORIGIN` | the exact address the phone opens, scheme and host; requests from any other origin are refused |
   | `MANAGER_SSH` | SSH host of the PC with windows11-manager |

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

       location /answer {
           proxy_pass http://127.0.0.1:5791;
           proxy_set_header Host $host;
       }
   }
   ```

## Sign in

Open this link on the phone once (print it on the server, do not paste it into a
chat or a log):

```sh
. ~/.config/ccfzf-picker/web.env && echo "$WEB_ORIGIN/answer/login#k=$WEB_KEY"
```

The key sits after `#`, so it never reaches the nginx access log. The phone keeps
a cookie for a year, counted from the last time the page was opened. Then use
Chrome's menu → **Install app**.

To revoke every signed-in device, change `WEB_KEY` and
`systemctl --user restart ccfzf-web`.

## What works on the phone

The questions come once, under the agent's text, right above the buttons; a long
text is read from its start and scrolls down to them. Tap an option, then **Send**. The bar at the bottom: **Reply** (your own text),
**Next**, **Seen**, **Refresh**. While a text field is open the bar holds **Send**
(or **Save**) and **Cancel**.

Only answering is available: closing a session, opening its window or files,
task status and the session list stay on the desktop. A message is never sent
twice on its own: if the reply does not come back, check the session window.
While the PC sleeps the page says `the PC is not reachable`.
