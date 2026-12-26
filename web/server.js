// Служба приложений телефона (Answer, Ask): отдаёт страницу пикера из `frontend/` с заменой
// моста Tauri (`shim.js`) и исполняет её команды (`commands.js`). Слушает
// только 127.0.0.1, наружу её выводит nginx. Установка — `docs/web.md`.
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { createCommands, runCcfzf } = require('./commands.js');

const PORT = 5791;
// Порт туннеля на loopback машины менеджера (`deploy/ccfzf-web-tunnel.service`).
const TUNNEL_PORT = 9732;
const BODY_LIMIT = 64 * 1024;
const COOKIE = 'cw';
// Приложения телефона: путь `/<ключ>/` — одна страница пикера, роль окна ей называет `shim.js`.
const APPS = {
  answer: { title: 'Answer', role: 'answers' },
  ask: { title: 'Ask', role: 'ask' },
  picker: { title: 'Picker', role: 'picker' },
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

// Свои файлы службы поверх `frontend/`; `true` — отдаются и без cookie:
// значки (и манифест) браузер просит без неё.
const OWN = {
  'shim.js': [() => path.join(__dirname, 'shim.js'), false],
  'phone.css': [() => path.join(__dirname, 'phone.css'), false],
  'icon-192.png': [app => path.join(__dirname, 'icons', `${app}-192.png`), true],
  'icon-512.png': [app => path.join(__dirname, 'icons', `${app}-512.png`), true],
};

/** `id` у Answer — прежний `start_url`: установленное приложение остаётся тем же. */
const manifest = app => JSON.stringify({
  id: `/${app}/`,
  name: APPS[app].title,
  short_name: APPS[app].title,
  start_url: `/${app}/`,
  scope: `/${app}/`,
  display: 'standalone',
  launch_handler: { client_mode: 'navigate-existing' },
  background_color: '#1e1f22',
  theme_color: '#1e1f22',
  icons: [192, 512].map(n => ({ src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png' })),
});

// Ключ едет после `#`: в запрос и журнал nginx он не попадает.
const loginPage = title => `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head>
<body style="font:16px sans-serif;padding:24px"><p id="m">Signing in…</p>
<script>
const m = document.getElementById('m');
const key = new URLSearchParams(location.hash.slice(1)).get('k');
history.replaceState(null, '', location.pathname);
const offline = () => { m.textContent = 'The server is not reachable.'; };
// Без ключа: переход мог прийти без cookie (старая Strict при запуске приложения), свой запрос её несёт.
if (!key) fetch('./').then(r => {
  if (r.ok && !r.redirected) location.replace('./');
  else m.textContent = 'Open the sign-in link to use ${title} on this device.';
}, offline);
else fetch('login', { method: 'POST', body: JSON.stringify({ key }) }).then(
  r => { if (r.ok) location.replace('./'); else m.textContent = 'Wrong key - open a fresh sign-in link.'; },
  offline);
</script></body></html>`;

function createWebServer({ key, origin, commands, frontendDir }) {
  const mac = text => crypto.createHmac('sha256', key).update(text).digest();
  const session = crypto.createHmac('sha256', key).update('answer-cookie-v1').digest('hex');
  const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
  // Не Strict: Chrome на Android запускает установленное приложение переходом, в котором Strict не уходит.
  // Чужой POST Lax тоже не сопровождает, и `Origin` проверяется отдельно.
  const setCookie = { 'set-cookie': `${COOKIE}=${session}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=31536000` };

  const signedIn = req => String(req.headers.cookie || '').split(';').some((part) => {
    const [name, value] = part.trim().split('=');
    return name === COOKIE && same(Buffer.from(value || ''), Buffer.from(session));
  });

  function send(req, res, code, type = 'text/plain; charset=utf-8', body = '', headers = {}) {
    const out = {
      'content-type': type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      ...headers,
    };
    // Снимок состояния и страница — сотни килобайт, а телефон бывает не дома.
    if (body.length > 1024 && type !== TYPES['.png'] && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      zlib.gzip(body, (err, packed) => {
        if (err) { res.writeHead(500); res.end(); return; }
        res.writeHead(code, { ...out, 'content-encoding': 'gzip' });
        res.end(packed);
      });
      return;
    }
    res.writeHead(code, out);
    res.end(body);
  }

  const json = (req, res, value) => send(req, res, 200, TYPES['.json'], JSON.stringify(value));

  /** Тело запроса; больше предела — `null`, остаток дочитывается и выбрасывается. */
  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size <= BODY_LIMIT) chunks.push(chunk);
      });
      req.on('end', () => resolve(size > BODY_LIMIT ? null : Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  /** JSON-объект из тела или отказ уже отправлен и вернулось undefined. */
  async function readJson(req, res) {
    const text = await readBody(req);
    if (text === null) { send(req, res, 413); return undefined; }
    try {
      const value = JSON.parse(text);
      if (value && typeof value === 'object') return value;
    } catch { /* тот же отказ, что ниже */ }
    send(req, res, 400);
    return undefined;
  }

  async function invoke(req, res) {
    const body = await readJson(req, res);
    if (!body) return;
    if (!Object.hasOwn(commands, body.cmd)) {
      json(req, res, { ok: false, error: 'not available on the phone' });
      return;
    }
    try {
      json(req, res, { ok: true, value: await commands[body.cmd](body.args || {}) });
    } catch (err) {
      json(req, res, { ok: false, error: err.message });
    }
  }

  function page(req, res, role) {
    let html = fs.readFileSync(path.join(frontendDir, 'index.html'), 'utf8');
    // shim.js — первым: мост нужен раньше любого скрипта страницы. Стили — последними, чтобы перебивать.
    html = html.replace('<head>', () => `<head>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<link rel="manifest" href="manifest.webmanifest">
<script src="shim.js" data-role="${role}"></script>`)
      .replace('</head>', () => '<link rel="stylesheet" href="phone.css">\n</head>');
    // Cookie заново: год идёт от последнего открытия.
    send(req, res, 200, TYPES['.html'], html, setCookie);
  }

  function file(req, res, full) {
    fs.readFile(full, (err, data) => {
      if (err) send(req, res, 404);
      else send(req, res, 200, TYPES[path.extname(full)], data);
    });
  }

  async function route(req, res) {
    const url = req.url.split('?')[0];
    const get = req.method === 'GET';
    const [, app, name] = /^\/([^/]+)(?:\/(.*))?$/.exec(url) || [];
    if (!Object.hasOwn(APPS, app)) return send(req, res, 404);
    if (name === undefined) return get ? send(req, res, 308, undefined, '', { location: `/${app}/` }) : send(req, res, 404);
    if (name === 'login') {
      if (get) return send(req, res, 200, TYPES['.html'], loginPage(APPS[app].title));
      const body = await readJson(req, res);
      if (!body) return;
      if (typeof body.key !== 'string' || !same(mac(body.key), mac(key))) return send(req, res, 403);
      return send(req, res, 204, undefined, '', setCookie);
    }
    if (get && name === 'manifest.webmanifest') return send(req, res, 200, TYPES['.webmanifest'], manifest(app));
    // Только имя файла: ни слэшей, ни `%`, ни точки в начале.
    const own = get && Object.hasOwn(OWN, name) ? OWN[name] : null;
    if (own?.[1]) return file(req, res, own[0](app));
    if (!signedIn(req)) {
      if (name.startsWith('api/')) return send(req, res, 401);
      return send(req, res, 302, undefined, '', { location: `/${app}/login` });
    }
    if (req.method === 'POST' && name === 'api/invoke') {
      if (req.headers.origin !== origin) return send(req, res, 403);
      return invoke(req, res);
    }
    if (!get) return send(req, res, 404);
    if (name === '') return page(req, res, APPS[app].role);
    if (own) return file(req, res, own[0](app));
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(name) || !Object.hasOwn(TYPES, path.extname(name))) return send(req, res, 404);
    return file(req, res, path.join(frontendDir, name));
  }

  return http.createServer((req, res) => {
    route(req, res).catch((err) => {
      console.error(`${req.method} ${req.url.split('?')[0]}: ${err.message}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
}

module.exports = { createWebServer };

if (require.main === module) {
  const { WEB_KEY, WEB_ORIGIN } = process.env;
  if (!WEB_KEY || !WEB_ORIGIN) {
    console.error('WEB_KEY and WEB_ORIGIN are required (see docs/web.md)');
    process.exit(1);
  }
  createWebServer({
    key: WEB_KEY,
    origin: WEB_ORIGIN.replace(/\/+$/, ''),
    commands: createCommands({ managerPort: TUNNEL_PORT, runCcfzf, windowHost: process.env.WINDOW_HOST || '' }),
    frontendDir: path.join(__dirname, '..', 'frontend'),
  }).listen(PORT, '127.0.0.1', () => console.log(`phone web on 127.0.0.1:${PORT}`));
}
