// Команды приложений телефона (Answer, Ask). Тексты отказов — те же, что у Rust
// (`src-tauri/src/manager_answers.rs`, `state_source.rs`): страница одна.
const http = require('node:http');
const { execFile } = require('node:child_process');

const FRAME_ROUTE = '/claude-wt/session-answers';
const PRESS_ROUTE = '/claude-wt/session-answers/press';
const SEEN_ROUTE = '/claude-wt/session-seen';
const OPEN_ROUTE = '/claude-wt/session-open';
const UNREAD_ROUTE = '/claude-wt/session-unread';
const FOCUS_ROUTE = '/claude-wt/focus';
// Менеджер принимает только loopback и свой Host, а мы ходим туннелем с другого порта.
const MANAGER_HOST = '127.0.0.1:9722';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNREACHABLE = 'the PC is not reachable';
const MAY_BE_TYPED = 'the answer may still be in the input box, check the session window';
const POLL_TTL = 3000;

/** Отказ менеджера: статус и `error` из тела, если он там есть. */
function refused(route, code, body) {
  const reason = typeof body?.error === 'string' ? body.error.trim() : '';
  return new Error(`manager refused ${route}: status ${code}${reason && `: ${reason}`}`);
}

function createCommands({ managerPort, runCcfzf, runClaudeWt, windowHost = '', frameTimeoutMs = 5000, pressTimeoutMs = 10000, resumeTimeoutMs = 30000, openTimeoutMs = 10000 }) {
  /** Один запрос к менеджеру, без повторов: второй раз напечатал бы ответ дважды. */
  function send(route, payload, ms) {
    return new Promise((resolve, reject) => {
      const headers = { host: MANAGER_HOST };
      if (payload !== undefined) {
        headers['content-type'] = 'application/json';
        headers['content-length'] = Buffer.byteLength(payload);
      }
      const req = http.request({
        host: '127.0.0.1', port: managerPort, path: route,
        method: payload === undefined ? 'GET' : 'POST',
        // Своё соединение на запрос: оборванное keep-alive выглядело бы неясной отправкой.
        headers, agent: false,
      });
      const fail = (err) => { clearTimeout(timer); reject(err); };
      const timer = setTimeout(() => {
        fail(Object.assign(new Error('timeout'), { timedOut: true }));
        req.destroy();
      }, ms);
      req.on('response', (res) => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('error', fail);
        res.on('end', () => {
          clearTimeout(timer);
          resolve({ code: res.statusCode, text: Buffer.concat(chunks).toString('utf8') });
        });
      });
      req.on('error', fail);
      req.end(payload);
    });
  }

  async function manager(path, payload, ms) {
    // Маршрут — из пути, а не вторым аргументом: по нему решается, мог ли
    // ответ уже напечататься, и разойтись с путём он не должен.
    const route = path.split('?')[0];
    let reply;
    try {
      reply = await send(path, payload, ms);
    } catch (err) {
      // Отказ соединения — до менеджера ничего не дошло. Всё прочее после
      // отправки неясно: туннель мог донести ответ и оборваться.
      if (route !== PRESS_ROUTE || err.code === 'ECONNREFUSED') throw new Error(UNREACHABLE);
      if (err.timedOut) throw new Error(`no reply from the manager in ${ms / 1000} s - ${MAY_BE_TYPED}`);
      throw new Error(`${UNREACHABLE} - ${MAY_BE_TYPED}`);
    }
    const { code, text } = reply;
    if (code === 404) throw new Error('the manager does not know answers mode - update windows11-manager');
    let body;
    try {
      body = JSON.parse(text);
    } catch (err) {
      // Отправку менеджер уже принял: без предупреждения человек напечатал бы ответ второй раз.
      const typed = route === PRESS_ROUTE ? ` - ${MAY_BE_TYPED}` : '';
      if (code === 200 || code === 409) throw new Error(`manager sent an unreadable ${route} reply: ${err.message}${typed}`);
    }
    // У 409 в теле `error: 'stale'` и свежий кадр: страница рисует его.
    if (code === 200 || code === 409) return body;
    throw refused(route, code, body);
  }

  /** Просьба, у ответа на которую читают только отказ (как `manager_http.rs`). Без повторов. */
  async function ask(route, payload, ms = frameTimeoutMs) {
    let reply;
    try {
      reply = await send(route, JSON.stringify(payload), ms);
    } catch (err) {
      // Запуск после отправки неясен; по словам `timed out` страница велит проверить список.
      if (route !== OPEN_ROUTE || err.code === 'ECONNREFUSED') throw new Error(UNREACHABLE);
      throw new Error(`timed out: no reply from the manager (${err.message})`);
    }
    let body;
    try { body = JSON.parse(reply.text); } catch { /* тела не по контракту решает статус */ }
    if (reply.code !== 200) throw refused(route, reply.code, body);
    return body;
  }

  async function ccfzf(args, stdin) {
    const out = await runCcfzf(args, stdin);
    // Код 2 у `--answers` — ccfzf прежней версии, ушедший в fzf без tty.
    if (out.code === 2 && args[0] === '--answers') throw new Error('update ccfzf');
    if (out.code !== 0) throw new Error(`ccfzf exited with ${out.code ?? 'signal'}: ${String(out.stderr).trim()}`);
    try {
      return JSON.parse(out.stdout);
    } catch (err) {
      throw new Error(`bad json from ccfzf ${args[0]}: ${err.message}`);
    }
  }

  let poll = null;

  return {
    poll_now() {
      if (!poll || (poll.done && Date.now() - poll.done > POLL_TTL)) {
        const next = { done: 0 };
        next.value = ccfzf(['--state'])
          .then(state => ({ state, error: '' }), err => ({ state: null, error: err.message }))
          .finally(() => { next.done = Date.now(); });
        poll = next;
      }
      return poll.value;
    },

    async answers_frame({ id, includeSeen, entry }) {
      const query = [];
      for (const [name, value] of [['id', id], ['entry', entry]]) {
        const text = typeof value === 'string' ? value.trim() : '';
        if (text) query.push(`${name}=${encodeURIComponent(text)}`);
      }
      if (includeSeen) query.push('includeSeen=1');
      const path = query.length ? `${FRAME_ROUTE}?${query.join('&')}` : FRAME_ROUTE;
      return manager(path, undefined, frameTimeoutMs);
    },

    async answers_press({ body, resumable }) {
      // `resumable`: менеджер поднимает закрытую сессию и ждёт до 25 с.
      return manager(PRESS_ROUTE, JSON.stringify(body ?? null), resumable === true ? resumeTimeoutMs : pressTimeoutMs);
    },

    async session_answers({ id }) {
      if (!UUID_RE.test(id)) throw new Error('not a session id');
      return ccfzf(['--answers', id]);
    },

    async task_summary({ id }) {
      if (!UUID_RE.test(id)) throw new Error('not a session id');
      const out = await runClaudeWt(['task', 'summary', '--session-id', id]);
      // Отказ команды — тоже JSON (`ok: false`, код 1): страница по нему карточку не рисует.
      try {
        return JSON.parse(out.stdout);
      } catch {
        throw new Error(`claude-wt exited with ${out.code ?? 'signal'}: ${String(out.stderr).trim()}`);
      }
    },

    async list_skills({ cwd }) {
      return ccfzf(['--skills'], `${cwd}\n`);
    },

    load_config() {
      return { taskStatusShow: false, windowHost };
    },

    async new_session({ cwd, name, prompt, background, model, effort, agent }) {
      if (![cwd, name, prompt].every(v => typeof v === 'string' && v.trim())) throw new Error('cwd, name and prompt are required');
      // Codex и agy — своим действием: модель и effort у них не берутся.
      const hidden = background === true ? { background } : {};
      if (agent && agent !== 'claude') {
        if (agent !== 'codex' && agent !== 'agy') throw new Error(`unknown agent: ${agent}`);
        await ask(OPEN_ROUTE, { action: 'terminal-agent-prompt', cwd, name, prompt, agent, ...hidden }, openTimeoutMs);
        return;
      }
      // model и effort — непустые строки, годность проверяет менеджер.
      const named = Object.entries({ model, effort }).filter(([, v]) => typeof v === 'string' && v);
      await ask(OPEN_ROUTE, { action: 'terminal-prompt', cwd, name, prompt, ...Object.fromEntries(named), ...hidden }, openTimeoutMs);
    },

    async suggest_session_name({ text, head }) {
      return ccfzf(['--session-name', ...(head === true ? ['head'] : [])], String(text ?? ''));
    },

    async unread_session({ id }) {
      await ask(UNREAD_ROUTE, { id });
    },

    async focus_window({ id }) {
      const reply = await ask(FOCUS_ROUTE, { id, raiseOnly: true });
      if (reply?.ok === false) throw new Error(String(reply.reason || '').trim() || 'the manager did not raise the window');
    },

    async seen_session({ id }) {
      await manager(SEEN_ROUTE, JSON.stringify({ id }), frameTimeoutMs);
    },
  };
}

/** Команда этой машины из PATH. Снимок состояния уже под мегабайт — буфер execFile по умолчанию мал. */
const run = bin => function (args, stdin) {
  return new Promise((resolve) => {
    const child = execFile(bin, args, { maxBuffer: 64 * 1024 * 1024, timeout: 20000 }, (err, stdout, stderr) => {
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : null) : 0,
        stdout,
        stderr: stderr || (err ? err.message : ''),
      });
    });
    // ccfzf, вышедший раньше чтения stdin, не должен ронять службу.
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
  });
};

const runCcfzf = run('ccfzf');
const runClaudeWt = run('claude-wt');

module.exports = { createCommands, runCcfzf, runClaudeWt };
