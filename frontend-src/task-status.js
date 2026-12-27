/**
 * Строка статуса задачи под шапкой окна Answer. Чистые функции: команду
 * `claude-wt task status` зовёт и помнит ответы sessions.html. Форма ответа —
 * docs/claude-wt.md в ccfzf.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TaskStatus = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const { turnClass } = typeof module === 'object' && module.exports
    ? require('./turn-colors')
    : globalThis.TurnColors;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);

  /**
   * Что `Close task` отправляет сессии: обычным текстом, а не `/close-task` —
   * команду с `/` менеджер у codex и agy не принимает. Название задачи из файла
   * вольта: переводы строк и управляющие знаки в отправку не идут. С
   * `vaultPath` правила называются файлом: у сессии вне вольта скилла нет.
   */
  function closeTaskText(task) {
    const line = s => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
    const vault = line(task?.vault);
    const title = line(task?.title);
    const path = line(task?.vaultPath);
    return path
      ? `Закрой задачу в tasks.md вольта ${vault}: ${title}. Правила - ${path}/skills/close-task/SKILL.md, прочитай и выполни их.`
      : `Закрой задачу в tasks.md вольта ${vault} (скилл close-task): ${title}`;
  }

  const hasQuestions = f => f?.kind === 'choices' || f?.kind === 'dialog';

  /** Весь текст сообщения кадра: его читает модель и по нему помнят ответ. */
  function messageText(frame) {
    const f = frame || {};
    const options = (list, key) => (list || []).map(o => `${o[key]}${key === 'n' ? '.' : ')'} ${o.text ?? ''}`);
    let parts = [];
    if (f.kind === 'review') parts = [f.text];
    else if (f.kind === 'choices') {
      parts = [f.message, ...(f.questions || []).flatMap(q => [`${q.n}. ${q.text ?? ''}`, ...options(q.options, 'letter')])];
    } else if (f.kind === 'dialog') parts = [f.message, f.dialog?.question, ...options(f.dialog?.options, 'n')];
    return parts.filter(Boolean).join('\n').trim();
  }

  /** Можно ли определять и менять статус по этому кадру: не по прошлым ответам и не у закрытой. */
  function canDetect(frame) {
    const h = frame?.history;
    return !!messageText(frame) && !frame.readOnly && !frame.resumable && h?.kind !== 'log' && !h?.next;
  }

  /** stdin команды; `questions` у `auto` — машина сессий сама решает, спрашивать ли модель. */
  function requestBody(frame, mode, name) {
    return JSON.stringify({ text: messageText(frame), name, questions: mode === 'auto' ? hasQuestions(frame) : undefined });
  }

  /** Что делать при открытии кадра: `auto` (определить по настройкам машины), `read` или ничего. */
  function autoMode(frame, config) {
    // Без текста команда отказывает разбором аргументов — тогда и строки нет.
    if (!config?.taskStatusShow || !messageText(frame)) return null;
    return config.taskStatusAuto && canDetect(frame) && frame.state !== 'active' ? 'auto' : 'read';
  }

  const same = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();
  const differs = view => !!view?.detected && !same(view.detected.name, view.task?.status?.name);
  // `null` — статус вопросам, поставленный без модели: уверенности у него нет, порог не про него.
  const sure = (view, min) => view.detected.confidence == null || view.detected.confidence >= min;

  /** `t` (и `Save t`): записать показанный определённый статус или определить заново. */
  function keyAction(view, min) {
    return view?.ok && view.task && differs(view) && view.detected.turn !== 'done' && sure(view, min) ? 'save' : 'detect';
  }

  const conf = p => (typeof p === 'number' ? `<span class="ts-conf">${p.toFixed(2)}</span>` : '');
  const note = s => (s ? `<span class="ts-note" title="${esc(s)}">${esc(s)}</span>` : '');
  const button = (act, label, name) =>
    `<button type="button" class="ts-btn" data-act="${act}"${name == null ? '' : ` data-name="${esc(name)}"`}>${label}</button>`;
  /** Цвет статуса — его ответственного; без статуса серый. */
  const colorClass = s => turnClass(s?.turn, s?.color);
  /** Название статуса `s` (`{name, turn, color}`) его цветом; `act` делает его кнопкой. */
  const status = (s, act, extra = '') => (act
    ? `<button type="button" class="ts-name ${colorClass(s)}" data-act="${act}" data-name="${esc(s.name)}">${esc(s.name)}${extra}</button>`
    : `<span class="ts-name ${colorClass(s)}">${esc(s.name)}${extra}</span>`);

  const row = (s, left, title, right = '') => `<div class="ans-status ${colorClass(s)}">${left}`
    + `<span class="ts-title" title="${esc(title || '')}">${esc(title || '')}</span>`
    + `${right && `<span class="ts-acts">${right}</span>`}</div>`;

  const NO_TASK = { none: 'no task is signed with this session', many: 'two tasks are signed with this session' };

  /**
   * HTML строки. `reply` — JSON команды, `error` — отказ самого вызова, `can` —
   * кадр позволяет менять статус (`canDetect`), `canClose` — ему можно отправить
   * команду, `list` — открытый список статусов или null, `min` — порог уверенности,
   * `known` — `taskStatus` строки списка: им строка занята, пока ответ не пришёл,
   * `noTask` — в строке списка нет открытой задачи: места до ответа не занимать,
   * `asked` — ответ получен по `t`. Без него сессия без задачи строки не имеет.
   */
  function render({ reply, busy, error, min, can, canClose = true, list, known, noTask, asked }) {
    const view = reply || {};
    const { task, detected: d } = view;
    const title = task?.title;
    const file = task?.status;
    const t = can ? button('t', 't') : '';
    if (noTask && !reply && !error && busy !== 'detect') return '';
    if (busy === 'detect' || busy === 'auto') return row(null, '<span class="ts-note">detecting…</span>', title);
    const why = error || (view.ok === false && (view.why || view.error));
    if (why) return row(null, `<span class="ts-why" title="${esc(why)}">${esc(why)}</span>`, title, t);
    // Пустая строка той же высоты: текст под ней не прыгает, когда придёт ответ.
    if (!reply) {
      return known
        ? row(known, `${status(known)}${known.manual ? '' : conf(known.confidence)}`, '')
        : row(null, '', '');
    }
    if (view.taskWhy === 'none' && !asked) return '';
    if (view.taskWhy) {
      const shown = d ? `${status(d)}${conf(d.confidence)}` : '';
      return row(d, `${shown}<span class="ts-why">${NO_TASK[view.taskWhy] || esc(view.taskWhy)}</span>`, '');
    }
    const menu = list && can
      ? `<div class="ans-status ts-menu">${list.filter(s => s.turn !== 'done').map(s => status(s, 'set')).join('')}</div>`
      : '';
    const close = (label = 'Close task') =>
      (can ? (canClose ? button('close', label) : note('close the task in the session window')) : '');
    if (d?.turn === 'done' && sure(view, min)) {
      return row(d, `${status(d)}${conf(d.confidence)}`, title, close());
    }
    if (differs(view) && !sure(view, min)) {
      // «Готово» в файл не пишется — `--set` на нём отказал бы.
      const top = (d.top || []).filter(s => s.turn !== 'done').slice(0, 3)
        .map(s => status(s, can ? 'set' : '', ` ${conf(s.p)}`)).join('');
      const done = d.turn === 'done' ? close(`Close task ${conf(d.confidence)}`) : '';
      return row(null, `<span class="ts-why">not sure, pick:</span>${done}${top}`, '', t) + menu;
    }
    if (differs(view) && d.turn !== 'done') {
      const save = can ? button('save', 'Save <kbd>t</kbd>', d.name) : '';
      return row(d, `${status(d, can ? 'menu' : '')}${conf(d.confidence)}${note(`in file: ${file?.name || 'no status'}`)}`, title, save) + menu;
    }
    const shown = status({ ...file, name: file?.name || 'no status' }, can ? 'menu' : '');
    const p = d && same(d.name, file?.name) && !d.manual ? conf(d.confidence) : '';
    const about = view.canUndo ? note(view.previous && `was: ${view.previous}`) : note(file?.detail);
    const undo = view.canUndo && can ? button('undo', 'undo') : '';
    return row(file, `${shown}${p}${about}`, title, undo + t) + menu;
  }

  return { closeTaskText, messageText, requestBody, canDetect, autoMode, keyAction, render };
});
