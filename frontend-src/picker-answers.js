// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PickerAnswers = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Режим ответов: клавиши и вид.
   *
   * Кадр (вопросы сессии с текстами, пункты диалога, версия, ждущие) строит
   * windows11-manager своей машины — маршрут `/claude-wt/session-answers`,
   * контракт в парном плане менеджера. Здесь только чистые функции: какую пару
   * «вопрос — буква» выбрал человек, что отправить и куда перейти. Ответ
   * собирает и печатает менеджер, сверив экран; свободный текст в отправке
   * один — `notes`: свои ответы на вопросы и комментарии человека.
   *
   * Всё видимое — по-английски (CLAUDE.md, «Язык»); причины отказа менеджер
   * присылает по-русски, их переводит `reasonText`.
   */

  /**
   * Причины `none` и отказов из контракта менеджера → подпись для человека.
   * Причина у менеджера — свободная строка, и незнакомая показывается как
   * есть: менеджер новее пикера лучше сказать по-русски, чем промолчать.
   *
   * После `sent` кадр этой сессии — `none` «ответ отправлен» (держится, пока
   * хук не сменит ответ): в `stay` его и видно, и он же защищает от второго
   * ответа — у `none` клавиши ответа ничего не шлют.
   */
  const REASONS = {
    'никто не ждёт': 'nobody is waiting',
    'нет вопросов': 'no questions',
    'агент работает': 'the agent is working',
    'окна нет': 'the session has no window',
    'не WezTerm': 'not a WezTerm window',
    'на экране не видно этого ответа': 'this answer is not visible on screen',
    'поле ввода не пустое': 'the input box is not empty',
    'диалог с несколькими ответами не поддерживается': 'multi-select dialogs are not supported',
    'диалог разрешения не поддерживается': 'permission dialogs are not supported',
    'идёт другая отправка': 'another answer is being sent',
    // Пункт истории ответов: `readOnly` и отказ на отправку.
    'есть вопросы новее': 'newer questions are waiting',
    'после этого сообщения уже был ответ': 'already answered after this message',
    'открыт диалог в окне сессии': 'a dialog is open in the session window',
    'сессия не ждёт ответа': 'the session is not waiting for an answer',
    'состояние сессии не прочитано': 'the session state could not be read',
    // Уточнение контракта 06.12: причина — свободная строка, список растёт.
    // Таблица только переводит знакомое, логика на причинах не держится.
    'ответ отправлен': 'answer sent',
    'экран не прочитан': 'the screen could not be read',
    'в окне не та панель или их несколько': 'the window has another pane or several panes',
    'на экране нет поля ввода': 'no input box on screen',
    'курсор в поле ввода диалога': 'the cursor is in the dialog input',
    'у сессии есть тёзка, окно не однозначно': 'the session has a namesake, its window is ambiguous',
    // Отказы и неясные исходы самой отправки.
    'Enter нажат, а поле ввода не опустело: посмотрите на окно сессии': 'Enter pressed but the input box did not empty: check the session window',
    'ответ в поле ввода, Enter не нажат': 'the answer is in the input box, Enter was not pressed',
    'ответ в поле ввода, Enter мог не дойти': 'the answer is in the input box, Enter may not have arrived',
    'неясно, отправлено ли: посмотрите на поле ввода': 'unclear whether it was sent: check the input box',
    'неясно, выбран ли пункт: посмотрите на окно сессии': 'unclear whether the option was chosen: check the session window',
    'в поле ввода не тот текст': 'the input box holds a different text',
    'на экране не тот диалог': 'a different dialog is on screen',
    'в окне другая сессия': 'the window shows another session',
    // Итог самозакрытой сессии (`closed` в кадре): стоит в очереди до `q`.
    'сессия закрыта': 'session closed',
    // Ответ закрытой сессии (`resumable`).
    'сессия запускается': 'the session is starting',
    'сессия не подтвердила ответ за 25 с: посмотрите на её окно': 'the session did not confirm the reply in 25 s: check its window',
    'сессия, возможно, ещё работает, а окна нет: сессия не поднята': 'the session may still be running without a window: not reopened',
    'ответ длиннее 8192 байт': 'the reply is longer than 8192 bytes',
    // Кадр review (windows11-manager, PR #128).
    'окно сессии сменилось': 'the session window changed',
    'окна не сверены, окно не однозначно': 'the window was not checked and may be ambiguous',
    'WezTerm не запустился, ничего не отправлено': 'WezTerm did not start, nothing was sent',
  };

  // Хвост — подробность сбоя запуска от менеджера, переводится только начало.
  const START_FAILED = 'сессия не запущена: ';

  function reasonText(reason) {
    const r = reason == null ? '' : String(reason).trim();
    if (r.startsWith(START_FAILED)) return `the session did not start: ${r.slice(START_FAILED.length)}`;
    return REASONS[r] || r;
  }

  const PROMPT_UNSENT = '/compact нажат, промпт нет: посмотрите на поле ввода';

  /**
   * Что сказать, когда исход кнопки compact неясен; `copied` — блок лёг в буфер.
   * «/compact sent» — только на причину второй половины: на прочих он мог не уйти.
   */
  function compactNote(reason, copied) {
    if (reason === PROMPT_UNSENT) {
      return copied ? '/compact sent, the prompt is in the clipboard' : '/compact sent, the prompt is not: look at the session window';
    }
    return `${reasonText(reason) || 'unexpected reply'}${copied ? '; the prompt is in the clipboard' : ''}`;
  }

  /** Подсказка пункта, на который отвечать нельзя, или пусто. */
  function readOnlyText(frame) {
    return frame?.readOnly ? `read only: ${reasonText(frame.reason)}` : '';
  }

  /**
   * Включён ли режим строкой поиска: префикс `/a` или `/answers` **с
   * пробелом после**. У прочих режимов голый префикс сразу работает, но там
   * следующие буквы идут в запрос, а здесь режим съедает их как ответ: набор
   * `/api` открыл бы режим на `/a` и ответил бы буквами `p`, `i` (ревью codex
   * 06.12). Хоткей и кнопка ставят `/a ` с пробелом сами.
   */
  function answersArmed(text) {
    return /^\s*\/(answers|a)\s/i.test(String(text == null ? '' : text));
  }

  /**
   * Что уходит в менеджер при настройке `answersIncludeSeen`: ждущими он
   * назовёт и те сессии с вопросом, на которые уже смотрели.
   *
   * Просить надо обоими запросами: ответ на отправку несёт кадр с `waiting`, и
   * по нему считается `next`. Кадру настройка идёт аргументом команды (в URL
   * её ставит Rust), отправке — ключом в теле, и выключенная настройка ключа
   * не заводит: тело ровно прежнее. Менеджер прежней версии флаг не читает.
   */
  function frameArgs(id, includeSeen, active = false, entry) {
    return { id, includeSeen: !!includeSeen, active, ...(entry && { entry }) };
  }

  /**
   * Ключ черновиков кадра: у каждого сообщения свои выборы и набранное.
   * Сообщение называет `history.id` (он же у `live`, повторяющего пункт), без
   * него — `entry`; `live` без пункта и кадр без истории — по id сессии.
   */
  function draftKey(frame) {
    const item = frame?.history?.id || (frame?.entry !== 'live' && frame?.entry);
    return item ? `${frame.id} ${item}` : frame?.id;
  }

  /** Сами вопросы, без того, что менеджер добавляет к кадру. */
  const asked = qs => JSON.stringify((qs || []).map(q => [q.n, q.text, (q.options || []).map(o => [o.letter, o.text])]));

  /** Начало тела отправки: `entry` называет пункт, у менеджера без истории его нет. */
  const sendOf = f => ({ id: f.id, version: f.version, ...(f.entry && { entry: f.entry }) });

  /**
   * Нужно ли вернуть сессию в ждущие: кадр отдан окну, из которого нажали
   * хоткей (`active`), и строка у сессии есть. `agentSeen` строки не
   * спрашивается: она из последнего опроса и отстаёт (`focusedAt` сигнал
   * трекера не будит, скрытый пикер опрашивает раз в 1–8 минут), а менеджер уже
   * знает, что ответ прочитали. Непросмотренной «непросмотрено» не вредит.
   * Кадр `none` — работающая сессия: ждать в нём нечего (Стас 26.12).
   */
  function wantsUnread(frame, row) {
    return !!(frame?.active && frame.kind !== 'none' && row);
  }

  function pressBody(send, includeSeen, allowCommands) {
    return { ...send, ...(includeSeen && { includeSeen: true }), ...(allowCommands && { allowCommands: true }) };
  }

  function questionsOf(frame) {
    return frame && frame.kind === 'choices' && Array.isArray(frame.questions) ? frame.questions : [];
  }

  function initialState(frame) {
    const qs = questionsOf(frame);
    // `reply` — поле ответа кадра `review`: null закрыто, `{ text }` открыто.
    return { frame: frame || null, picks: [], current: qs.length ? qs[0].n : null, onSend: false, hint: '', reply: null };
  }

  /** Текст поля ответа в состояние: поле — узел страницы, набор там. */
  function setReply(state, text) {
    return { ...state, reply: { text: String(text ?? '') } };
  }

  /** Отвечают текстом без вопросов: `review` и работающая сессия Claude Code (`none` с `notesOk`). */
  const takesReply = f => f?.kind === 'review' || (f?.kind === 'none' && f.notesOk === true);

  /** Кадр, на котором набранное можно отправить: сюда переезжает несданный текст. */
  const takesText = f => !!f && !f.readOnly && (f.kind === 'choices' || takesReply(f));

  /** Поле ответа не теряет набранное при отказе: оно едет за кадром, на котором можно ответить. */
  function keepReply(next, state) {
    const keep = state.reply && takesReply(next.frame) && !next.frame.readOnly;
    return keep ? { ...next, reply: state.reply } : next;
  }

  /**
   * Несданный текст `from` поверх набранного `to` под кадром `frame`: комментарии
   * дописываются, свой ответ на тот же вопрос — к его же ответу, поле ответа на
   * `choices` становится общим комментарием, как `r`.
   */
  function moveText(from, to, frame) {
    const notes = [...(to.notes || [])];
    for (const n of from.notes || []) {
      const i = isOwn(n) ? notes.findIndex(x => x.q === n.q && (x.qk || x.qv) === (n.qk || n.qv)) : -1;
      if (i < 0) notes.push(n);
      else notes[i] = { ...notes[i], comment: `${notes[i].comment}\n${n.comment}` };
    }
    let reply = [to.reply, from.reply].filter(Boolean).join('\n\n');
    if (reply && frame?.kind === 'choices') {
      notes.push({ quote: '', comment: reply, at: 0 });
      reply = '';
    }
    return { notes, reply };
  }

  /**
   * Черновики сессии поверх нового кадра (Стас 10.12). Выборы — только той же
   * версии: вопросы сменились, и `2b` ушёл бы на чужой. Версии `live` и его
   * пункта менеджер не уравнивает, поэтому при `history.id` годятся и те же вопросы. Текст ответа `review`
   * к версии не привязан и поле сам не открывает (`draft`): в открытом поле Esc
   * по привычке стёр бы его.
   */
  function restoreDraft(state, picked, replyText) {
    const f = state.frame || {};
    if (f.kind === 'choices' && picked
      && (picked.version === f.version || (f.history?.id && asked(picked.questions) === asked(f.questions)))) {
      return { ...state, picks: picked.picks, current: picked.current, onSend: picked.onSend === true };
    }
    if (takesReply(f) && replyText && !annotateRefusal(f)) return { ...state, draft: replyText };
    return state;
  }

  /** Кадр-заглушка с причиной: менеджер недоступен, старый, не ответил. */
  function errorState(message) {
    return initialState({ version: '', id: null, kind: 'none', reason: String(message || ''), waiting: [] });
  }

  /**
   * Панель «nobody is waiting» вместо закрытия (`answersPersistent`). `version` непустая —
   * без неё тихий кадр не спрашивается. `waiting` — как у прошлого кадра, вместе с
   * пройденными: по нему `forgetDone` забывает ушедших. `nobody` гасит счётчик в шапке.
   */
  function nobodyState(waiting) {
    return initialState({ version: 'nobody', id: null, kind: 'none', reason: 'никто не ждёт', nobody: true,
      waiting: Array.isArray(waiting) ? waiting : [] });
  }

  /**
   * Кадр «Loading…» на время запроса соседней сессии: `none`, то есть клавиши
   * ответа ничего не шлют, — иначе Enter до прихода кадра ушёл бы в сессию,
   * которую человек только что покинул (ревью codex 06.12). Ждущие прошлого
   * кадра остаются: Tab во время загрузки идёт дальше по ним.
   */
  function loadingState(prev, id) {
    const st = errorState('Loading…');
    // Кадра человек ещё не видел: `q` на нём ничего не отмечает.
    st.frame.loading = true;
    st.frame.waiting = Array.isArray(prev?.waiting) ? prev.waiting : [];
    // Куда идём — id и имя из ждущих: второй Tab во время загрузки считается
    // от неё, а не с начала списка (ревью codex 06.12).
    st.frame.id = id || null;
    st.frame.name = (st.frame.waiting.find(w => w && w.id === id) || {}).name || '';
    return st;
  }

  /** `Ctrl+Enter` (на маке и `Cmd`): тот же Enter, но после отправки остаться на сессии. */
  const stayEnter = e => e.key === 'Enter' && !!(e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;

  /**
   * Событие клавиатуры → имя клавиши для `onKey`, или null — пропустить.
   *
   * Буквы и цифры — по `code`: в русской раскладке `key` пришёл бы
   * кириллицей. Numpad — по `key`, а не по коду: при выключенном NumLock та
   * же клавиша — End/стрелка, и она не должна выбрать пункт.
   * Автоповтор — null: зажатая цифра диалога ответила бы тем же пунктом и на
   * следующий вопрос.
   */
  function keyOfEvent(e) {
    if (e?.repeat) return null;
    const code = String(e?.code || '');
    const key = String(e?.key || '');
    // `?` — по знаку (в русской раскладке это Shift+7) и по клавише `/`, где
    // русская раскладка даёт запятую.
    if (key === '?' || (code === 'Slash' && e.shiftKey)) return '?';
    const letter = code.match(/^Key([A-Z])$/);
    if (letter) return letter[1].toLowerCase();
    const digit = code.match(/^Digit([0-9])$/);
    if (digit) return digit[1];
    return key;
  }

  /**
   * Ctrl+= / Ctrl+- / Ctrl+0 — крупнее, мельче, сброс: 1, -1, 0; чужое — null.
   * Alt исключён: AltGr приходит как Ctrl+Alt. Shift пускается только с `=` —
   * это «Ctrl и плюс».
   */
  function zoomOfEvent(e) {
    if (!(e?.ctrlKey || e?.metaKey) || e.altKey) return null;
    if (e.code === 'Equal') return 1;
    if (e.shiftKey) return null;
    if (e.code === 'Minus') return -1;
    return e.code === 'Digit0' ? 0 : null;
  }

  /** Клавиша страницы → `{key, shift, ctrl}`; строка — голая клавиша. */
  function normKey(k) {
    if (typeof k === 'string') return { key: k, shift: false, ctrl: false };
    return { key: String(k?.key ?? ''), shift: !!k?.shift, ctrl: !!k?.ctrl };
  }

  /** Свой ответ на вопрос — комментарий без цитаты с номером `q`. */
  const isOwn = note => Number.isFinite(note?.q);

  const flat = s => String(s ?? '').replace(/\s+/g, ' ').trim();
  /** Вопрос тем же составом, что `asked` у выборов, без переносов строк: перерисовка — тот же вопрос. */
  const questionKey = q => asked([{ n: q.n, text: flat(q.text), options: (q.options || []).map(o => ({ letter: o.letter, text: flat(o.text) })) }]);

  /**
   * Заготовка своего ответа на вопрос `n` кадра, null — вопроса в нём нет. Номера
   * у Codex/agy начинаются заново, а ключ черновика там — id сессии, поэтому
   * запись хранит сам вопрос (`qt`, `qk`), а без текста — только `version` (`qv`).
   */
  function ownDraft(frame, n) {
    const q = questionsOf(frame).find(x => x.n === n);
    if (!q) return null;
    return { quote: '', at: 0, q: n, qv: frame.version, ...(q.text != null && { qt: q.text, qk: questionKey(q) }) };
  }

  /** Запись, привязанная к вопросу (`ownDraft`), — всё ещё про вопрос `q` этого кадра. */
  const boundTo = (rec, q, frame) => (rec.qk && q.text != null ? rec.qk === questionKey(q) : rec.qv === frame.version);

  /** Отпечаток самого сообщения: `version` кадра меняется и без него (имя сессии в ней же). */
  function messageKey(frame) {
    const s = JSON.stringify([flat(frame.message), flat(frame.text), questionsOf(frame).map(questionKey)]);
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) + s.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  let askedAt = 0;

  /**
   * Заготовка уточнения (`?`); `at` — её имя на странице. Вопроса `n` — та же
   * привязка, что у своего ответа. Выделенного (`cited`) — цитата и `near`,
   * сколько непробельных знаков стояло перед ней.
   */
  function askRecord(frame, n, ask, cited) {
    let bound = cited && { quote: cited.quote, near: cited.near, qk: messageKey(frame) };
    if (!cited) {
      const own = ownDraft(frame, n);
      if (!own) return null;
      const { quote, at, ...rest } = own;
      bound = rest;
    }
    askedAt = Math.max(Date.now(), askedAt + 1);
    return { ...bound, ask, at: askedAt };
  }

  /**
   * Уточнения этого кадра; под тем же номером теперь другой вопрос — запись чужая.
   * Уточнение цитаты держится за сообщение: с `history.id` или `entry` его
   * называет ключ черновика, под голым id сессии — отпечаток текста (`qk`).
   * Не `version`: она другая у `live` и его пункта и после переименования.
   */
  function asksFor(asks, frame) {
    const qs = questionsOf(frame);
    const named = draftKey(frame) !== frame?.id;
    return (asks || []).filter(a => (a.quote
      ? (frame?.kind === 'choices' || frame?.kind === 'review') && (named || a.qk === messageKey(frame))
      : qs.some(q => q.n === a.q && boundTo(a, q, frame))));
  }

  /**
   * Комментарии, как их видит этот кадр: свой ответ, под номером которого теперь
   * другой вопрос, — комментарий к цитате прежнего (без текста — общий ответ).
   * Порядок и места те же: на них смотрит `data-note`.
   */
  function notesFor(notes, frame) {
    const qs = questionsOf(frame);
    return (notes || []).map(note => {
      const q = isOwn(note) && note.qv !== undefined && qs.find(x => x.n === note.q);
      if (!q || boundTo(note, q, frame)) return note;
      const { q: _n, qv, qt, qk, ...rest } = note;
      return { ...rest, quote: qt || '' };
    });
  }

  /** Номера отвеченных вопросов: выбран вариант или написан свой ответ. */
  const answeredSet = (picks, notes) => new Set([...picks.map(p => p.n), ...(notes || []).filter(isOwn).map(x => x.q)]);

  const allAnswered = (qs, picks, notes) => {
    const answered = answeredSet(picks, notes);
    return qs.every(q => answered.has(q.n));
  };

  /**
   * Фокус на кнопке Send (Стас 25.12). Флаг `onSend` живёт, только пока отвечены
   * все: крестик у своего ответа состояние не трогает, поэтому спрашивают это, а
   * не поле. `notes` — уже после `notesFor`.
   */
  function sendFocused(state, notes) {
    const f = state.frame || {};
    return state.onSend === true && f.kind === 'choices' && !f.readOnly && allAnswered(questionsOf(f), state.picks, notes);
  }

  /**
   * Следующий вопрос без ответа после `n`, по кругу; все отвечены — `n`.
   * Буквы печатают подряд («ab» — 1a 2b), поэтому текущий уходит вперёд сам.
   */
  function nextOpen(qs, picks, n, notes) {
    const answered = answeredSet(picks, notes);
    const i = qs.findIndex(q => q.n === n);
    for (let step = 1; step <= qs.length; step++) {
      const q = qs[(i + step) % qs.length];
      if (!answered.has(q.n)) return q.n;
    }
    return n;
  }

  /** Предел `notes` у менеджера — длина JS-строки. */
  const NOTES_LIMIT = 8000;

  function cleanText(s) {
    return String(s ?? '').replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '').trim();
  }

  // Цитата с `!` или `/` в начале открыла бы сообщение командой Claude Code
  // (bash-режим, слэш-команда) — её в кавычки: так она обычный текст (nb 10.12).
  const quoted = q => (/^[!/]/.test(q) ? `"${q}"` : q);

  /**
   * Комментарии → поле `notes`: сначала свои ответы на вопросы `<номер> - <текст>`
   * по номеру, потом общий ответ без цитаты (`r`) как есть, затем `<выделенное> - <комментарий>` по порядку добавления (формат Alt+Q в
   * AutoHotkey); между всеми пустая строка. Управляющие символы кроме `\n` и
   * `\t` менеджер отвергает 400.
   */
  function notesText(notes) {
    const all = notes || [];
    return [
      // Пустые строки внутри своего ответа — одной: на пустой строке журнал решений (divergence.py) кончает ответ.
      ...all.filter(isOwn).sort((a, b) => a.q - b.q).map(n => `${n.q} - ${cleanText(n.comment).replace(/\n\s*\n/g, '\n')}`),
      ...all.filter(n => !n.quote && !isOwn(n)).map(n => cleanText(n.comment)),
      ...all.filter(n => n.quote).map(n => `${quoted(cleanText(n.quote))} - ${cleanText(n.comment)}`),
    ].join('\n\n');
  }

  /**
   * Выделенное → цитата. Маркер списка в разметке — отдельный flex-узел, и
   * выделение отдаёт его своей строкой: клеим обратно к тексту.
   */
  function quoteText(selected) {
    return String(selected ?? '').replace(/^[ \t]*(•|\d+[.)])[ \t]*\n+/gm, '$1 ').trim();
  }

  /**
   * Место цитаты в тексте панели: `texts` — строки текстовых узлов по порядку,
   * `near` — сколько непробельных знаков стояло перед выделением. Пробелы не
   * сравниваются: переносы между блоками есть в выделении и нет в узлах.
   * Из одинаковых кусков берётся ближайший к `near`.
   */
  function findQuote(texts, quote, near = 0) {
    const want = String(quote ?? '').replace(/\s+/g, '');
    let flat = '';
    const pos = [];
    (texts || []).forEach((t, i) => {
      for (let o = 0; o < t.length; o++) {
        if (/\s/.test(t[o])) continue;
        flat += t[o];
        pos.push([i, o]);
      }
    });
    let best = -1;
    for (let at = want ? flat.indexOf(want) : -1; at >= 0; at = flat.indexOf(want, at + 1)) {
      if (best < 0 || Math.abs(at - near) < Math.abs(best - near)) best = at;
    }
    if (best < 0) return null;
    const [i, o] = pos[best + want.length - 1];
    return { from: pos[best], to: [i, o + 1] };
  }

  /**
   * Места цитаты уточнения. С узла `copy` идёт копия вопросов (`.ans-again`),
   * `texts.length` — копии нет. Выделенное в копии приводится к основной; если
   * кусок из вопросов, вторым — он же в копии.
   */
  function quotePlaces(texts, copy, quote, near) {
    const main = texts.slice(0, copy);
    const size = main.join('').replace(/\s+/g, '').length;
    const found = findQuote(main, quote, near >= size ? near - size : near);
    if (!found) return [];
    // В копии те же узлы вопросов, что в начале основной; текста хода там нет.
    const twin = ([i, o]) => [i + copy, o];
    return found.to[0] < texts.length - copy ? [found, { from: twin(found.from), to: twin(found.to) }] : [found];
  }

  /**
   * Где начинается выделение (в непробельных знаках от начала комментируемого)
   * или null, если оно не оттуда. `spans[i]` — что из узла `i` выделено,
   * `[from, to]` или null. Совпадения слов мало: те же слова в шапке панели
   * подсветили бы чужое место в вопросе.
   */
  function quoteStart(texts, spans, quote) {
    const squash = s => String(s ?? '').replace(/\s+/g, '');
    let before = '';
    let picked = '';
    (texts || []).forEach((t, i) => {
      const span = spans[i];
      if (!picked) before += squash(span ? t.slice(0, span[0]) : t);
      if (span) picked += squash(t.slice(span[0], span[1]));
    });
    return picked && picked === squash(quote) ? before.length : null;
  }

  /**
   * Можно ли комментировать этот кадр: null — клавиша молчит (не вопросы),
   * строка — причина для подсказки, пустая — можно. Менеджер без `notesOk`
   * поле `notes` молча отбросил бы и напечатал ответ без комментариев.
   */
  function annotateRefusal(frame) {
    if (frame?.kind !== 'choices' && frame?.kind !== 'review') return null;
    if (frame.readOnly) return readOnlyText(frame);
    return frame.notesOk === true ? '' : 'update windows11-manager';
  }

  /**
   * Клавиши при открытом поле ответа `review`: набор — самому полю
   * (`handled: false`), своё — Esc (закрыть и стереть черновик), Tab (к
   * соседней, черновик остаётся) и Enter без Shift (отправить). Shift+Enter —
   * перенос строки, `q` и цифры — ввод.
   */
  /** Есть отмеченное сообщение или строка об ушедшем: ответ уходит и без выборов и текста. */
  const tells = state => state.marked > 0 || state.unreported > 0;

  function replyKey(state, { key, shift, ctrl }, notes) {
    const frame = state.frame || {};
    if (!ctrl && key === 'Escape') return { state: { ...state, reply: null, draft: '', hint: '' }, handled: true };
    if (!ctrl && key === 'Tab') return { state, handled: true, go: shift ? 'prev' : 'next' };
    if (ctrl || key !== 'Enter' || shift) return { state, handled: false };
    const text = [cleanText(state.reply.text), notesText(notes)].filter(Boolean).join('\n\n');
    const no = hint => ({ state: { ...state, hint }, handled: true });
    if (!text && !tells(state)) return no('type a reply');
    if (text.length > NOTES_LIMIT) return no(`reply is too long (${text.length} of ${NOTES_LIMIT}) - shorten it`);
    return { state, handled: true, send: { ...sendOf(frame), picks: [], ...(text && { notes: text }) } };
  }

  /** Открыть поле ответа `review` с черновиком, если он есть; без `notesOk` — подсказка. */
  function openReply(state) {
    const refusal = annotateRefusal(state.frame);
    if (refusal) return { state: { ...state, hint: refusal }, handled: true };
    return { state: { ...state, reply: { text: state.draft || '' }, hint: '' }, handled: true };
  }

  /**
   * Выбрать вариант `letter` текущего вопроса; `typed` — что нажато, для подсказки.
   * `mark` — с Shift: метка `auto`, «этот вопрос агент должен был решить сам»
   * (Стас 28.12). Повторный Shift по помеченному её снимает, и Shift ничего не
   * отправляет: ответ по нечаянности не уходит.
   */
  function choose(state, letter, notes, typed = letter, mark = false) {
    if (state.frame?.readOnly) return { state: { ...state, hint: readOnlyText(state.frame) }, handled: true };
    const qs = questionsOf(state.frame);
    const q = qs.find(x => x.n === state.current);
    if (!q || !(q.options || []).some(o => String(o.letter).toLowerCase() === letter)) {
      return { state: { ...state, hint: `no option ${typed} in question ${state.current ?? '-'}` }, handled: true };
    }
    // Повтор последнего выбора, когда отвечено всё, — отправка, как на доске.
    const last = state.picks[state.picks.length - 1];
    if (!mark && last && last.n === q.n && last.letter === letter && allAnswered(qs, state.picks, notes)) {
      return onKey(state, 'Enter', notes);
    }
    const auto = mark && !state.picks.some(p => p.n === q.n && p.letter === letter && p.auto);
    const picks = state.picks.filter(p => p.n !== q.n).concat([{ n: q.n, letter, ...(auto && { auto }) }]);
    return { state: { ...state, picks, current: nextOpen(qs, picks, q.n, notes), onSend: allAnswered(qs, picks, notes), hint: '' }, handled: true, ...(mark && { mark }) };
  }

  /** Свой ответ на вопрос `n` сохранён: дальше к неотвеченному, как после буквы. */
  function ownAnswered(state, n, raw) {
    const notes = notesFor(raw, state.frame);
    const qs = questionsOf(state.frame);
    // Ответ на вопрос не из кадра (правка в списке внизу) текущий не уводит.
    const move = qs.some(q => q.n === n) && { current: nextOpen(qs, state.picks, n, notes), onSend: allAnswered(qs, state.picks, notes) };
    return { state: { ...state, ...move, hint: '' }, handled: true };
  }

  /**
   * `Ctrl+↑/↓`: к соседнему значимому ответу сессии (`history` кадра). `older`
   * нужен странице: первое листание идёт за логом сессии.
   */
  function turnPage(state, older) {
    // На «Loading…» истории ещё нет: «no older answers» соврало бы.
    if (state.frame?.loading) return { state, handled: true };
    const entry = state.frame?.history?.[older ? 'prev' : 'next'];
    // `still` — только подсказка: читаемое не прокручивать к вопросу.
    if (!entry) return { state: { ...state, hint: `no ${older ? 'older' : 'newer'} answers` }, handled: true, still: true, older };
    return { state, handled: true, go: 'page', entry, older };
  }

  /**
   * Что уйдёт в файл ложных вызовов (`claude-wt session false-call`), или null —
   * кадра человек не видел (нет id, «Loading…») или смотрит старый ответ. Открытое
   * поле ответа — забота вызывающего: в нём `Shift+Q` печатает букву.
   */
  function falseCallOf(frame) {
    const f = frame || {};
    if (!f.id || f.loading || (f.history && f.history.index < f.history.total)) return null;
    let parts;
    if (f.kind === 'review') parts = [f.text];
    else if (f.kind === 'choices') {
      parts = [...questionsOf(f).map(q => [`${q.n}. ${q.text || ''}`,
        ...(q.options || []).map(o => `${o.letter}) ${o.text || ''}`)].join('\n')), f.message];
    } else if (f.kind === 'dialog') parts = [f.dialog?.question, f.message];
    else parts = [reasonText(f.reason)];
    // Пустой текст команда не принимает: тогда то, что видно на кадре.
    return { kind: f.kind, text: parts.filter(Boolean).join('\n\n') || 'no text' };
  }

  /** Можно ли отложить кадр (`s`, кнопка на доске): живую всегда, закрытую — только непрочитанную самозакрытую. */
  function canSnoozeFrame(frame) {
    if (!frame || frame.loading || !frame.id) return false;
    if (frame.closed || frame.resumable) return frame.closedUnread === true;
    return true;
  }

  // Без строки источник для endSession — sshHost. Остальные команды
  // менеджера работают по одному id, без каталога и сведений о процессе.
  function frameMenuActions(frame, sshHost) {
    if (!frame?.id || frame.loading || frame.nobody) return [];
    const actions = [];
    if (!shut(frame)) actions.push({ id: 'show', label: 'Show', key: 'e' });
    actions.push({ id: 'seen', label: 'Mark seen', key: 'q' });
    if (canSnoozeFrame(frame)) actions.push({ id: 'snooze', label: 'Snooze…' });
    if (!shut(frame) && frame.state !== 'active' && sshHost && sshHost !== 'local') {
      actions.push({ id: 'close', label: 'Close session', key: 'w' });
    }
    return actions;
  }

  function onKey(state, raw, all = []) {
    const { key, shift, ctrl } = normKey(raw);
    const notes = notesFor(all, state.frame);
    const same = { state, handled: true };
    if (state.reply) return replyKey(state, { key, shift, ctrl }, notes);
    if (key === 'Tab') return { ...same, go: shift ? 'prev' : 'next' };
    if (key === 'Escape') return { ...same, go: 'back' };
    if (ctrl && !shift && (key === 'ArrowUp' || key === 'ArrowDown')) return turnPage(state, key === 'ArrowUp');
    // Буква с Ctrl — хоткей пикера (^K, ^S…), а не ответ.
    if (ctrl) return { state, handled: false };

    const frame = state.frame || {};
    // У закрытой сессии окна и процесса нет: закрывать и спрашивать статус нечего. Отвечать —
    // только на кадре `resumable`: отправка поднимает сессию. Отложить (`s`) можно
    // только непрочитанную самозакрытую (`closedUnread: true`).
    const dead = frame.resumable ? ['t'] : frame.closed ? ['t', 'r', 'Enter'] : [];
    if ((frame.closed || frame.resumable) && !canSnoozeFrame(frame)) dead.push('s');
    if (dead.includes(key)) {
      return { state: { ...state, hint: 'the session is closed' }, handled: true };
    }
    // `q`, `w`, `e` (Стас 09.12) и `s` (22.12) — действия над сессией, буквами-
    // вариантами больше не выбираются: вариант e — цифрой 5, а q, s и w цифрами
    // недоступны. Без кадра (Loading…, ошибка) действовать не над чем.
    if (key === 'q' || key === 'w' || key === 'e' || key === 's') {
      // `Shift+Q` (Стас 26.12) — то же, что `q`, и запись ложного вызова.
      const falseCall = key === 'q' && shift ? falseCallOf(frame) : null;
      if (falseCall) return { ...same, seen: frame.id, go: 'next', falseCall };
      if (shift || frame.loading || !frame.id) return same;
      // `q` — «просмотрено» везде.
      if (key === 'q' || (key === 'w' && shut(frame))) return { ...same, seen: frame.id, go: 'next' };
      // `e` — окно сессии; просмотренной её не делает.
      if (key === 'e') return { ...same, go: 'open' };
      // `s` — экран сроков snooze; к следующей страница уходит после выбора.
      if (key === 's') return { ...same, snooze: frame.id };
      // `w` — закрыть сессию. Работающую не закрываем: команда отказала бы
      // `busy`, а подсказка быстрее ssh.
      if (frame.state === 'active') return { state: { ...state, hint: 'busy - the session is working' }, handled: true };
      return { ...same, end: frame.id };
    }
    // `t` — статус задачи сессии; работает ли он на этом кадре, решает страница.
    if (key === 't' && !shift && !frame.readOnly && !frame.loading && frame.id) return { ...same, status: true };
    // Отвеченный или вытесненный новыми вопросами пункт: выбор и отправка молчат.
    if (frame.readOnly && (key.length === 1 || key === 'Enter' || key === 'Backspace')) {
      return { state: { ...state, hint: readOnlyText(frame) }, handled: true };
    }
    // `?` — уточнение выделенного или текущего вопроса; что из них и можно ли,
    // решает страница. В `review` вопросов нет — `null`.
    if (key === '?' && (frame.kind === 'choices' || frame.kind === 'review')) {
      return { ...same, clarify: frame.kind === 'choices' ? state.current : null };
    }
    // `r` — свой ответ без цитаты (Стас 10.12): в `review` то же, что Enter, в
    // `choices` — поле комментария без выделенного, буквой варианта не служит.
    if (key === 'r' && (frame.kind === 'choices' || takesReply(frame))) {
      if (shift) return same;
      if (takesReply(frame)) return openReply(state);
      const refusal = annotateRefusal(frame);
      return refusal ? { state: { ...state, hint: refusal }, handled: true } : { ...same, write: true };
    }
    // Стрелки съедаются и там, где отвечать нечем: иначе они листали бы
    // список, которого под панелью не видно.
    const arrow = key === 'ArrowUp' || key === 'ArrowDown';
    const eaten = key.length === 1 || key === 'Enter' || key === 'Backspace' || arrow;
    if (frame.kind === 'dialog') {
      if (/^\d+$/.test(key)) {
        const n = Number(key);
        const opts = Array.isArray(frame.dialog?.options) ? frame.dialog.options : [];
        if (!opts.some(o => o.n === n)) return { state: { ...state, hint: `no option ${n}` }, handled: true };
        return { ...same, send: { ...sendOf(frame), picks: [{ option: n }] } };
      }
      return { state, handled: eaten };
    }

    if (takesReply(frame) && key === 'Enter') {
      // `review` с отмеченным сообщением шлёт сразу, ответ пишется по `r`.
      // Непоказанный черновик сперва открывается: вслепую он уходить не должен.
      if (frame.kind === 'review' && !frame.resumable && tells(state) && !state.draft && !annotateRefusal(frame)) {
        const text = notesText(notes);
        if (text.length > NOTES_LIMIT) {
          return { state: { ...state, hint: `comments are too long (${text.length} of ${NOTES_LIMIT}) - delete some` }, handled: true };
        }
        return { ...same, send: { ...sendOf(frame), picks: [], ...(text && { notes: text }) } };
      }
      return openReply(state);
    }
    if (frame.kind !== 'choices') return { state, handled: eaten };

    const qs = questionsOf(frame);
    if (arrow) {
      if (!qs.length) return same;
      // Все отвечены — Send ещё одна остановка круга, после последнего вопроса.
      const stops = qs.length + (!frame.readOnly && allAnswered(qs, state.picks, notes) ? 1 : 0);
      const i = sendFocused(state, notes) ? qs.length : qs.findIndex(q => q.n === state.current);
      const at = (i + (key === 'ArrowUp' ? -1 : 1) + stops) % stops;
      return { state: { ...state, current: qs[at]?.n ?? state.current, onSend: at === qs.length, hint: '' }, handled: true };
    }
    // Цифра — тот же вариант, что и буква: 1–9 это a–i (Стас 09.12).
    if (/^([a-z]|[1-9])$/i.test(key)) {
      const letter = /\d/.test(key) ? 'abcdefghi'[Number(key) - 1] : key.toLowerCase();
      return choose(state, letter, notes, key.toLowerCase(), shift);
    }
    if (key === 'Backspace') {
      if (!state.picks.length) return same;
      const last = state.picks[state.picks.length - 1];
      return { state: { ...state, picks: state.picks.slice(0, -1), current: last.n, onSend: false, hint: '' }, handled: true };
    }
    if (key === 'Enter') {
      const text = notesText(notes);
      const no = hint => ({ state: { ...state, hint }, handled: true });
      if (!state.picks.length && !text && !tells(state)) return no('choose an answer');
      if (text && annotateRefusal(frame)) return no(annotateRefusal(frame));
      if (text.length > NOTES_LIMIT) return no(`comments are too long (${text.length} of ${NOTES_LIMIT}) - delete some`);
      const picks = state.picks.slice().sort((a, b) => a.n - b.n).map(p => ({ n: p.n, letter: p.letter, ...(p.auto && { auto: true }) }));
      return { ...same, send: { ...sendOf(frame), picks, ...(text && { notes: text }) } };
    }
    return { state, handled: key.length === 1 };
  }

  /**
   * Клик мышью — те же действия, что у клавиш: вариант (`q` + `letter`),
   * вопрос (`q`), пункт диалога (`option`), кнопка Send (`send`); `mark` —
   * клик с Shift. Своей отправки у мыши нет. Клик по варианту идёт в `choose`, а не в `onKey`:
   * там `q`, `w`, `e`, `r` — действия, а кликнутый вариант всегда выбирается.
   */
  function onClick(state, target, notes = []) {
    if (target.send) return onKey(state, 'Enter', notes);
    const kind = state.frame?.kind;
    if (kind === 'dialog' && target.option !== undefined) return onKey(state, String(target.option));
    if (kind !== 'choices' || !questionsOf(state.frame).some(q => q.n === target.q)) return { state, handled: false };
    const at = { ...state, current: target.q, hint: '' };
    if (!target.letter) return { state: { ...at, onSend: false }, handled: true };
    const letter = String(target.letter).toLowerCase();
    const out = choose(at, letter, notesFor(notes, state.frame), letter, target.mark);
    // Ctrl+клик (Стас 27.12): отвечены все — отправить сразу; остаться — дело страницы.
    return target.stay && !out.send && out.state.onSend ? onKey(out.state, 'Enter', notes) : out;
  }

  /**
   * Соседняя ждущая по `frame.waiting` менеджера, по кругу, без текущей.
   *
   * По кадру менеджера, а не по списку пикера: только что отвеченная сессия
   * остаётся ждущей в списке ещё около трёх секунд, а из `waiting` менеджер её уже
   * убрал. Текущей в `waiting` нет (её только что ответили) — вперёд значит
   * первая в списке, назад — последняя. Порядок задаёт менеджер: по давности,
   * самая давняя первая, с `includeSeen` и без.
   *
   * `skip` — id, которые человек уже разобрал в этом заходе (`q`, `w`): отметка
   * `q` уходит без ожидания, и следующий кадр ещё несёт отмеченную сессию.
   * Они не соседи ни вперёд, ни назад; остались только они — соседа нет, и
   * вызывающий решает, закрывать пикер или подсказать «nobody else is waiting».
   */
  function neighbour(frame, currentId, dir, skip = []) {
    const skipped = new Set(skip);
    const ids = (Array.isArray(frame?.waiting) ? frame.waiting : []).map(w => w && w.id)
      .filter(id => id && (id === currentId || !skipped.has(id)));
    const i = ids.indexOf(currentId);
    const others = ids.filter(id => id !== currentId);
    if (!others.length) return null;
    if (i < 0) return dir < 0 ? ids[ids.length - 1] : ids[0];
    return ids[(i + (dir < 0 ? -1 : 1) + ids.length) % ids.length];
  }

  /** Само сообщение кадра: по нему тихий кадр узнаёт новый ответ. */
  const contentOf = f => JSON.stringify([f.kind, f.text, f.questions, f.message, f.dialog]);
  /**
   * Всё видимое — с причиной. Отдельно от сообщения: у пропавшего окна менеджер с минуту отдаёт
   * тот же вопрос с «окна нет», и это не новый ответ.
   */
  const shownOf = f => `${contentOf(f)} ${f.reason}`;
  const shut = f => !!(f.closed || f.resumable);
  /** Показан последний ответ, а не прошлый: `latest` ставит страница кадру, спрошенному без `entry`. */
  const isLatest = f => f.latest === true || !f.history?.next;

  /**
   * Тихий кадр (раз в 5 с, без `entry`) поверх показанного. Текст под чтением не
   * подменяется: тело берётся (`took`), только когда терять нечего — «никто не
   * ждёт» и «сессия работает» без набранного. `typed` — есть несданный текст.
   */
  function mergeQuiet(state, next, { typed = false } = {}) {
    const was = state.frame || {};
    if (was.loading || (!was.id && !was.version)) return { state, took: false };
    // Причина отказа отправки (`failed` из onResult) держится до действия или нового ответа той же сессии.
    const take = () => {
      const { failed, hint } = state;
      const keep = failed && hint === failed.hint && next.id === failed.id
        && (next.kind === 'none' || contentOf(next) === failed.content);
      return { state: { ...initialState(next), ...(keep && { hint, failed }) }, took: true };
    };
    if (!was.id && next.id) return take();
    const { newer, ...kept } = was;
    const frame = { ...kept, waiting: next.waiting };
    const out = () => ({ state: { ...state, frame }, took: false });
    if ((was.id || null) !== (next.id || null)) return out();
    const idle = was.kind === 'none' && !state.reply && !typed;
    if (shownOf(was) === shownOf(next)) {
      // У работающей новая версия при той же причине — вышло новое сообщение: тело берётся (лог
      // перечитает страница), а прежнее сообщение стоит, пока читается.
      return { state: { ...state, frame: { ...next, ...(was.last !== undefined && { last: was.last }) } }, took: idle && was.version !== next.version };
    }
    // Вернулось то, с чего был отказ: это не новый ответ, а набранное идёт за сессией.
    const back = was.kind === 'none' && !state.reply && next.kind !== 'none' && state.failed?.content === contentOf(next);
    if (idle || back) return take();
    const latest = isLatest(was);
    if (latest && next.kind !== 'none' && contentOf(was) !== contentOf(next)) frame.newer = true;
    if (shut(next) || shut(was)) {
      // Прошлому ответу права последнего не раздаются: только метка.
      if (latest) for (const k of ['closed', 'resumable', 'readOnly', 'reason', 'notesOk', 'closedUnread']) frame[k] = next[k];
      else if (shut(next)) frame.closed = true;
    }
    return out();
  }

  /** Разобранная сессия, ушедшая из очереди, забывается: придёт снова — снова в очереди. */
  function forgetDone(done, waiting) {
    const ids = new Set((waiting || []).map(w => w && w.id));
    for (const id of done) if (!ids.has(id)) done.delete(id);
  }

  /**
   * Ответ менеджера на отправку → новое состояние и куда идти.
   *
   * `sent` у диалога, который продолжается (следующий вопрос той же сессии),
   * всегда остаётся: переход к соседней бросил бы диалог на полпути.
   */
  function onResult(state, reply, afterSend, sent, skip = []) {
    const r = reply || {};
    // Ответ на отправку по кадру, которого на экране уже нет (Tab, Esc,
    // новый показ): не трогать текущий кадр и никуда не переходить.
    const f = state.frame || {};
    if (sent && (f.id !== sent.id || f.version !== sent.version || f.entry !== sent.entry)) return { state, late: true };
    if (r.error === 'stale') {
      const next = keepReply(initialState(r.frame || state.frame), state);
      return { state: { ...next, hint: takesReply(next.frame) ? 'the answer changed' : 'questions changed' } };
    }
    if (r.result === 'sent') {
      const frame = r.frame || state.frame;
      // `queued` — напечатано работающей сессии, в очередь поставил сам Claude Code.
      const next = { ...initialState(frame), hint: r.queued ? 'queued' : '' };
      const sameId = state.frame && frame && frame.id === state.frame.id;
      if (frame && frame.kind === 'dialog' && sameId) return { state: next, go: 'stay' };
      if (afterSend === 'close') return { state: next, go: 'close' };
      if (afterSend === 'stay') return { state: next, go: 'stay' };
      const other = neighbour(frame, state.frame && state.frame.id, 1, skip);
      return { state: next, go: other ? 'next' : 'nobody' };
    }
    if (r.result === 'refused' || r.result === 'unclear') {
      // После неясного запуска менеджер отдаёт `none` без поля: набранное и выбор
      // остаются на прежнем кадре.
      if (f.resumable && r.frame && !takesText(r.frame)) return { state: { ...state, hint: reasonText(r.reason) } };
      // Набранное остаётся и при отказе, и при неясном исходе (B, PR #128):
      // второго ответа это не печатает — менеджер перед печатью сверяет, что
      // поле ввода сессии пусто, и повтор получит отказ «поле ввода не пустое».
      const next = keepReply(initialState(r.frame || state.frame), state);
      // Кадр отказа бывает `none`, и тихий кадр берёт вопросы заново: причина должна это пережить.
      const hint = reasonText(r.reason);
      return { state: { ...next, hint, failed: { id: f.id, content: contentOf(f), hint } } };
    }
    return { state: { ...state, hint: reasonText(r.error || r.reason) || 'unexpected reply' } };
  }

  /** Отказ `session end` → причина для подсказки; незнакомая — как есть. */
  const END_REASONS = {
    busy: 'busy', 'not-running': 'not running', 'pid-mismatch': 'pid mismatch',
    'unknown-session': 'unknown session', timeout: 'timed out', unavailable: 'claude is not answering',
  };

  function endReasonText(reply) {
    const r = reply || {};
    return END_REASONS[r.error] || r.why || r.error || 'no answer';
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Веб-ссылка `http://` или `https://` (строка уже экранирована `esc()`). */
  function isHttpUrl(escapedUrl) {
    if (!escapedUrl || /[\s\u0000-\u001f\u007f]/.test(escapedUrl) || /&(?:lt|gt|quot|#39);/i.test(escapedUrl)) return false;
    return /^https?:\/\/[^/\s?#]+/i.test(escapedUrl.replace(/&amp;/g, '&'));
  }

  /** Обратное к `esc`; `&amp;` последней, иначе `&amp;lt;` стал бы `<`. */
  function unesc(s) {
    return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  }

  /** Ссылка на файл этой машины, или null: `pathOf` получает неэкранированный текст. */
  function pathHtml(escaped, label, pathOf, explicit) {
    // `explicit` — адрес из `[…](…)`: там путь назван ссылкой, а не угадывается в тексте.
    const path = pathOf ? pathOf(unesc(escaped), explicit) : null;
    return path ? `<span class="md-link" data-path="${esc(path)}" title="${esc(path)}">${label}</span>` : null;
  }

  /** Ссылка на открытую сессию, или null: `sessionOf` получает неэкранированное имя без `@`. */
  function sessionHtml(escaped, label, sessionOf) {
    const name = unesc(escaped).replace(/^@/, '');
    // Пустое имя — одинокий `@`: безымянные сессии приходят с `title: ''`.
    const id = name && sessionOf ? sessionOf(name) : null;
    return id ? `<span class="md-link" data-session="${esc(id)}" title="focus ${esc(name)}">${label}</span>` : null;
  }

  /** Имя заметки без подписи: `#` перед заголовком — серым; `#` из `&#39;` — не он. */
  const noteLabel = note => note.replace(/(?<!&)#/g, '<span class="md-hash">#</span>');

  /** Ссылка на заметку вольта (`open_note`); `note` уже экранирован. */
  const wikiHtml = (note, label, vault) => `<span class="md-link" data-note="${note}" data-vault="${esc(vault)}" title="${note}">${label}</span>`;

  /**
   * Разметка ссылки без `<a>`: переход возможен лишь через `data-url` для http(s)
   * и `data-path` для пути.
   */
  function linkHtml(text, escapedUrl, pathOf) {
    const label = text || escapedUrl;
    const web = isHttpUrl(escapedUrl);
    const file = web ? null : pathHtml(escapedUrl, label, pathOf, true);
    if (file) return file;
    const data = web ? ` data-url="${escapedUrl}"` : '';
    return `<span class="md-link"${data} title="${escapedUrl}">${label}</span>`;
  }

  function countChar(s, ch) {
    let n = 0;
    for (let i = 0; i < s.length; i++) if (s[i] === ch) n++;
    return n;
  }

  /** Отделяет хвостовую пунктуацию и несбалансированные закрывающие скобки от голого URL. */
  function splitUrlTail(raw) {
    let url = raw;
    let tail = '';
    for (;;) {
      const last = url[url.length - 1];
      if (!last) break;
      if ('.,:!?'.includes(last)) {
        tail = last + tail;
        url = url.slice(0, -1);
      } else if (last === ';' && !url.endsWith('&amp;')) {
        tail = last + tail;
        url = url.slice(0, -1);
      } else if (
        (last === ')' && countChar(url, ')') > countChar(url, '('))
        || (last === ']' && countChar(url, ']') > countChar(url, '['))
        || (last === '}' && countChar(url, '}') > countChar(url, '{'))
      ) {
        tail = last + tail;
        url = url.slice(0, -1);
      } else {
        break;
      }
    }
    return [url, tail];
  }

  /** `splitUrlTail` плюс конец выделения: для пути и имени, стоящих внутри `**…**` или `_…_`. */
  function splitTail(match, at, line) {
    let [body, tail] = splitUrlTail(match);
    // `*` и `_` в хвосте — конец выделения, только если оно открыто раньше:
    // иначе это маска (`shot_*`) или часть имени (`__init__`).
    const mark = /(\*+|_+)$/.exec(body)?.[1];
    if (mark && line.slice(0, at).includes(mark) && !body.endsWith(`/${mark}`)) {
      // Под выделением могла остаться своя пунктуация: `**~/a.png:**`.
      const [cut, more] = splitUrlTail(body.slice(0, -mark.length));
      body = cut;
      tail = more + mark + tail;
    }
    return [body, tail];
  }

  // Код: закрывает серия той же длины, так внутри него живёт сама кавычка.
  const CODE_RE = /(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)/g;
  const URL_RE = /(?<![\p{L}\p{N}_])https?:\/\/(?:&amp;|(?!&(?:lt|gt|quot|#39);)[^\s\u0000])+/giu;
  const MENTION_RE = /(?<![\p{L}\p{N}_./@-])@(?:&amp;|(?!&(?:lt|gt|quot|#39);)[^\s\u0000«»“”…,—])+/gu;
  const QUESTION_RE = new RegExp([CODE_RE, URL_RE, MENTION_RE].map(r => r.source).join('|'), 'giu');

  /**
   * Имена сессий в экранированном тексте вопроса и варианта: `onName(имя, подпись)`
   * отдаёт разметку или null. Код и URL разбираются, чтобы `@` внутри них не стал
   * упоминанием.
   */
  function replaceNames(escaped, onName) {
    return escaped.replace(QUESTION_RE, (match, ticks, code, at, line) => {
      if (ticks) return onName(ticks.length > 1 ? code.trim() : code, match) || match;
      if (match[0] !== '@') return match;
      const [mention, tail] = splitTail(match, at, line);
      const html = onName(mention, mention);
      return html ? html + tail : match;
    });
  }

  /**
   * Текст вопроса и варианта: только имена сессий, теми же правилами, что в тексте хода.
   * Markdown тут нет — кавычки кода видны.
   */
  function namesHtml(text, sessionOf) {
    return replaceNames(esc(text), (name, label) => sessionHtml(name, label, sessionOf));
  }

  // Щит «разрешить» (Стас 25.12): вопрос-разрешение о вставке строки в окно сессии.
  const CONFIRM_RE = /\((?:ок|ok)\)/i;
  /** `message` для разборов, которым письмо человеку не нужно: блок пропадает. */
  const noCard = () => '';
  const PASTE_RE = /(?<!\p{L})(?:встав|paste|insert)/iu;

  /**
   * Вопросы кадра, которым положен щит: `[{ n, name, target, command }]`, `target` —
   * id сессии. Блоков кода в `message` ровно столько, сколько таких вопросов, и пары
   * идут по порядку; не сошлось — щитов нет.
   */
  function allowsOf(frame, sessionOf) {
    const message = typeof frame?.message === 'string' ? frame.message.trimEnd() : '';
    // Хук режет `message` до 16 КБ и ставит `…`: обрезанную команду не шлём.
    if (frame?.readOnly || !sessionOf || message.endsWith('…')) return [];
    const asking = [];
    for (const q of questionsOf(frame)) {
      const a = (q.options || []).find(o => String(o.letter).toLowerCase() === 'a');
      if (!CONFIRM_RE.test(q.text || '') || !PASTE_RE.test(`${q.text}\n${a?.text || ''}`)) continue;
      const names = new Set();
      replaceNames(esc(q.text), name => {
        if (name.startsWith('@') && name.length > 1) names.add(unesc(name.slice(1)));
        return null;
      });
      if (names.size) asking.push({ n: q.n, a, names: [...names] });
    }
    if (!asking.length) return [];
    // Блоки — из готовой разметки: уходит то, что показано. Блок `message` — письмо
    // человеку, в чужой терминал не идёт.
    const commands = [...markdown(message, undefined, undefined, undefined, undefined, undefined, noCard).matchAll(/<code>([^<]*)<\/code><\/pre>/g)].map(m => blockText(unesc(m[1])));
    if (commands.length !== asking.length) return [];
    return asking.flatMap(({ n, a, names }, i) => {
      const target = a && names.length === 1 && sessionOf(names[0]);
      return target && target !== frame.id && commands[i] ? [{ n, name: names[0], target, command: commands[i] }] : [];
    });
  }

  /** Пусто — в кадр сессии `target` можно печатать, иначе причина для подсказки. */
  function allowRefusal(frame, target) {
    const f = frame || {};
    if (f.id !== target) return 'the manager returned another session';
    if (f.kind === 'dialog') return 'a dialog is open';
    // Щит печатает в живую сессию: поднимать ради команды закрытую не просили.
    if (f.notesOk === true && !f.readOnly) return f.resumable ? 'the session is closed' : '';
    return reasonText(f.reason) || 'update windows11-manager';
  }

  /** Команда ушла: `a` на вопрос `n`; отвечены все — сразу отправка. */
  function allowAnswered(state, n, notes = []) {
    const seen = notesFor(notes, state.frame);
    const out = choose({ ...state, current: n, hint: '' }, 'a', seen);
    const picked = out.state.picks.some(p => p.n === n && p.letter === 'a');
    return !out.send && picked && allAnswered(questionsOf(state.frame), out.state.picks, seen) ? onKey(out.state, 'Enter', notes) : out;
  }

  // Кнопки в конце вопроса (Стас 25.12): одна высота 1em и линия 1.5 — символы шрифта
  // на Windows выходили разными. Ширина — по viewBox; текстовых узлов нет.
  const icon = (x, width, ...paths) => `<svg style="width:${width / 16}em" viewBox="${x} 0 ${width} 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths.map(d => `<path d="${d}"/>`).join('')}</svg>`;
  const ALLOW_ICON = icon(1.75, 12.5, 'M8 2 13.5 4V8c0 3.1-2.3 5.1-5.5 6C4.8 13.1 2.5 11.1 2.5 8V4Z', 'm5.6 8 1.7 1.7 3.1-3.3');
  const OWN_ICON = icon(1.25, 13.5, 'M2 14l.9-3.7 7.8-7.8a1.7 1.7 0 0 1 2.4 0l.4.4a1.7 1.7 0 0 1 0 2.4L5.7 13.1Z', 'm9.5 3.7 2.8 2.8');
  const ASK_ICON = icon(3.75, 8.5, 'M4.5 5.5a3.5 3.5 0 1 1 5.3 3C8.6 9.2 8 9.8 8 10.9', 'M8 14v0');

  /** Щит и его подсказка; её текст — атрибутами, их выводит CSS. */
  function allowHtml({ n, name, command }, state) {
    return `<button type="button" class="ans-allow${state ? ` ${state}` : ''}" data-q="${esc(n)}" aria-label="Send the command to @${esc(name)} and answer ${esc(n)}a">${ALLOW_ICON}</button>`
      + `<span class="ans-tip" data-to="Send to @${esc(name)}, then answer ${esc(n)}a" data-command="${esc(command)}"></span>`;
  }

  // `[[Имя]]`, `[[Имя|подпись]]`, `[[Имя#Заголовок]]`. Пробел по краям имени — это bash
  // `[[ -f a ]]`, двоеточие в начале — класс `[[:space:]]`.
  const WIKI = String.raw`\[\[(?![\s#|:])([^[\]|\\\u0000]+)(?<!\s)(?:\\?\|([^[\]]+))?\]\]`;
  const WIKI_RE = new RegExp(WIKI, 'g');
  const WIKI_CODE_RE = new RegExp(`^${WIKI}$`);

  /**
   * Строка внутри блока: `код`, ссылка, голый URL, путь или `@имя` сессии, жирный, курсив.
   * Получает уже экранированный текст. Код и ссылки прячутся в заглушки, чтобы
   * звёздочки и подчёркивания в них не разбирались. `vault` — вольт сессии, пусто —
   * `[[…]]` остаётся текстом.
   */
  function inline(escaped, pathOf, sessionOf, vault, imageOf) {
    const kept = [];
    const keep = html => `\u0000${kept.push(html) - 1}\u0000`;
    const back = s => s.replace(/\u0000(\d+)\u0000/g, (_, i) => back(kept[i]));
    return back(escaped
      .replace(CODE_RE, (_, ticks, code) => keep(`<code>${ticks.length > 1 ? code.trim() : code}</code>`))
      // Картинки рисует только окно View (`imageOf`); до ссылок — иначе от
      // `![a](b)` остался бы `!` и ссылка.
      .replace(IMAGE_RE, (match, alt, src) => {
        const html = imageOf ? imageOf(unesc(src), unesc(alt)) : null;
        return html ? keep(html) : match;
      })
      // Перехода внутри webview нет намеренно: http(s) открывает оболочка по `data-url`.
      .replace(/\[([^[\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)\)/g, (_, text, url) => keep(linkHtml(text, url, pathOf)))
      // После ссылок: заметка из адреса `[…](…)` развернулась бы внутрь атрибута.
      .replace(WIKI_RE, (match, note, label) => (vault ? keep(wikiHtml(note, label || noteLabel(note), vault)) : match))
      // Код-заметка, код-путь и код-имя сессии оборачиваются после ссылок: код из подписи `[…](url)`
      // к этому месту уже внутри неё и своей ссылки не получает.
      .replace(/\u0000(\d+)\u0000/g, (slot, i) => {
        const code = /^<code>(.*)<\/code>$/.exec(kept[i]);
        if (!code) return slot;
        const wiki = vault && WIKI_CODE_RE.exec(code[1]);
        kept[i] = wiki ? wikiHtml(wiki[1], `<code>${wiki[2] || noteLabel(wiki[1])}</code>`, vault)
          : pathHtml(code[1], kept[i], pathOf) || sessionHtml(code[1], kept[i], sessionOf) || kept[i];
        return slot;
      })
      // Голые URL — до жирного и курсива, чтобы `_` и `*` в адресе не стали `<em>`.
      .replace(URL_RE, match => {
        const [url, tail] = splitUrlTail(match);
        return isHttpUrl(url) ? keep(linkHtml(url, url)) + tail : match;
      })
      // Голый путь: `file:///…`, `~/…` или от корня, не из середины слова и не после схемы.
      .replace(/(?<![\p{L}\p{N}_./~:-])(?:file:\/\/(?:localhost)?\/|~?\/)(?:&amp;|(?!&(?:lt|gt|quot|#39);)[^\s\u0000«»“”…])+/giu, (match, at, line) => {
        const [path, tail] = splitTail(match, at, line);
        const html = pathHtml(path, path, pathOf);
        return html ? keep(html) + tail : match;
      })
      // `@имя` — после голых путей: почта `a@b` и `@` внутри пути не упоминание.
      .replace(MENTION_RE, (match, at, line) => {
        const [mention, tail] = splitTail(match, at, line);
        const html = sessionHtml(mention, mention, sessionOf);
        return html ? keep(html) + tail : match;
      })
      // Тройные раньше двойных: иначе теги перекрестились бы.
      .replace(/\*\*\*(?=\S)(.+?)(?<=\S)\*\*\*/g, '<strong><em>$1</em></strong>')
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
      // Соседи не буква и не цифра: `*.js и *.ts`, `__init__`, `a_b_c` — текст.
      .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*]*[^\s*])\*(?![\p{L}\p{N}*])/gu, '<em>$1</em>')
      .replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]*[^\s_])_(?![\p{L}\p{N}_])/gu, '<em>$1</em>'));
  }

  /** `![подпись](путь)`: пробелы в пути — можно, подпись в кавычках отрежет `imageOf`. */
  const IMAGE_RE = /!\[([^[\]]*)\]\(((?:[^()\n]|\([^()\n]*\))*)\)/g;

  /**
   * Строка таблицы → ячейки. Делит по `|` вне кода (серия кавычек до такой же
   * серии) и без `\|`; пустые крайние от внешних `|` отбрасывает. Получает уже
   * экранированный текст и делит ДО `inline`: после него код с `|` не отличить.
   */
  function splitRow(line) {
    const s = line.trim();
    const cells = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
      if (c === '`') {
        let n = 1;
        while (s[i + n] === '`') n++;
        const close = s.indexOf('`'.repeat(n), i + n);
        // Серия длиннее закрывающей — не она: ищем ровно такую же.
        let end = close;
        while (end >= 0 && (s[end + n] === '`' || s[end - 1] === '`')) end = s.indexOf('`'.repeat(n), end + 1);
        if (end >= 0) {
          cur += s.slice(i, end + n).replace(/\\\|/g, '|');
          i = end + n - 1;
        } else { cur += s.slice(i, i + n); i += n - 1; }
        continue;
      }
      if (c === '|') { cells.push(cur); cur = ''; continue; }
      cur += c;
    }
    cells.push(cur);
    if (s.startsWith('|')) cells.shift();
    if (cells.length && !cells[cells.length - 1].trim() && s.endsWith('|')) cells.pop();
    return cells.map(c => c.trim());
  }

  /** Строка цитаты после `esc`: знак `>` и один пробел за ним. */
  const QUOTE = /^\s*&gt; ?/;

  /**
   * Таблица GFM с позиции `i`: заголовок и разделитель (`:?-+:?`, столько же
   * колонок, `|` в обеих строках), дальше тело до пустой строки или строки без
   * `|`. Не таблица — null, и строка остаётся абзацем.
   */
  function table(lines, i, pathOf, sessionOf, vault, imageOf) {
    const head = lines[i];
    const sep = lines[i + 1];
    if (sep == null || !head.includes('|') || !sep.includes('|')) return null;
    const heads = splitRow(head);
    const seps = splitRow(sep);
    if (!heads.length || heads.length !== seps.length || !seps.every(c => /^:?-+:?$/.test(c))) return null;
    const align = seps.map(c => (c.startsWith(':') ? (c.endsWith(':') ? 'center' : 'left') : (c.endsWith(':') ? 'right' : '')));
    const cell = (tag, text, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${inline(text, pathOf, sessionOf, vault, imageOf)}</${tag}>`;
    const rows = [];
    let next = i + 2;
    while (next < lines.length && lines[next].trim() && lines[next].includes('|') && !QUOTE.test(lines[next])) {
      const cells = splitRow(lines[next++]);
      rows.push(`<tr>${heads.map((_, k) => cell('td', cells[k] || '', k)).join('')}</tr>`);
    }
    return {
      next,
      html: `<div class="md-table"><table><thead><tr>${heads.map((t, k) => cell('th', t, k)).join('')}</tr></thead>`
        + `${rows.length ? `<tbody>${rows.join('')}</tbody>` : ''}</table></div>`,
    };
  }

  /**
   * Кнопка копирования блока кода. Обе иконки лежат сразу, какая видна — решает класс
   * `done`. Ни одного текстового узла: их читают цитаты Alt+Q (`answersTextNodes`).
   */
  const COPY_BUTTON = '<button type="button" class="ans-copy" aria-label="Copy">'
    + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5v-2A1 1 0 0 0 9.5 2.5h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2"/></svg>'
    + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3.2L13 5"/></svg>'
    + '</button>';

  /** Текст блока для отправки: без пустых строк по краям, отступ первой строки цел. */
  const blockText = raw => String(raw).replace(/^(?:\s*\n)+|\s+$/g, '');

  // Кнопка «compact, then continue» (Стас 27.12): в строке перед блоком оба слова.
  // `compact` — отдельное слово: `AUTO_COMPACT` и `compact-run` не в счёт.
  const COMPACT_RE = /(?<![\p{L}\p{N}_-])compact(?![\p{L}\p{N}_-])/iu;
  const PROMPT_RE = /(?<![\p{L}\p{N}_])(?:промпт|prompt)/iu;

  /** Что отправить из блока после `/compact`, или `''`. `text` — уже экранированный. */
  function compactPrompt(before, text) {
    return COMPACT_RE.test(before) && PROMPT_RE.test(before) ? blockText(unesc(text)) : '';
  }

  /**
   * Compact перед выполнением плана (Стас 29.12): на вопрос `(ок)` выбран первый
   * вариант, а в сообщении лежит промпт после compact — вместо обычной отправки
   * `/compact`, затем ответ и промпт одним сообщением. `send` — то, что ушло бы
   * без этого, `from` — настройка `autoCompact.beforeRun`, 0 выключает.
   * `{ prompt, body }` или null — отправка идёт как обычно.
   */
  function compactBeforeRun(frame, send, row, from) {
    if (!from || row?.autoCompact === false || !(row?.agentContextTokens >= from)) return null;
    if (frame?.kind !== 'choices' || !frame.compactOk || frame.readOnly) return null;
    // Посреди хода менеджер `/compact` отклоняет целиком, а обычный ответ встаёт
    // в очередь. Кадр и строка отстают по-разному — хватает любого из двух.
    if (frame.state === 'active' || row.agentState === 'active') return null;
    // Прошлый ответ истории и отправка с комментарием (правкой) — как обычно.
    if (frame.history?.index < frame.history?.total || send.notes) return null;
    const qs = questionsOf(frame);
    const picked = new Map(send.picks.map(p => [p.n, p.letter]));
    const confirms = qs.filter(q => CONFIRM_RE.test(q.text || ''));
    if (!confirms.length || !qs.every(q => picked.has(q.n))) return null;
    if (!confirms.every(q => picked.get(q.n) === String(q.options?.[0]?.letter).toLowerCase())) return null;
    const prompts = [];
    markdown(frame.message || '', undefined, undefined, undefined, undefined, prompt => {
      if (prompt) prompts.push(prompt);
      return '';
    }, noCard);
    if (prompts.length !== 1) return null;
    // Первая строка — как печатает менеджер (`1a 2b!`), затем пустая: по ней
    // такие отправки находят в транскриптах.
    const line = send.picks.map(p => `${p.n}${p.letter}${p.auto ? '!' : ''}`).join(' ');
    const notes = `${line}\n\n${prompts[0]}`;
    if (notes.length > NOTES_LIMIT) return null;
    return { prompt: prompts[0], body: { ...send, picks: [], notes, compactFirst: true } };
  }

  // Строки блока вопроса: номер и вариант.
  const QUESTION_LINE = /^(?:\*\*\d+\.\*\*|- [a-z]\) )/;

  /**
   * Ключ состояния кнопки: сессия, сообщение, блок — тот же промпт в новом
   * сообщении отправляется снова. Один ход `review` несёт целиком (`text`), а
   * `choices` — без строк вопросов (`message`): их и пустые строки выкидываем.
   */
  function compactKey(frame, block) {
    const body = bodyLines((frame?.kind === 'review' ? frame.text : frame?.message) || '');
    return JSON.stringify([frame?.id, body.join('\n'), block]);
  }

  /** Строки хода без пустых и строк вопросов: одни и те же у `choices` и `review`. */
  const bodyLines = text => String(text).split('\n').map(line => line.trim()).filter(line => line && !QUESTION_LINE.test(line));

  /** Обе иконки сразу, как у копирования: какая видна — решает класс. Без текстовых узлов. */
  const compactButton = state => `<button type="button" class="ans-compact${state ? ` ${state}` : ''}" aria-label="Compact, then send this prompt">`
    + `${icon(0, 24, 'M2 2.5 5 5.5l3-3M2 13.5l3-3 3 3M1.5 8h7M12.5 8h9M18 4.5 21.5 8 18 11.5')}${icon(0, 16, 'M3 8.5l3.2 3.2L13 5')}</button>`;

  /**
   * Маленький markdown для последнего комментария агента: абзацы, заголовки,
   * списки, цитаты, таблицы, блоки кода и `inline`. Весь текст экранируется **до** разбора —
   * CSP у окна выключен, и тег из сообщения выполнился бы.
   */
  function markdown(text, pathOf, sessionOf, vault, imageOf, compact, message) {
    return blocks(esc(String(text).replace(/\u0000/g, '')).split(/\r?\n/), pathOf, sessionOf, 0, vault, imageOf, compact, message);
  }

  /** Блоки уже экранированных строк; `depth` — сколько цитат вокруг них. */
  function blocks(lines, pathOf, sessionOf, depth, vault, imageOf, compact, message) {
    const out = [];
    let para = [];
    let item = null;
    let code = null;
    // Отступы родителей текущего пункта: глубина — их число. Делить пробелы на
    // два нельзя, у вложенного под `9.` и под `10.` их разное число.
    let indents = [];
    const flush = () => {
      if (para.length) out.push(`<p>${para.map(line => inline(line, pathOf, sessionOf, vault, imageOf)).join('<br>')}</p>`);
      if (item) out.push(`<div class="md-li md-d${item.depth}"><span class="md-m">${item.mark}</span><span>${inline(item.text.join(' '), pathOf, sessionOf, vault, imageOf)}</span></div>`);
      para = [];
      item = null;
    };
    // `compact` и `message` в цитату не передаются: кнопка и карточка — только у
    // блока верхнего уровня.
    const pre = closed => {
      const text = code.lines.join('\n');
      // Карточка сообщения человеку: закрытая ограда `message` без отступа —
      // с отступом она в пункте списка. Текст отдаётся сырым.
      // Параметры метки (`message to=@login`) разбирает сама карточка.
      const tag = closed && message && code.indent === 0 && /^message(\s|$)/.test(code.lang) ? unesc(code.lang) : '';
      const card = tag ? message(blockText(unesc(text)), tag) : null;
      if (card != null) { out.push(card); return; }
      const button = closed && compact ? compact(compactPrompt(code.before, text)) : '';
      out.push(`<pre>${button}${COPY_BUTTON}<code>${text}</code></pre>`);
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let tbl;
      if (code) {
        const t = line.trim();
        // С четырёх пробелов это содержимое, а не конец, — кроме блока в
        // списке, открытого ещё глубже.
        const closes = t.startsWith(code.fence) && /^(`+|~+)$/.test(t) && line.search(/\S/) <= Math.max(3, code.indent);
        if (closes) { pre(true); code = null; }
        else code.lines.push(line);
        continue;
      }
      // Предел вложенности: строка из тысяч `>` переполнила бы стек.
      if (depth < 3 && QUOTE.test(line)) {
        flush();
        if (!/^\s/.test(line)) indents = [];
        const inner = [];
        while (i < lines.length && QUOTE.test(lines[i])) inner.push(lines[i++].replace(QUOTE, ''));
        i--;
        out.push(`<blockquote>${blocks(inner, pathOf, sessionOf, depth + 1, vault, imageOf)}</blockquote>`);
        continue;
      }
      const fence = line.match(/^\s*(?:(`{3,})([^`]*)|(~{3,})(.*))$/);
      const head = line.match(/^(#{1,6})\s+(.*)/);
      const li = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)/);
      if (fence) {
        flush();
        const [, ticks, info, tildes, rest] = fence;
        code = { fence: ticks || tildes, lang: (info ?? rest).trim(), indent: line.search(/\S/), before: lines.slice(0, i).findLast(l => l.trim()) || '', lines: [] };
      }
      else if (!line.trim()) flush();
      else if (head) {
        flush();
        indents = [];
        // Документ (окно View) различает уровни размером, ход агента — нет.
        const level = imageOf ? ` md-h${Math.min(3, head[1].length)}` : '';
        out.push(`<div class="md-h${level}">${inline(head[2], pathOf, sessionOf, vault, imageOf)}</div>`);
      }
      else if (li) {
        flush();
        while (indents.length && indents[indents.length - 1] >= li[1].length) indents.pop();
        item = { depth: Math.min(3, indents.push(li[1].length) - 1), mark: /\d/.test(li[2]) ? li[2] : '•', text: [li[3]] };
      } else if (item && /^\s/.test(line)) item.text.push(line.trim());
      else if ((tbl = table(lines, i, pathOf, sessionOf, vault, imageOf))) {
        // Таблица прерывает абзац; в пункте (с отступом) её нет — выше.
        flush();
        indents = [];
        out.push(tbl.html);
        i = tbl.next - 1;
      }
      else {
        if (item) flush();
        // Абзац с отступом — продолжение пункта, вложенность за ним та же.
        if (!/^\s/.test(line)) indents = [];
        para.push(line);
      }
    }
    flush();
    if (code) pre();
    return out.join('');
  }

  function nav(action, label) {
    return `<span class="ans-nav" data-nav="${action}">${esc(String(label))}</span>`;
  }

  function waitingText(frame, html) {
    const ids = (Array.isArray(frame?.waiting) ? frame.waiting : []).map(w => w && w.id);
    if (!ids.length || frame.nobody) return '';
    const i = ids.indexOf(frame.id);
    if (html && i >= 0 && ids.length > 1) return `${nav('prev', i + 1)} of ${nav('next', ids.length)} waiting`;
    return i < 0 ? `${ids.length} waiting` : `${i + 1} of ${ids.length} waiting`;
  }

  /**
   * Правый угол шапки: очередь и весть о новом ответе. Узел в разметке пуст и
   * наполняется страницей: смена счётчика не должна переписывать панель. На
   * телефоне клавиш нет — новый ответ берёт кнопка Refresh.
   */
  function queueText(frame, phone = false, html = false) {
    const w = waitingText(frame, html);
    return [frame?.newer && (phone ? 'new answer' : html ? nav('refresh', 'new answer · ^R') : 'new answer · ^R'), w && `[${w}]`].filter(Boolean).join(' ');
  }

  /** Секунды → местное HH:MM. */
  function clock(at) {
    const d = new Date(at * 1000);
    return [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
  }

  /**
   * Сессия после вопроса ушла дальше и объявила, чего ждёт: `{ at, ask, text }`
   * или `null`. Сам вопрос из кадра не уходит (пункт менеджера живёт до ответа
   * человека), и без подсказки человек отвечает на уже снятый.
   * `text` — начало последнего ответа; у идущего хода он прежний, и его нет.
   */
  function updateOf(frame, row) {
    if (frame?.kind !== 'choices' || frame.readOnly || frame.closed || frame.resumable) return null;
    const asked = frame.history?.at;
    if (!asked || row?.waitKind !== 'external' || !(row.waitAt > asked)) return null;
    if (!row.waitAsk || row.waitAsk === '-') return null;
    return { at: row.waitAt, ask: row.waitAsk, text: (row.agentState !== 'active' && row.agentAnswer) || '' };
  }

  /** Нутро узла `.ans-update`; пустая строка — подсказки нет. */
  function updateHtml(update) {
    if (!update) return '';
    return `<div><b>${clock(update.at)}</b> · waiting for: ${esc(update.ask)}</div>`
      + (update.text ? `<div class="ans-update-text">${esc(update.text)}</div>` : '');
  }

  // Действия над сессией и выход — общие для всех кадров с id; ключ добавляется в одном месте.
  // `t status` — только когда клавиша на этом кадре работает.
  const keysAct = status => `q seen · w close · e window · s snooze · ${status ? 't status · ' : ''}^R refresh`;
  const keysChoices = act => `1-9 or letter choose · ↑↓ question · Shift+choice mark ! (decide it yourself) · Backspace undo · Enter or last choice again send · Ctrl+Enter send and stay · ${act} · Tab next · Esc close`;
  const keysDialog = act => `digit or click choose · ${act} · Tab next · Esc close`;
  const KEYS_NONE = 'Tab next · Esc close';
  const keysSeen = act => `${act} · Tab next · Esc close`;
  const keysReview = (act, draft) => `${act} · Tab next · Enter or r reply${draft ? ' (draft)' : ''} · Ctrl+Enter send and stay · Esc close`;
  const keysSend = act => `${act} · Tab next · Enter send · r reply · Ctrl+Enter send and stay · Esc close`;
  const KEYS_REPLY = 'Enter send · Ctrl+Enter send and stay · Shift+Enter new line · Tab next · Esc cancel';
  const replyCount = notes => (notes.length ? `${notes.length} comment${notes.length > 1 ? 's' : ''}` : '');

  /** Клавиши кадра под иконкой `?` — та же разметка и строка на клавишу, что в окне Ask (Стас 26.12). */
  function keysIcon(keys) {
    const text = esc(keys.split(' · ').join('\n'));
    return `<span class="ask-help" role="img" title="${text}" aria-label="${text}">?</span>`;
  }

  /** Правка и крестик комментария `i` — в списке и под вопросом. */
  const noteButtons = i => `<button type="button" class="ans-edit" data-note="${i}" title="Edit comment" aria-label="Edit comment">✎</button>`
    + `<button type="button" class="ans-del" data-note="${i}" title="Delete comment" aria-label="Delete comment">×</button>`;

  /**
   * Список комментариев под текстом хода: цитата коротко (у своего ответа её нет), комментарий, правка, крестик.
   * `saved` — строка без кнопок: на этом кадре набранное только ждёт.
   * Свои ответы на вопросы из `asked` стоят под вопросами; `data-note` — индекс в исходном массиве.
   */
  function notesHtml(notes, asked = new Set()) {
    const items = notes.map((n, i) => {
      if (!n.saved && isOwn(n) && asked.has(n.q)) return '';
      const short = shortQuote(n.quote);
      const cited = short ? `<span class="ans-quote">${esc(short)}</span> - ` : isOwn(n) ? `${n.q} - ` : '';
      return `<div class="ans-ann"><div class="ans-anntext">${cited}${esc(n.comment)}</div>${n.saved ? '' : noteButtons(i)}</div>`;
    }).join('');
    return items && `<div class="ans-anns">${items}</div>`;
  }

  /** Цитата строкой не длиннее 60 знаков. */
  function shortQuote(text) {
    const quote = String(text).replace(/\s+/g, ' ');
    return quote.length > 60 ? `${quote.slice(0, 60)}…` : quote;
  }

  /** Блок уточнения: заголовок сворачивает; пока ответа нет — `asking…`, не вышло — причина и `retry`. */
  function detailHtml(a, pathOf, sessionOf, vault) {
    const body = a.text ? `<div class="ans-msg">${markdown(a.text, pathOf, sessionOf, vault)}</div>`
      : a.error ? `<div class="ans-err">${esc(a.error)} <button type="button" class="ans-retry" data-at="${esc(a.at)}">retry</button></div>`
        : '<div class="ans-note">asking…</div>';
    const about = [a.quote && `«${shortQuote(a.quote)}»`, a.ask].filter(Boolean).join(' - ');
    return `<div class="ans-detail" data-at="${esc(a.at)}"><button type="button" class="ans-dhead" data-at="${esc(a.at)}" aria-expanded="${!a.folded}">`
      + `${a.folded ? '▸' : '▾'} ${about ? `Details: ${esc(about)}` : 'Details'}</button>${a.folded ? '' : body}</div>`;
  }

  /** Подсказка на время отправки: страница кладёт её в строку статуса. */
  const SENDING = 'sending…';
  const REOPENING = 'reopening the session…';
  const sendingText = frame => (frame?.resumable ? REOPENING : SENDING);

  /**
   * `headHtml` — готовая шапка: первая строка списка, которую собирает страница
   * (там её код, тумблеры и иконки). Пусто — сессии нет в списке, и шапка
   * запасная: имя и состояние из кадра.
   * `taskHtml` — задача сессии своей строкой под шапкой, тоже готовая.
   */
  function render(state, nowMs = Date.now(), { notes: all = [], noteKey = '', headHtml = '', actionsHtml = '', pathOf, sessionOf, vault, asks = [], canClarify = false, dimAnswered = false, allowed = () => '', logKeys = false, taskHtml = '', statusHtml = '', statusKey = false, askLast = false, compacted = () => '', messageCard = null } = {}) {
    const f = state.frame || {};
    const notes = notesFor(all, f);
    const head = [];
    if (headHtml) {
      head.push(`<span class="ans-title ans-row">${headHtml}</span>`);
    } else if (f.name || f.id) {
      head.push(`<span class="ans-title">${[esc(f.name || f.id), esc(f.state || '')].filter(Boolean).join(' · ')}</span>`);
    }
    const closed = f.closed || f.resumable;
    if (closed) head.push('<span class="ans-waiting ans-closed">closed</span>');
    const h = f.history && f.history.total > 1 ? f.history : null;
    if (h) {
      const about = [h.kind === 'log' ? 'log' : '', `${nav('older', h.index)} of ${nav('newer', h.total)}`, h.at ? clock(h.at) : ''];
      head.push(`<span class="ans-waiting ans-history">${about.filter(Boolean).join(' · ')}</span>`);
    }
    // У сессии с логом листать есть куда и без запомненных ответов (`logKeys`).
    const pages = h || logKeys ? ' · Ctrl+↑ older · Ctrl+↓ newer' : '';
    head.push('<span class="ans-waiting ans-queue"></span>', actionsHtml);
    // `.ans-steps`, `.ans-step-text` (шаги задачи) и `.ans-letters` (переписка) наполняет страница мимо
    // этой разметки, иначе отметка шага или новое письмо переписывали бы панель
    // вместе с набранным.
    const out = [`<div class="ans-head">${head.join('')}</div>`, '', '<div class="ans-steps" hidden></div>',
      '<div class="ans-step-text" hidden></div>', taskHtml && `<div class="ans-task">${taskHtml}</div>`, statusHtml, '<div class="ans-letters" hidden></div>'];
    // Кнопка compact — на кадре с `compactOk`, а после нажатия — по своему состоянию.
    const compact = prompt => {
      const sent = prompt ? compacted(prompt) : '';
      return prompt && (sent || f.compactOk) ? compactButton(sent) : '';
    };
    // Номер блока `message` — его порядок в тексте (`PickerMessages.messagesOf`).
    const cards = () => {
      let block = 0;
      return messageCard ? () => messageCard(block++) : undefined;
    };
    const turnHtml = text => markdown(text, pathOf, sessionOf, vault, undefined, compact, cards());
    const act = closed ? `q seen · e reopen · ${canSnoozeFrame(f) ? 's snooze · ' : ''}^R refresh` : keysAct(statusKey);
    const falseKey = !state.reply && falseCallOf(f) ? ' · Shift+Q false call' : '';
    // Строка под кадром: видно только состояние, клавиши — под закреплённым `?` вверху справа.
    const keysLine = (keys, mark = '') => {
      out[1] = `<div class="ans-help">${keysIcon(keys + falseKey)}</div>`;
      out.push(`<div class="ans-keys">${mark && `<span>${mark}</span>`}</div>`);
    };
    const draftMark = state.draft ? 'draft' : '';
    // Вопросы и строка ответа одной строкой: она идёт на своё место и вторично
    // под текстом хода (`.ans-again`), чтобы длинный текст не заставлял листать вверх.
    let ask = '';

    if (f.kind === 'choices') {
      const parts = [];
      const picked = new Map(state.picks.map(p => [p.n, p.letter]));
      if (f.textMissing) out.push('<div class="ans-note">text not parsed</div>');
      // Кнопки в конце вопроса без текстовых узлов (значки — SVG): текст `.ans-qtext` читают цитаты.
      const allows = new Map(allowsOf(f, sessionOf).map(a => [a.n, a]));
      const ownTitle = `Own answer${noteKey ? ` (${esc(noteKey)})` : ''}`;
      const clarify = canClarify && !f.readOnly;
      const details = asksFor(asks, f);
      const answered = dimAnswered ? answeredSet(state.picks, notes) : new Set();
      const onSend = sendFocused(state, notes);
      for (const q of questionsOf(f)) {
        const cls = `ans-q${!onSend && q.n === state.current ? ' current' : ''}${answered.has(q.n) ? ' answered' : ''}`;
        const at = notes.findIndex(x => x.q === q.n && !x.saved);
        const ownButton = at < 0 && f.notesOk === true && !f.readOnly
          ? `<button type="button" class="ans-own" data-q="${esc(q.n)}" title="${ownTitle}" aria-label="Own answer">${OWN_ICON}</button>` : '';
        const askButton = clarify && q.text != null
          ? `<button type="button" class="ans-ask" data-q="${esc(q.n)}" title="Ask for details (?)" aria-label="Ask for details">${ASK_ICON}</button>` : '';
        const allow = allows.get(q.n);
        const acts = `${allow ? allowHtml(allow, allowed(allow)) : ''}${ownButton}${askButton}`;
        parts.push(`<div class="${cls}" data-q="${esc(q.n)}"><div class="ans-qtext">${esc(q.n)}. ${q.text == null ? '<span class="ans-note">text not parsed</span>' : namesHtml(q.text, sessionOf)}${acts && `<span class="ans-acts">${acts}</span>`}</div>`);
        for (const o of q.options || []) {
          const isPick = picked.get(q.n) === String(o.letter).toLowerCase();
          // Агент часто сам пишет «(рекомендую)», «— рекомендую», «(recommended)»
          // в тексте варианта — вторая пометка рядом была бы повтором. Правило
          // coord 06.12: подстрока «реком» или «recommend» без учёта регистра;
          // у textMissing текста нет, и пометка ставится.
          const said = /реком|recommend/i.test(String(o.text || ''));
          const rec = !said && q.recommended && String(q.recommended).toLowerCase() === String(o.letter).toLowerCase()
            ? ' <span class="ans-rec">(recommended)</span>' : '';
          parts.push(`<div class="ans-opt${isPick ? ' picked' : ''}" data-q="${esc(q.n)}" data-letter="${esc(o.letter)}">${esc(o.letter)}) ${o.text == null ? '' : namesHtml(o.text, sessionOf)}${rec}</div>`);
        }
        if (at >= 0) parts.push(`<div class="ans-ownrow"><span class="ans-own" data-q="${esc(q.n)}">${esc(notes[at].comment)}</span>${noteButtons(at)}</div>`);
        for (const a of details) if (a.q === q.n) parts.push(detailHtml(a, pathOf, sessionOf, vault));
        parts.push('</div>');
      }
      const written = new Set(notes.filter(isOwn).map(x => x.q));
      const marked = new Set(state.picks.filter(p => p.auto).map(p => p.n));
      const line = questionsOf(f).map(q => `${q.n}${picked.get(q.n) || (written.has(q.n) ? '' : '_')}${marked.has(q.n) ? '!' : ''}${written.has(q.n) ? '+' : ''}`).join(' ');
      // Счётчик у кнопки: список комментариев ниже длинного текста не виден. Свои ответы видны в строке `answer:`.
      const comments = replyCount(notes.filter(n => !isOwn(n)));
      const count = comments && ` + ${comments}`;
      if (!f.readOnly) parts.push(`<div class="ans-line${onSend ? ' current' : ''}">answer: ${esc(line)}${count} <button type="button" class="ans-send" title="Ctrl+click: send and stay on this session">Send</button></div>`);
      // `.ans-update` страница наполняет мимо этой разметки (`updateOf`); у копии вопросов свой.
      ask = `<div class="ans-update" hidden></div>${parts.join('')}`;
      out.push(ask);
      const own = f.notesOk === true ? ` · r reply${noteKey ? ` · ${noteKey} own answer` : ''}` : '';
      const keys = f.notesOk === true && noteKey ? ` · select text, ${noteKey} comment` : '';
      keysLine(`${f.readOnly ? keysSeen(act) : `${keysChoices(act)}${own}${clarify ? ' · ? details · select text, ? ask' : ''}${keys}`}${pages}`);
    } else if (f.kind === 'dialog') {
      ask = `<div class="ans-q current"><div class="ans-qtext">${namesHtml(f.dialog?.question || '', sessionOf)}</div>`
        + (f.dialog?.options || []).map(o => `<div class="ans-opt" data-option="${esc(o.n)}">${esc(o.n)}. ${namesHtml(o.text, sessionOf)}</div>`).join('')
        + '</div>';
      out.push(ask);
      keysLine(`${keysDialog(act)}${pages}`);
    } else if (f.kind === 'review') {
      // Текст — содержимое кадра, а не хвост под вопросами: сверху, до подсказки.
      if (f.textFrom === 'summary') out.push('<div class="ans-note">summary only - the full answer was not saved</div>');
      out.push(typeof f.text === 'string' && f.text.trim()
        ? `<div class="ans-msg ans-review">${turnHtml(f.text)}</div>`
        : '<div class="ans-note">no text</div>');
      // Карточка итогов закрытой задачи: наполняет страница, как `.ans-letters`.
      out.push('<div class="ans-tsum" hidden></div>');
      // Alt+Q при открытом поле не работает (replyKeydown раньше него): в подсказке его нет.
      const replying = !!state.reply;
      const keys = f.notesOk === true && noteKey && !replying ? ` · select text, ${noteKey} comment` : '';
      const asking = canClarify && !replying ? ' · select text, ? ask' : '';
      // Send — только когда есть что слать без текста: сообщение или строка о нём.
      const send = !f.readOnly && !closed && !replying && tells(state);
      if (send) out.push('<div class="ans-line"><button type="button" class="ans-send" title="Ctrl+click: send and stay on this session">Send</button></div>');
      const actions = f.readOnly ? keysSeen(act) : (send && !state.draft ? keysSend(act) : keysReview(act, state.draft)) + keys + asking;
      if (replying) keysLine(KEYS_REPLY, replyCount(notes));
      else keysLine(actions + pages, f.readOnly ? '' : draftMark);
    } else {
      out.push(`<div class="ans-reason">${esc(reasonText(f.reason) || 'no questions')}</div>`);
      // Последнее сообщение работающей сессии: страница догружает его из лога.
      if (f.last?.text) {
        out.push(`<div class="ans-note">last message ${clock(f.last.at)}</div><div class="ans-msg ans-review">${markdown(f.last.text, pathOf, sessionOf, vault, undefined, undefined, cards())}</div>`);
      }
      if (!takesReply(f)) keysLine(`${f.id && !f.loading ? keysSeen(act) : KEYS_NONE}${pages}`);
      else if (state.reply) keysLine(KEYS_REPLY, replyCount(notes));
      else keysLine(keysReview(act, state.draft) + pages, draftMark);
    }
    // Телефон (`askLast`): вопросы одной копией под текстом — к низу их прижимает `phone.css`.
    const bottom = askLast && ask ? out.splice(out.indexOf(ask)) : null;
    // Последним, под всем, чем отвечают: текст длинный (до ~16 КБ), и выше он
    // вытолкнул бы вопросы из окна.
    if ((f.kind === 'choices' || f.kind === 'dialog') && typeof f.message === 'string' && f.message.trim()) {
      out.push(`<div class="ans-msg">${turnHtml(f.message)}</div>`);
    }
    // У диалога комментариев нет — только то, что ждёт кадра с ответом.
    const listed = f.kind === 'dialog' ? notes.filter(n => n.saved) : notes;
    out.push(notesHtml(listed, new Set(questionsOf(f).map(q => q.n))));
    if (bottom) out.push(`<div class="ans-bottom">${bottom.join('')}</div>`);
    // Последним: страница прячет повтор, пока начало вопросов ещё на виду.
    else if (ask && typeof f.message === 'string' && f.message.trim()) out.push(`<div class="ans-again">${ask}</div>`);
    // Уточнения цитат — одним контейнером в конце: под место цитаты их переносит
    // страница (`placeQuoted`), а не найденная цитата оставляет блок здесь.
    const quoted = asksFor(asks, f).filter(a => a.quote).map(a => detailHtml(a, pathOf, sessionOf, vault)).join('');
    if (quoted) out.push(`<div class="ans-quoted">${quoted}</div>`);
    return out.join('');
  }

  return { answersArmed, allAnswered, canSnoozeFrame, frameMenuActions, frameArgs, wantsUnread, pressBody, initialState, sendFocused, falseCallOf, ownAnswered, ownDraft, askRecord, asksFor, notesFor, restoreDraft, errorState, loadingState, nobodyState, keyOfEvent, zoomOfEvent, onKey, onClick, onResult, setReply, neighbour, endReasonText, render, markdown, blockText, compactPrompt, compactKey, compactNote, compactBeforeRun, COPY_BUTTON, reasonText,
    esc, clock, cleanText, bodyLines, OWN_ICON, SENDING, sendingText, NOTES_LIMIT, notesText, quoteText, quoteStart, findQuote, quotePlaces, annotateRefusal, draftKey, takesText, moveText,
    allowsOf, allowRefusal, allowAnswered, sendOf, mergeQuiet, forgetDone, queueText, stayEnter, updateOf, updateHtml };
});
