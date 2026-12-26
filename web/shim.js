// Замена window.__TAURI__ для страницы пикера в браузере телефона: роль окна —
// из `data-role` своего тега, часть команд — на месте, остальные уходят службе (`server.js`).
// Исполняется раньше всех скриптов страницы.
(function () {
  const MAY_BE_TYPED = 'the answer may still be in the input box, check the session window';
  const POLL_MS = 5000;
  const ROLE = document.currentScript?.dataset.role || 'answers';

  // Режим ответов страница включает только на Windows (`answersHere`).
  Object.defineProperty(navigator, 'platform', { get: () => 'Win32', configurable: true });

  const handlers = {};
  const listen = (name, handler) => {
    (handlers[name] ||= []).push(handler);
    return Promise.resolve(() => {});
  };
  const emit = (name, payload) => { for (const handler of handlers[name] || []) handler({ payload }); };

  const read = (key) => {
    try { return JSON.parse(localStorage.getItem(`answer.${key}`)) || {}; } catch { return {}; }
  };
  const write = (key, value) => { localStorage.setItem(`answer.${key}`, JSON.stringify(value)); };

  /** Экран вместо погашенного окна: прятаться странице некуда. */
  let done = null;
  const showDone = (on) => { if (done) done.hidden = !on; };
  function reopen() {
    showDone(false);
    emit('answers-open', {});
  }

  const local = {
    load_ui: () => read('ui'),
    save_ui: ({ ui }) => write('ui', { ...read('ui'), ...ui }),
    load_seen: () => read('seen'),
    save_seen: ({ seen }) => write('seen', seen),
    load_snooze: () => ({}),
    copy_to_clipboard: ({ text }) => navigator.clipboard.writeText(text),
    open_url: ({ url }) => {
      if (!/^https?:\/\//i.test(url)) throw 'only web links open on the phone';
      window.open(url, '_blank', 'noopener');
    },
    hide_picker: () => {
      showDone(true);
      // Как Rust: событие приходит после того, как вызвавший доделал своё.
      setTimeout(() => emit('picker-hidden'), 0);
    },
  };
  // Окно, журнал, звонок, значки, usage — на телефоне их нет.
  for (const cmd of [
    'app_version', 'set_picker_size', 'resize_picker', 'set_ask_height', 'set_picker_selection', 'set_pin',
    'page_log', 'wezterm_bell', 'set_wezterm_bell', 'window_icons', 'window_background', 'action_icons',
    'editor_info', 'obsidian_vaults', 'claude_usage', 'project_hotkeys_taken', 'cache_warn_send',
    'taskbar_hide_send', 'save_snooze',
  ]) local[cmd] = () => {};

  /** Отказ — строкой, как у Tauri: страница показывает `String(e)`. */
  async function remote(cmd, args) {
    let res;
    let reply;
    try {
      res = await fetch('api/invoke', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ cmd, args }),
        // Зависший запрос держал бы отправку занятой навсегда.
        signal: AbortSignal.timeout(30000),
      });
      if (res.ok) reply = await res.json();
    } catch { /* обрыв сети или не JSON — разбирается ниже */ }
    if (res?.status === 401) {
      location.assign('login');
      throw 'signed out - open the sign-in link';
    }
    if (res && res.status < 500 && !res.ok) throw `the server refused the request: ${res.status}`;
    if (!reply) {
      // Служба могла успеть передать отправку менеджеру — повторять нельзя.
      if (cmd === 'new_session_mqtt') throw 'timed out: the server is not reachable';
      throw cmd === 'answers_press' ? `the server is not reachable - ${MAY_BE_TYPED}` : 'the server is not reachable';
    }
    if (!reply.ok) throw reply.error;
    return reply.value;
  }

  // Конфиг не дошёл (нет сети на старте): без имени машины менеджера задачу не запустить.
  let configLost = false;

  async function invoke(cmd, args = {}) {
    if (Object.hasOwn(local, cmd)) return local[cmd](args);
    // Отказ опроса — это состояние с причиной, как у поллера: иначе start() не дошёл бы до кадра.
    if (cmd === 'poll_now') {
      const reply = await remote(cmd, args).catch(e => ({ state: null, error: String(e) }));
      if (configLost && reply.state) {
        configLost = false;
        setTimeout(() => emit('config-changed'), 0);
      }
      return reply;
    }
    if (cmd === 'load_config') {
      return remote(cmd, args).catch(() => {
        configLost = true;
        return { taskStatusShow: false };
      });
    }
    return remote(cmd, args);
  }

  window.__TAURI__ = {
    core: { invoke },
    // Соседних окон нет: общим событиям слушать некого.
    event: { emit: () => Promise.resolve(), listen },
    webviewWindow: { getCurrentWebviewWindow: () => ({ label: ROLE, listen }) },
    window: { getCurrentWindow: () => ({ isVisible: () => Promise.resolve(true) }) },
  };

  let polling = false;
  function poll() {
    if (polling || document.visibilityState !== 'visible') return;
    polling = true;
    invoke('poll_now').then(state => emit('state', state)).finally(() => { polling = false; });
  }
  setInterval(poll, POLL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    poll();
    // Приложение могли свернуть на час: кадр заново, если человек не набирает ответ.
    if (!['ans-reply', 'ans-box'].some(id => document.getElementById(id)?.hidden === false)) reopen();
  });

  document.addEventListener('DOMContentLoaded', () => {
    document.body.classList.add('phone');
    done = document.createElement('div');
    done.id = 'phone-done';
    done.hidden = true;
    done.innerHTML = '<p>Nothing is waiting</p><button type="button">Refresh</button>';
    done.querySelector('button').addEventListener('click', reopen);
    document.body.append(done);
  });
})();
