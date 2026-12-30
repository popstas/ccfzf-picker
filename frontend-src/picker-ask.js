// Loaded twice: as a <script> in sessions.html and settings.html and as a module
// in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PickerAsk = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Окно быстрого ввода задачи (режим `ask`): модификаторы, пресеты, сборка
   * промпта, черновики. Всё чистое — панель и клавиши живут в sessions.html.
   */

  // Автопилот — перечёркнутый человек (вариант A, выбор Стаса 27.12). Один рисунок
  // на строку списка, меню `^K` и окно ask; сетка 16×16, без mask и id.
  const AUTOPILOT_SHAPE = '<path fill="currentColor" stroke="none" d="M5.61 2.78A3 3 0 1 1 9.82 6.99ZM2.2 14.6C2.2 11.79 3.91 9.8 6.37 9.19L11.77 14.6Z"/>'
    + '<path d="M2 2l12 12"/>';

  /** Встроенные иконки модификаторов: содержимое svg 24×24, штрихом. */
  const ICONS = {
    'create-task': '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 12l3 3 5-6"/>',
    brainstorming: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>',
    // 16 → 24: штрих 1.2 после масштаба даёт 1.8, как у соседей.
    autopilot: `<g transform="scale(1.5)" stroke-width="1.2">${AUTOPILOT_SHAPE}</g>`,
    autoclose: '<path d="M12 3v8M6.3 6.8a8 8 0 1 0 11.4 0"/>',
    background: '<path d="M3 3l18 18M10.6 6.2A9.7 9.7 0 0 1 12 6c5 0 8.5 4 9.5 6a14 14 0 0 1-3 3.7M6.5 7.7A14 14 0 0 0 2.5 12c1 2 4.5 6 9.5 6 1.5 0 2.8-.3 4-.9"/>',
    answer: '<path d="M21 5H3v11h4v4l5-4h9z"/>',
  };

  function modifier(name, text, key, extra) {
    return {
      name, text, key, on: false, projects: null, turnsOff: [], background: false, answer: false,
      icon: name, ...extra,
    };
  }

  // Таблица «Модификаторы» дизайна. create-task ограничен проектами: скилл
  // лежит только в вольтах, в репозиториях такой команды нет.
  const DEFAULT_MODIFIERS = [
    modifier('create-task', '/create-task', 'Alt+1', { on: true, projects: ['home', 'ExpertizeMe'] }),
    modifier('brainstorming', '/brainstorming', 'Alt+2'),
    modifier('autopilot', '/head-session autopilot', 'Alt+3', { on: true }),
    // `alone` — строка вместо `text`, когда его команду больше никто не зовёт; '' — ничего.
    modifier('autoclose', '/head-session autoclose', 'Alt+4', { on: true, alone: '/session-close autoclose' }),
    // Команды нет: кнопка прячет сессию и просит открыть Answer на первом ответе.
    modifier('answer', '', 'Alt+6', { background: true, answer: true }),
  ];

  // Alt+P занят сменой проекта, Alt+A — сменой агента.
  const KEY_PATTERN = /^alt\+([b-oq-z0-9])$/i;

  const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

  /** Пресет: кнопки, шаблон промпта, модель и effort одним нажатием. */
  function builtinPreset(name, key, toggles, extra) {
    return { name, key, toggles, prompt: '', model: '', effort: '', projects: null, ...extra };
  }

  // Таблица «Пресеты» дизайна. new-task ограничен проектами, как create-task:
  // без скилла задача ушла бы на Sonnet обычной работой.
  const DEFAULT_PRESETS = [
    builtinPreset('quick', 'Ctrl+O', ['autoclose', 'answer']),
    builtinPreset('router', 'Ctrl+R', ['answer'], { prompt: '/router-sessions <text>', model: 'opus', effort: 'low' }),
    builtinPreset('new-task', 'Ctrl+N', ['create-task', 'autoclose'],
      { model: 'sonnet', effort: 'medium', projects: ['home', 'ExpertizeMe'] }),
    builtinPreset('full', 'Ctrl+F', ['create-task', 'brainstorming', 'autopilot', 'autoclose']),
    builtinPreset('default', 'Ctrl+D', 'default'),
  ];

  // Ctrl+A/C/V/X/Y/Z — правка текста в поле.
  const PRESET_KEY_PATTERN = /^ctrl\+([bd-uw])$/i;

  const isText = value => typeof value === 'string' && value.trim() !== '';
  const isList = value => Array.isArray(value) && value.every(isText);

  /**
   * `ask.modifiers` из config.yaml. Нет ключа — встроенный список; пустой
   * список — без модификаторов. Кривая запись выбрасывается с причиной в
   * `problems`, остальные работают.
   */
  function normalizeModifiers(raw) {
    if (raw === undefined || raw === null) return { modifiers: DEFAULT_MODIFIERS, problems: [] };
    if (!Array.isArray(raw)) {
      return { modifiers: DEFAULT_MODIFIERS, problems: ['ask.modifiers is not a list, using the built-in one'] };
    }
    const modifiers = [];
    const problems = [];
    const names = new Set();
    const keys = new Set();
    raw.forEach((item, i) => {
      const src = item && typeof item === 'object' ? item : {};
      const name = isText(src.name) ? src.name.trim() : '';
      const drop = why => problems.push(`ask.modifiers ${name || `#${i + 1}`}: ${why}`);
      if (!name || (!isText(src.text) && src.answer !== true)) return drop('needs both name and text');
      if (names.has(name)) return drop('this name is already taken');
      const key = isText(src.key) ? src.key.trim() : '';
      const code = key.toLowerCase();
      if (key && !KEY_PATTERN.test(key)) return drop(`key ${key} must be Alt+<letter or digit>, not Alt+A or Alt+P`);
      if (key && keys.has(code)) return drop(`key ${key} is already taken`);
      for (const field of ['projects', 'turnsOff']) {
        if (src[field] !== undefined && src[field] !== null && !isList(src[field])) {
          return drop(`${field} must be a list of names`);
        }
      }
      const alone = src.alone ?? undefined;
      if (alone !== undefined && typeof alone !== 'string') return drop('alone must be a string');
      names.add(name);
      if (key) keys.add(code);
      modifiers.push({
        name,
        text: isText(src.text) ? src.text.trim() : '',
        key,
        on: src.on === true,
        projects: src.projects ? src.projects.map(p => p.trim()) : null,
        turnsOff: (src.turnsOff || []).map(n => n.trim()),
        background: src.background === true,
        answer: src.answer === true,
        ...(alone === undefined ? {} : { alone: alone.trim() }),
        icon: Object.prototype.hasOwnProperty.call(ICONS, src.icon) ? src.icon : '',
      });
    });
    return { modifiers, problems };
  }

  /**
   * `ask.presets` из config.yaml, по тем же правилам, что `ask.modifiers`.
   * `validModel` — проверка имени модели, она у конфига.
   */
  function normalizePresets(raw, validModel) {
    if (raw === undefined || raw === null) return { presets: DEFAULT_PRESETS, problems: [] };
    if (!Array.isArray(raw)) {
      return { presets: DEFAULT_PRESETS, problems: ['ask.presets is not a list, using the built-in one'] };
    }
    const presets = [];
    const problems = [];
    const names = new Set();
    const keys = new Set();
    raw.forEach((item, i) => {
      const src = item && typeof item === 'object' ? item : {};
      const name = isText(src.name) ? src.name.trim() : '';
      const drop = why => problems.push(`ask.presets ${name || `#${i + 1}`}: ${why}`);
      if (!name) return drop('needs a name');
      if (names.has(name)) return drop('this name is already taken');
      const key = isText(src.key) ? src.key.trim() : '';
      const code = key.toLowerCase();
      if (key && !PRESET_KEY_PATTERN.test(key)) return drop(`key ${key} must be Ctrl+<letter>, not Ctrl+A/C/V/X/Y/Z`);
      if (key && keys.has(code)) return drop(`key ${key} is already taken`);
      const toggles = src.toggles ?? [];
      if (toggles !== 'default' && !isList(toggles)) return drop('toggles must be a list of names or "default"');
      const prompt = src.prompt ?? '';
      if (prompt !== '' && !(typeof prompt === 'string' && prompt.includes('<text>'))) {
        return drop('prompt must contain <text>');
      }
      const model = src.model ?? '';
      if (String(model).trim() !== '' && !validModel(model)) return drop(`${model} is not a model name`);
      const effort = String(src.effort ?? '').trim();
      if (effort && !EFFORTS.includes(effort)) return drop(`effort must be one of ${EFFORTS.join(', ')}`);
      const projects = src.projects ?? null;
      if (projects !== null && !isList(projects)) return drop('projects must be a list of names');
      names.add(name);
      if (key) keys.add(code);
      presets.push({
        name,
        key,
        toggles: toggles === 'default' ? toggles : toggles.map(t => t.trim()),
        prompt: prompt.trim(),
        model: String(model).trim(),
        effort,
        projects: projects && projects.map(p => p.trim()),
      });
    });
    return { presets, problems };
  }

  /** Показанное в проекте: `projects` — полный cwd или имя каталога. */
  function inProject(items, cwd) {
    const path = String(cwd || '').replace(/\/+$/, '');
    const base = path.split('/').pop();
    return items.filter(item => !item.projects || item.projects.some(p => p === path || p === base));
  }

  const visibleModifiers = (modifiers, cwd) => inProject(modifiers, cwd);
  const visiblePresets = (presets, cwd) => inProject(presets, cwd);

  function defaultsOn(modifiers) {
    return Object.fromEntries(modifiers.map(m => [m.name, m.on]));
  }

  /** `turnsOff` срабатывает только при включении; руками выключенное включается обратно. */
  function toggle(modifiers, on, name) {
    const next = { ...on, [name]: !on[name] };
    if (next[name]) {
      for (const other of modifiers.find(m => m.name === name)?.turnsOff || []) next[other] = false;
    }
    return next;
  }

  /**
   * Кнопки пресета; `turnsOff` тут не действует. Флаг есть только у переданных
   * модификаторов: кнопку, которой в проекте или на телефоне нет, пресет не включает.
   */
  function presetOn(modifiers, preset) {
    if (preset.toggles === 'default') return defaultsOn(modifiers);
    return Object.fromEntries(modifiers.map(m => [m.name, preset.toggles.includes(m.name)]));
  }

  /** Пресет по `e.code` клавиши `Ctrl+<буква>`. */
  function presetByCode(presets, code) {
    return presets.find(p => {
      const found = PRESET_KEY_PATTERN.exec(p.key || '');
      return found && code === `Key${found[1].toUpperCase()}`;
    }) || null;
  }

  /**
   * Текст задачи (в шаблоне пресета — на месте `<text>`), под ним команды
   * включённых модификаторов — по строке на команду, в порядке списка; одна
   * команда с разными аргументами склеивается.
   * Текст первым намеренно: команда в начале забирает в аргументы всё
   * сообщение, и команды под ней не срабатывают.
   * Команду «зовёт» включённый модификатор без `alone` или строка задачи, что с
   * неё начинается; иначе вместо `text` модификатора с `alone` идёт `alone`.
   * `background` — слово для Claude head. Скрытый старт окна задаётся отдельно для всех агентов.
   * `sign` — чем агент зовёт скилл (`skillSign` в vendors.js): знак меняется у
   * команд кнопок и шаблона пресета, набранное человеком не трогается. `names` —
   * так же про имена (`skillNames`).
   */
  function buildPrompt(text, modifiers, on, { prompt = '', background = false, sign = '/', names = {} } = {}) {
    const lines = [];
    const commands = new Map();
    const typed = String(text || '').trim();
    // Функцией: в строке замены `$&` и подобное из текста подставились бы.
    const filled = template => template.replaceAll('<text>', () => typed);
    // Знак — только у команды в начале строки шаблона; `/srv/x` — путь.
    const signed = template => template.replace(/^\/([^\s/]+)(?=\s|$)/gm, (_, name) => sign + (names[name] || name));
    const task = prompt ? filled(prompt) : typed;
    const active = modifiers.filter(m => on[m.name] && m.text);
    // Невидимый модификатор: сам head-session не зовёт.
    if (background) active.push({ text: '/head-session background', alone: '' });
    const head = line => line.split(/\s+/)[0];
    // Набранное у codex — с его знаком (`$head-session`), а команды кнопок ещё с `/`.
    const slashed = word => (word.startsWith(sign) ? `/${word.slice(sign.length)}` : word);
    const called = new Set([...active.filter(m => m.alone === undefined).map(m => m.text), ...task.split('\n')]
      .map(line => slashed(head(line))));
    for (const m of active) {
      const add = m.alone === undefined || called.has(head(m.text)) ? m.text : m.alone;
      if (!add) continue;
      if (!add.startsWith('/') || add.includes('\n')) {
        lines.push({ text: add });
        continue;
      }
      const [command, ...args] = add.split(/\s+/);
      if (!commands.has(command)) {
        const line = { command, args: [] };
        commands.set(command, line);
        lines.push(line);
      }
      const line = commands.get(command);
      const joined = args.join(' ');
      if (joined && !line.args.includes(joined)) line.args.push(joined);
    }
    // Команды здесь ещё с `/`: по ним выше решался `alone`.
    const tail = signed(lines.map(l => l.text || [l.command, ...l.args].join(' ')).join('\n'));
    return [prompt ? filled(signed(prompt)) : typed, tail].filter(Boolean).join('\n\n');
  }

  /** Отказ Ctrl+Enter у codex и agy. */
  const MODEL_REFUSAL = 'Model choice is for Claude only';

  /**
   * Имя сессии codex и agy по имени каталога: менеджер пускает в командную
   * строку только буквы, цифры, `-_.└` (`sessionNameProblem`), прочее — `-`.
   * Ничего не осталось — `fallback`; пустое имя так и остаётся пустым. Длина —
   * 76: шина ccfzf режет имя на 80, а пикер ждёт сессию по имени с запасом на `-2`.
   */
  function agentSessionName(base, fallback) {
    const name = String(base || '').normalize('NFC');
    if (!name) return '';
    return name.replace(/[^\p{L}\p{N}_.└]+/gu, '-').replace(/^-+/, '').slice(0, 76).replace(/-+$/, '') || fallback;
  }

  function isBackground(modifiers, on) {
    return modifiers.some(m => m.background && on[m.name]);
  }

  /** Открыть ли Answer на первом ответе этой сессии (`new_session`). */
  function opensAnswer(modifiers, on) {
    return modifiers.some(m => m.answer && on[m.name]);
  }

  function modifierByCode(modifiers, code) {
    return modifiers.find(m => {
      const found = KEY_PATTERN.exec(m.key || '');
      if (!found) return false;
      const key = found[1].toUpperCase();
      return code === (/\d/.test(key) ? `Digit${key}` : `Key${key}`);
    }) || null;
  }

  const flags = raw => Object.fromEntries(
    Object.entries(raw && typeof raw === 'object' ? raw : {}).filter(([, v]) => typeof v === 'boolean'));

  /** Ключ `preset` черновика и запущенного — только с именем. */
  const presetOf = preset => (isText(preset) ? { preset } : {});

  /** Черновики из ui.json: `{cwd: {text, on, preset?}}`, пустой текст — не черновик. */
  function normalizeDrafts(raw) {
    const out = {};
    for (const [cwd, draft] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
      if (draft && isText(draft.text)) {
        out[cwd] = { text: draft.text, on: flags(draft.on), ...presetOf(draft.preset) };
      }
    }
    return out;
  }

  function clearDraft(drafts, cwd) {
    const out = { ...drafts };
    delete out[cwd];
    return out;
  }

  function setDraft(drafts, cwd, { text, on, preset }) {
    return isText(text)
      ? { ...drafts, [cwd]: { text, on: { ...on }, ...presetOf(preset) } }
      : clearDraft(drafts, cwd);
  }

  /** Перенос черновика в другой проект; у того свой — не трогаем ничего. */
  function moveDraft(drafts, from, to) {
    if (!drafts[from] || drafts[to]) return drafts;
    return { ...clearDraft(drafts, from), [to]: drafts[from] };
  }

  /** Отправленные, но ещё не появившиеся в списке задачи из ui.json. */
  function normalizePending(raw) {
    return (Array.isArray(raw) ? raw : [])
      .filter(p => p && isText(p.name) && isText(p.cwd) && isText(p.text) && Number.isFinite(p.at))
      .map(p => ({ name: p.name, cwd: p.cwd, text: p.text, on: flags(p.on), ...presetOf(p.preset), ...agentOf(p.agent), at: p.at }));
  }

  /** Агент отправленной задачи; у Claude и у чужого слова поля нет. */
  const agentOf = agent => (agent === 'codex' || agent === 'agy' ? { agent } : {});

  const PENDING_TIMEOUT_MS = 60000;

  /**
   * Имя появилось в списке — задача дошла, забываем. Старше минуты и имени нет —
   * возвращаем текст (по одному), чтобы он не пропал.
   */
  function takePending(pending, sessionNames, now) {
    const names = new Set(sessionNames);
    const rest = pending.filter(p => !names.has(p.name));
    const i = rest.findIndex(p => now - p.at > PENDING_TIMEOUT_MS);
    if (i < 0) return { pending: rest, returned: null };
    const [{ cwd, text, on, preset, agent }] = rest.splice(i, 1);
    return { pending: rest, returned: { cwd, text, on, ...presetOf(preset), ...agentOf(agent) } };
  }

  /** Слово со знаком в начале, в конце которого стоит курсор, или null. */
  function wordAt(pattern, text, caret) {
    const found = pattern.exec(text.slice(0, caret));
    if (!found || /^\S/.test(text.slice(caret))) return null;
    return { start: caret - found[1].length - 1, query: found[1] };
  }

  /** Слово `/…` под курсором. Путь (`/srv/x`) — не команда. */
  const commandAt = (text, caret) => wordAt(/(?:^|\s)\/([^\s/]*)$/, text, caret);

  /** Слово `@…` под курсором. Почта (`a@b`) и путь (`@src/x`) — не имя сессии. */
  const mentionAt = (text, caret) => wordAt(/(?:^|\s)@([^\s@/]*)$/, text, caret);

  // Лениво: в settings.html picker-filter не подключён, а здесь он нужен только окну ask.
  const filterApi = () => (typeof module === 'object' && module.exports
    ? require('./picker-filter') : globalThis.PickerFilter);

  /** Набранное целиком, потом имена с этого начала, потом с вхождением, потом совпал только `textOf`; внутри групп — порядок на входе. */
  function matchByName(items, query, textOf = () => '') {
    const { swapLayout } = filterApi();
    const q = query.toLowerCase();
    const queries = [q, swapLayout(q)].filter((v, i) => i === 0 || v);
    const rank = item => {
      const low = item.name.toLowerCase();
      if (queries.includes(low)) return 0;
      if (queries.some(v => low.startsWith(v))) return 1;
      if (queries.some(v => low.includes(v))) return 2;
      const text = textOf(item).toLowerCase();
      return queries.some(v => text.includes(v)) ? 3 : 4;
    };
    return items.filter(i => rank(i) < 4).sort((a, b) => rank(a) - rank(b));
  }

  /** Команды под `/`: по имени, порядок ccfzf. */
  const matchCommands = (skills, query) => matchByName(skills, query);

  /**
   * Логины под `@`: по логину и имени человека, порядок файла. Задачи (элементы
   * с `insert`) — только по тексту: в `description` у них раздел, не имя.
   */
  const matchNames = (items, query) => matchByName(items, query, i => (i.insert ? '' : i.description || ''));

  /**
   * Свои списки `@` (логины, задачи): по последней `/команде` перед `start`.
   * Команда — имя из `skills` или из `after` списка в начале строки или после
   * пробела, так что `/tmp` не она. `after` нужен сам по себе: в подпапке
   * вольта ccfzf его скиллов не видит, а задачи отдаёт. `sign` — знак скилла
   * агента: у codex команда — и `$имя`.
   */
  function mentionItems(mentions, skills, text, start, sign = '/') {
    const known = new Set([...(skills || []).map(s => s.name), ...(mentions || []).flatMap(m => m.after)]);
    const marked = sign === '$' ? /(?:^|\s)[/$]([^\s/$]+)(?=\s|$)/g : /(?:^|\s)\/([^\s/]+)(?=\s|$)/g;
    const command = [...text.slice(0, start).matchAll(marked)]
      .map(m => m[1]).filter(name => known.has(name)).pop();
    // Повтор логина в двух записях дал бы две строки с одним ключом, и стрелки застревали бы.
    const seen = new Set();
    return (mentions || []).filter(m => m.after.includes(command)).flatMap(m => m.items)
      .filter(({ name }) => !seen.has(name.toLowerCase()) && seen.add(name.toLowerCase()));
  }

  /**
   * Сессии под `@`, по имени и тексту задачи. Имя, набранное целиком, потом
   * имена с этого начала, потом с вхождением, потом совпала только задача;
   * внутри групп head без родителя, обычные, дети, дальше порядок на входе.
   * Несколько карточек одной сессии (по окну на каждую) — одна строка.
   */
  function matchMentions(sessions, query) {
    const { matchesText, swapLayout } = filterApi();
    const q = query.toLowerCase();
    const queries = [q, swapLayout(q)].filter((v, i) => i === 0 || v);
    const rank = s => {
      const low = s.title.toLowerCase();
      const name = queries.includes(low) ? 0
        : queries.some(v => low.startsWith(v)) ? 1
          : queries.some(v => matchesText(s.label, v)) ? 2 : 3;
      return name * 3 + (s.headId ? 2 : s.leaf === true ? 1 : 0);
    };
    const seen = new Set();
    return sessions.filter(s => {
      if (!s.title || seen.has(s.id)) return false;
      const hay = `${s.label} ${s.task?.text || ''}`;
      if (!queries.some(v => matchesText(hay, v))) return false;
      seen.add(s.id);
      return true;
    }).sort((a, b) => rank(a) - rank(b));
  }

  /** `/имя ` (или `@имя `) вместо набранного от `start` до курсора. */
  function insertCommand(text, caret, start, name, sign = '/') {
    const head = `${text.slice(0, start)}${sign}${name}`;
    const rest = text.slice(caret);
    return { text: head + (/^[ \t]/.test(rest) ? rest : ` ${rest}`), caret: head.length + 1 };
  }

  return {
    commandAt, mentionAt, matchCommands, matchMentions, mentionItems, matchNames, insertCommand,
    AUTOPILOT_SHAPE, ICONS, DEFAULT_MODIFIERS, normalizeModifiers, visibleModifiers, defaultsOn, toggle, buildPrompt,
    EFFORTS, DEFAULT_PRESETS, normalizePresets, visiblePresets, presetOn, presetByCode,
    isBackground, opensAnswer, modifierByCode, agentSessionName, MODEL_REFUSAL, normalizeDrafts, setDraft, clearDraft, moveDraft, normalizePending,
    takePending,
  };
});
