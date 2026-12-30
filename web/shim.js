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
    // Страница подписалась — ей можно отдать то, что пришло в адресе.
    if (name === 'answers-open') setTimeout(openPicked);
    return Promise.resolve(() => {});
  };
  const emit = (name, payload) => { for (const handler of handlers[name] || []) handler({ payload }); };

  const read = (key) => {
    try { return JSON.parse(localStorage.getItem(`answer.${key}`)) || {}; } catch { return {}; }
  };
  const write = (key, value) => { localStorage.setItem(`answer.${key}`, JSON.stringify(value)); };

  /** Экран вместо погашенного окна: прятаться странице некуда. */
  let done = null;
  let action = () => {};
  const hideScreen = () => { if (done) done.hidden = true; };
  function showScreen(text, label, onClick) {
    if (!done) return;
    done.querySelector('p').textContent = text;
    done.querySelector('button').textContent = label;
    action = onClick;
    done.hidden = false;
  }
  function reopen() {
    hideScreen();
    emit('answers-open', {});
  }

  // Ask: проект — из `#cwd=` адреса, иначе последний, иначе первый из списка.
  const LAST_CWD = 'answer.askCwd';
  window.rememberAskProject = cwd => localStorage.setItem(LAST_CWD, cwd);
  /** Что назвала ссылка (`#id=`, `#cwd=`): читается раз — после перезапуска вкладки решает память. */
  function fromHash(name) {
    const value = new URLSearchParams(location.hash.slice(1)).get(name);
    if (value !== null) history.replaceState(null, '', location.pathname);
    return value;
  }
  let hashCwd = ROLE === 'ask' ? fromHash('cwd') : null;
  let asked = false;
  /** Один раз после ответа опроса; пока страница не подписалась, ждём следующего. */
  function firstAsk({ state, error }) {
    if (asked || !handlers['picker-ask']) return;
    const cwd = hashCwd || localStorage.getItem(LAST_CWD) || state?.projects?.find(p => p?.path)?.path;
    if (!cwd) {
      showScreen(error || 'No projects', 'Refresh', () => { hideScreen(); poll(); });
      return;
    }
    asked = true;
    openAsk(cwd);
  }
  function openAsk(cwd) {
    hideScreen();
    emit('picker-ask', { cwd });
  }
  /** Имя только что запущенной задачи — для экрана `Started`. */
  let started = '';
  function newTask() {
    openAsk(localStorage.getItem(LAST_CWD));
  }

  // Answer по ссылке из Picker: `#id=` сессии; не UUID — первая ждущая.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let pickedAt = 0;
  function openPicked() {
    // До подписки страницы адрес не трогать: событие ушло бы в пустоту.
    const id = ROLE === 'answers' && handlers['answers-open'] ? fromHash('id') : null;
    if (id === null) return;
    pickedAt = Date.now();
    hideScreen();
    emit('answers-open', UUID.test(id) ? { id } : {});
  }
  // Уже открытое приложение получает ссылку сменой фрагмента, без перезагрузки.
  window.addEventListener('hashchange', () => {
    openPicked();
    const cwd = ROLE === 'ask' ? fromHash('cwd') : null;
    if (!cwd) return;
    if (!asked) { hashCwd = cwd; return; }
    started = '';
    openAsk(cwd);
  });

  /** Ссылка с `target=_blank`: так Android отдаёт её установленному приложению. */
  function follow(href) {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.click();
  }
  const link = (path, name, value) => follow(value ? `${path}#${name}=${encodeURIComponent(value)}` : path);

  // Карта отметок общая с соседними приложениями: пишется только то, что эта страница изменила сама.
  let ownSeen = {};

  const local = {
    open_answers: ({ id }) => link('/answer/', 'id', id),
    open_ask: ({ cwd }) => link('/ask/', 'cwd', cwd),
    load_ui: () => read('ui'),
    save_ui: ({ ui }) => write('ui', { ...read('ui'), ...ui }),
    load_seen: () => ({ ...(ownSeen = read('seen')) }),
    save_seen: ({ seen }) => {
      const all = read('seen');
      for (const id of new Set([...Object.keys(ownSeen), ...Object.keys(seen)])) {
        if (seen[id] === ownSeen[id]) continue;
        if (id in seen) all[id] = seen[id];
        else delete all[id];
      }
      ownSeen = { ...seen };
      write('seen', all);
    },
    load_snooze: () => ({}),
    load_auto_extend: () => ({}),
    copy_to_clipboard: ({ text }) => navigator.clipboard.writeText(text),
    open_url: ({ url }) => {
      if (!/^https?:\/\//i.test(url)) throw 'only web links open on the phone';
      window.open(url, '_blank', 'noopener');
    },
    hide_picker: () => {
      // Списку прятаться некуда и незачем.
      if (ROLE === 'picker') return;
      if (ROLE === 'ask') {
        // Без запуска (Esc приставной клавиатуры) прятаться некуда: поле остаётся.
        if (!started) return;
        showScreen(`Started ${started}`, 'New task', newTask);
        started = '';
      } else showScreen('Nothing is waiting', 'Refresh', reopen);
      // Как Rust: событие приходит после того, как вызвавший доделал своё.
      setTimeout(() => emit('picker-hidden'), 0);
    },
  };
  // Окно, журнал, звонок, значки, usage — на телефоне их нет.
  for (const cmd of [
    'app_version', 'set_picker_size', 'resize_picker', 'set_ask_height', 'set_picker_selection', 'set_pin',
    'page_log', 'wezterm_bell', 'set_wezterm_bell', 'window_icons', 'window_background', 'action_icons',
    'editor_info', 'obsidian_vaults', 'claude_usage', 'project_hotkeys_taken', 'cache_warn_send',
    'taskbar_hide_send', 'save_snooze', 'save_auto_extend', 'page_ready',
    // Учёт фич на телефоне не ведётся.
    'feature_used',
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
        // Отправке `resumable` служба сама даёт 30 с — страница ждёт чуть дольше неё.
        signal: AbortSignal.timeout(args?.resumable ? 35000 : 30000),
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
      if (cmd === 'new_session') throw 'timed out: the server is not reachable';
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
      // Таймером, а не сразу: страница должна сначала разобрать этот ответ.
      if (ROLE === 'ask') setTimeout(firstAsk, 0, reply);
      return reply;
    }
    if (cmd === 'load_config') {
      // Answer имени машины менеджера не получает: с ним клик по имени поднимал бы окно
      // на PC, а «разрешить» печатало бы в чужую сессию.
      return remote(cmd, args).then(
        config => (ROLE === 'answers' ? { ...config, windowHost: '' } : config),
        () => {
          configLost = true;
          return { taskStatusShow: false };
        });
    }
    if (cmd === 'new_session') return remote(cmd, args).then((value) => { started = args.name; return value; });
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
    invoke('poll_now').then(state => emit(`state-${ROLE}`, state)).finally(() => { polling = false; });
  }
  setInterval(poll, POLL_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    poll();
    // Ask возвращается как был: набранное и экран `Started` не трогаются.
    if (ROLE !== 'answers') return;
    // Приложение могли свернуть на час: кадр заново, если человек не набирает ответ.
    // Только что выбранную в Picker сессию «первой ждущей» не перебивать.
    if (Date.now() - pickedAt > 2000 && !['ans-reply', 'ans-box'].some(id => document.getElementById(id)?.hidden === false)) reopen();
  });

  document.addEventListener('DOMContentLoaded', () => {
    document.body.classList.add('phone');
    if (ROLE === 'picker') document.body.classList.add('picker');
    done = document.createElement('div');
    done.id = 'phone-done';
    done.hidden = true;
    done.innerHTML = '<p></p><button type="button"></button>';
    done.querySelector('button').addEventListener('click', () => action());
    document.body.append(done);
  });
})();
