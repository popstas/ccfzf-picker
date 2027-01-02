// Подсказка `/` команд и `@` сессий в полях ответа окна Answer. Функции и
// разводка событий вычитываются из sessions.html и исполняются в vm — тем же
// приёмом, что и в answers-drafts.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const PickerAsk = require('../frontend-src/picker-ask.js');
const PickerFilter = require('../frontend-src/picker-filter.js');
const SessionList = require('../frontend-src/session-list.js');
const SessionGroups = require('../frontend-src/session-groups.js');
const SessionGlyph = require('../frontend-src/session-glyph.js');
const Vendors = require('../frontend-src/vendors.js');
const UiState = require('../frontend-src/ui-state.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const { normalizeConfig } = require('../frontend-src/config-shape.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function pieceOf(re, what) {
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${what} не найдено в sessions.html — тест сторожит не то`);
  return found[0];
}
const sourceOf = name => pieceOf(new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`), name);
const fieldOf = name => pieceOf(new RegExp(`\\n {2}const ${name} = suggestField\\([\\s\\S]*?\\n {2}\\}\\);\\n`), name);
const wiring = () => pieceOf(/\n {2}answersReply\.addEventListener\('input'[\s\S]*?\n {2}\}\n/, 'разводка полей');

const FUNCTIONS = [
  'suggestField', 'suggestTyped', 'suggestFor', 'paintSuggest', 'insertSuggest', 'suggestKeydown', 'clickSuggest',
  'loadSkills', 'answersSkillsAt', 'openAnswersSuggest', 'paintAnswersSuggest', 'askLiveRows', 'rowsOf',
  'requestWindowIcons', 'notesNow', 'sendingThis', 'withOpenNote', 'openDraft', 'placeBox', 'writeReply', 'editNote',
  'closeDraft', 'finishDraft', 'draftKeydown', 'guardFieldKeys', 'replyKeydown', 'typeReply', 'typeNote', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged',
  'loadAnswers', 'revealReply', 'sendAnswers', 'applyAnswers', 'answersKeydown', 'answersClick', 'syncReplyBox', 'goToNeighbour', 'lastInQueue',
  'notesShown', 'renderAnswers', 'hasLog', 'answersRow', 'keepDraft', 'keepDraftSoon', 'flushAnswersDrafts', 'openAnswers',
];

const review = (id, version = `r-${id}`) => ({
  version, id, name: id, state: 'idle', at: 1000, kind: 'review', text: 'Готово.', notesOk: true,
  waiting: [{ id: 's1' }, { id: 's2' }],
});
const choices = (id = 's1') => ({
  version: `v-${id}`, id, name: id, state: 'question', kind: 'choices', notesOk: true,
  questions: [{ n: 1, text: 'Один?', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }],
  waiting: [{ id: 's1' }, { id: 's2' }],
});

const SESSIONS = [
  { id: 's1', title: 'b-plain', leaf: true, live: true, cwd: '/p/a', source: 'host' },
  { id: 's2', title: 'c-lead', live: true, cwd: '/p/b', source: 'host' },
  { id: 'k1', title: 'a-kid', headId: 's2', leaf: true, live: true, source: 'host' },
  { id: 'x1', title: 'd-codex', leaf: true, live: true, cwd: '/p/c', source: 'host', vendor: 'codex' },
  { id: 'c1', title: 'closed', live: false, cwd: '/p/a', source: 'host' },
];

const SKILLS = {
  '/p/a': [{ name: 'do-task', description: 'Run <it>' }, { name: 'prepare-task', description: '' }, { name: 'do' }],
  '/p/b': [{ name: 'other-skill', description: '' }],
};

const tick = () => new Promise(resolve => setImmediate(resolve));
const plain = v => JSON.parse(JSON.stringify(v));

/** Поле или список: значение, как у textarea, уводит курсор в конец. */
function node() {
  return {
    text: '', selectionStart: 0, selectionEnd: 0, hidden: true, style: {}, innerHTML: '', scrolls: 0, on: {},
    get value() { return this.text; },
    set value(v) { this.text = v; this.selectionStart = this.selectionEnd = v.length; },
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    focus() {},
    scrollIntoView() { this.scrolls++; },
    querySelector: () => null,
    addEventListener(type, fn) {
      const before = this.on[type];
      this.on[type] = before ? (e) => { before(e); fn(e); } : fn;
    },
  };
}

/** Окно Answer на кадре `frames.first`; `skills` — ответ `list_skills` по аргументам. */
function page({ frames, skills = args => Promise.resolve({ skills: SKILLS[args.cwd] || [] }), sessions = SESSIONS } = {}) {
  const all = { first: review('s1'), s1: review('s1'), s2: review('s2'), ...frames };
  const invoked = [];
  const ctx = {
    window: {
      PickerAnswers, PickerAsk, PickerFilter, SessionList, SessionGroups, Vendors, UiState, ActionHotkey,
      PathMap: { mapTextPath: () => '', vaultOf: () => '' },
      OpenTransport: { rowProjectDir: row => row.cwd || '' },
      getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }),
    },
    document: { activeElement: null },
    CONFIG: normalizeConfig({ windowHost: 'pc', sshHost: 'host' }),
    ROLE: 'answers',
    askOpen: false,
    askLive: { state: null, rows: [] },
    askSkills: new Map(),
    lastState: { generated: Date.now() / 1000, sessions },
    sortMode: 'name',
    seen: {},
    localUnread: {},
    rows: [],
    windowIcons: new Map(),
    windowIconsPending: false,
    windowIconsCheckedAt: Date.now(),
    WINDOW_ICONS_RECHECK_MS: 60000,
    windowIconHtml: SessionGlyph.windowIconHtml,
    taskNameHtml: SessionGlyph.taskNameHtml,
    escapeHtml: v => String(v).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`),
    answersState: PickerAnswers.initialState(all.first),
    answersSeq: 0,
    answersLog: null, answersBusy: false, answersReopening: new Set(),
    answersEnding: false,
    answersDone: new Set(), falseCallFailed: '',
    answersNotes: new Map(),
    answersPicks: new Map(),
    answersReplies: new Map(), answersCarry: new Set(),
    answersAsks: new Map(), answersAllowed: new Map(), obsidianVaults: [],
    answersDrafts: [],
    answersDirty: new Set(),
    answersSaveTimer: 0,
    answersDraft: null,
    answersLastOpt: null,
    replyShown: false,
    answersHtml: '',
    notice: '',
    answersZoom: 100,
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} },
    list: { style: {} },
    message: { style: {} },
    answersBody: { innerHTML: '', querySelector: () => null },
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { style: {}, scrollTop: 0, querySelector: () => null, getBoundingClientRect: () => ({ top: 0 }) },
    answersBox: node(),
    answersReply: node(),
    answersBoxSkills: node(),
    answersReplySkills: node(),
    askBox: node(),
    askSkillsEl: node(),
    shownQuestions: () => ({ querySelector: () => ({ getBoundingClientRect: () => ({ bottom: 0 }), scrollIntoView: () => {} }) }),
    syncAgain: () => {},
    placeQuoted: () => {}, paintNotes: () => {},
    paintAsk: () => {},
    answersHeadHtml: () => '',
    taskTitleHtml: require('../frontend-src/session-glyph.js').taskTitleHtml,
    answersSessionOf: () => null,
    clarifyRefusal: () => '',
    leaveAnswers: () => {},
    focusSearch: () => {},
    saveUi: () => {},
    showNotice: () => {},
    shownModeAndQuery: () => ({ mode: 'answers' }),
    invoke: (cmd, args) => {
      invoked.push([cmd, args && plain(args)]);
      if (cmd === 'list_skills') return skills(args);
      if (cmd === 'answers_frame') return Promise.resolve(all[args.id || 'first']);
      if (cmd === 'window_icons') return Promise.resolve({});
      return Promise.resolve({ result: 'refused', reason: 'стенд' });
    },
    setTimeout: () => 1,
    clearTimeout: () => {},
    Date,
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(FUNCTIONS.map(sourceOf).join('\n') + fieldOf('replyField') + fieldOf('noteField') + wiring()
    + '\nfunction render() { renderAnswers(); }\nfunction annotateSelection() {}', ctx, { filename: 'sessions.html' });
  ctx.render();

  const box = which => (which === 'reply' ? ctx.answersReply : ctx.answersBox);
  const el = which => (which === 'reply' ? ctx.answersReplySkills : ctx.answersBoxSkills);
  const press = (code, mods = {}) => {
    const e = { code, key: mods.key || code, repeat: false, prevented: false, ...mods };
    e.preventDefault = () => { e.prevented = true; };
    ctx.answersKeydown(e);
    return e;
  };
  const p = {
    ctx, invoked, box, el, press,
    calls: name => invoked.filter(([cmd]) => cmd === name).map(([, args]) => args),
    sent: () => p.calls('answers_press').map(a => a.body),
    names: which => (el(which).hidden ? [] : [...el(which).innerHTML.matchAll(/data-key="([^"]*)"/g)].map(m => m[1])),
    current: which => el(which).innerHTML.match(/data-key="([^"]*)" class="cur"/)?.[1],
    // Набор: значение и настоящий обработчик `input`.
    type(which, text) { box(which).value = text; box(which).on.input(); },
    // Поле ответа — Enter на кадре review; поле комментария — свой ответ.
    async open(which) {
      if (which === 'reply') press('Enter');
      else ctx.writeReply();
      await tick();
    },
  };
  return p;
}

const FIELDS = ['reply', 'box'];
/** Страница с открытым полем: для ответа — кадр review, для комментария — choices. */
async function opened(which, options = {}) {
  const frame = which === 'reply' ? review('s1') : choices('s1');
  const p = page({ ...options, frames: { first: frame, s1: frame, ...options.frames } });
  await p.open(which);
  return p;
}

test('@: живые сессии в порядке ask, в обоих полях', async () => {
  for (const which of FIELDS) {
    const p = await opened(which);
    p.type(which, 'see @');
    assert.deepStrictEqual(p.names(which), ['s2', 's1', 'x1', 'k1'], which);
    assert.match(p.el(which).innerHTML, /@c-lead/);
    p.type(which, 'see @дуфв'); // «lead» в другой раскладке
    assert.deepStrictEqual(p.names(which), ['s2'], which);
  }
});

test('/: скиллы каталога строки просятся при открытии поля, описание экранировано', async () => {
  for (const which of FIELDS) {
    const p = await opened(which);
    assert.deepStrictEqual(p.calls('list_skills'), [{ source: 'host', cwd: '/p/a' }], which);
    p.type(which, '/');
    assert.deepStrictEqual(p.names(which), ['do-task', 'prepare-task', 'do'], which);
    assert.ok(p.el(which).innerHTML.includes('Run &#60;it&#62;'), p.el(which).innerHTML);
  }
});

test('Enter вставляет, а не отправляет и не сохраняет; второй Enter — обычное действие с новым текстом', async () => {
  const reply = await opened('reply');
  reply.type('reply', 'спроси @lea');
  assert.ok(reply.press('Enter').prevented);
  assert.strictEqual(reply.box('reply').value, 'спроси @c-lead ');
  assert.deepStrictEqual(reply.sent(), []);
  assert.strictEqual(reply.ctx.answersState.reply.text, 'спроси @c-lead ');
  assert.strictEqual(reply.ctx.answersReplies.get('s1'), 'спроси @c-lead ');
  assert.deepStrictEqual(reply.names('reply'), []);
  reply.press('Enter');
  await tick();
  assert.strictEqual(reply.sent()[0].notes, 'спроси @c-lead');

  const note = await opened('box');
  note.type('box', 'спроси @lea');
  assert.ok(note.press('Enter').prevented);
  assert.strictEqual(note.box('box').value, 'спроси @c-lead ');
  assert.ok(note.ctx.answersDraft, 'поле открыто');
  assert.strictEqual(note.ctx.answersNotes.get('s1'), undefined);
  note.ctx.flushAnswersDrafts();
  assert.strictEqual(note.ctx.answersDrafts[0].notes[0].comment, 'спроси @c-lead');
  note.press('Enter');
  assert.strictEqual(note.ctx.answersNotes.get('s1')[0].comment, 'спроси @c-lead');
  assert.strictEqual(note.ctx.answersDraft, null);
});

test('стрелки и Tab в открытом списке — ему: выбор по кругу, Tab вставляет и соседнюю не открывает', async () => {
  for (const which of FIELDS) {
    const p = await opened(which);
    p.type(which, '/');
    assert.ok(p.press('ArrowUp').prevented, which);
    assert.strictEqual(p.current(which), 'do');
    p.press('ArrowDown');
    p.press('ArrowDown');
    assert.ok(p.press('Tab').prevented);
    assert.strictEqual(p.box(which).value, '/prepare-task ');
    assert.strictEqual(p.calls('answers_frame').length, 0, `${which}: Tab не листает`);
  }
});

test('окно открыто хоткеем: Esc закрывает список, потом поле, потом окно', async () => {
  const p = page();
  let left = 0;
  p.ctx.leaveAnswers = () => { left++; };
  p.ctx.openAnswers(null, { byHotkey: true });
  await tick();
  await p.open('reply');
  p.type('reply', '@le');
  p.press('Escape');
  assert.deepStrictEqual([!!p.ctx.answersState.reply, left], [true, 0]);
  p.press('Escape');
  assert.deepStrictEqual([!!p.ctx.answersState.reply, left], [false, 0]);
  p.press('Escape');
  assert.strictEqual(left, 1);
  assert.strictEqual(p.calls('hide_picker').length, 1);
});

test('Esc закрывает список, а не поле; второй Esc — поле', async () => {
  for (const which of FIELDS) {
    const p = await opened(which);
    p.type(which, '@le');
    assert.ok(p.press('Escape').prevented, which);
    assert.deepStrictEqual(p.names(which), []);
    assert.strictEqual(p.box(which).value, '@le', `${which}: поле и текст на месте`);
    assert.ok(which === 'reply' ? p.ctx.answersState.reply : p.ctx.answersDraft);
    p.type(which, '@lea');
    assert.deepStrictEqual(p.names(which), [], 'то же слово — список не возвращается');
    p.press('Escape');
    assert.ok(!(which === 'reply' ? p.ctx.answersState.reply : p.ctx.answersDraft), which);
  }
});

test('имя набрано целиком — Enter делает обычное действие, после стрелок вставляет', async () => {
  const reply = await opened('reply');
  reply.type('reply', '/do');
  assert.strictEqual(reply.current('reply'), 'do');
  reply.press('Enter');
  await tick();
  assert.strictEqual(reply.sent()[0].notes, '/do');

  const note = await opened('box');
  note.type('box', '/do');
  note.press('ArrowDown');
  note.press('Enter');
  assert.strictEqual(note.box('box').value, '/do-task ');
  note.type('box', 'и /do');
  note.press('Enter');
  assert.strictEqual(note.ctx.answersNotes.get('s1')[0].comment, 'и /do');
});

test('Shift+Enter и Ctrl+Enter список не перехватывает', async () => {
  for (const which of FIELDS) {
    const p = await opened(which);
    p.type(which, '@le');
    assert.strictEqual(p.press('Enter', { shiftKey: true }).prevented, false, `${which}: перевод строки — полю`);
    assert.strictEqual(p.box(which).value, '@le');
    assert.deepStrictEqual(p.names(which), ['s2']);
  }
});

test('почта и пути список не держат: Enter отправляет', async () => {
  for (const text of ['mail a@b', 'read @src/x', 'see /srv/x', 'ping @nobody']) {
    const p = await opened('reply');
    p.type('reply', text);
    assert.deepStrictEqual(p.names('reply'), [], text);
    p.press('Enter');
    await tick();
    assert.strictEqual(p.sent()[0].notes, text);
  }
});

test('клик вставляет тем же путём, что ввод, и фокус из поля не уводит', async () => {
  for (const which of FIELDS) {
    const p = await opened(which);
    p.type(which, '@');
    let prevented = false;
    p.el(which).on.mousedown({ preventDefault: () => { prevented = true; } });
    assert.ok(prevented, which);
    p.el(which).on.click({ target: { closest: () => ({ dataset: { key: 'k1' } }) } });
    assert.strictEqual(p.box(which).value, '@a-kid ');
    p.ctx.flushAnswersDrafts();
    const [draft] = p.ctx.answersDrafts;
    assert.strictEqual(which === 'reply' ? draft.reply : draft.notes[0].comment, which === 'reply' ? '@a-kid ' : '@a-kid');
  }
});

test('опрос раз в секунду не сбивает выбор и не крутит панель', async () => {
  for (const which of FIELDS) {
    const p = await opened(which);
    p.type(which, '@');
    p.press('ArrowDown');
    assert.strictEqual(p.current(which), 's1');
    const scrolls = p.el(which).scrolls;
    assert.ok(scrolls > 0, 'список прокручен в видимую часть');
    p.ctx.lastState = { ...p.ctx.lastState };
    p.ctx.render();
    assert.strictEqual(p.current(which), 's1');
    assert.strictEqual(p.el(which).scrolls, scrolls, 'простой опрос панель не трогает');
    p.ctx.lastState = { ...p.ctx.lastState, sessions: [...SESSIONS, { id: 'h0', title: 'a-new', live: true, source: 'host' }] };
    p.ctx.render();
    assert.strictEqual(p.current(which), 's1', which);
  }
});

test('другая сессия — другие скиллы; поздний ответ прежнего каталога их не подставляет', async () => {
  const waiting = {};
  const p = page({ skills: args => new Promise(r => { waiting[args.cwd] = r; }) });
  await p.open('reply');
  p.type('reply', '/');
  await p.ctx.loadAnswers('s2');
  assert.strictEqual(p.ctx.answersReplySkills.hidden, true, 'смена кадра — список погас');
  p.ctx.render();
  await p.open('reply');
  p.type('reply', '/');
  assert.deepStrictEqual(p.names('reply'), [], 'скиллы прежней сессии не показаны');
  waiting['/p/b']({ skills: SKILLS['/p/b'] });
  await tick();
  assert.deepStrictEqual(p.names('reply'), ['other-skill']);
  waiting['/p/a']({ skills: SKILLS['/p/a'] });
  await tick();
  p.ctx.render();
  assert.deepStrictEqual(p.names('reply'), ['other-skill']);
});

test('прошлый список по каталогу виден сразу, пока едет новый', async () => {
  let fresh = SKILLS['/p/a'];
  let hold = false;
  const p = page({ skills: () => (hold ? new Promise(() => {}) : Promise.resolve({ skills: fresh })) });
  await p.open('reply');
  p.press('Escape');
  p.ctx.render();
  hold = true;
  await p.open('reply');
  p.type('reply', '/');
  assert.deepStrictEqual(p.names('reply'), ['do-task', 'prepare-task', 'do']);
});

test('codex, нет строки, отказ list_skills: команд нет, `@` и поле работают', async () => {
  for (const [id, options] of [
    ['x1', {}],
    ['gone', {}],
    ['s1', { skills: () => Promise.reject('ccfzf exited with 2') }],
  ]) {
    const p = page({ ...options, frames: { first: review(id), [id]: review(id) } });
    await p.open('reply');
    p.type('reply', '/');
    assert.deepStrictEqual(p.names('reply'), [], id);
    assert.strictEqual(p.calls('list_skills').length, id === 's1' ? 1 : 0, id);
    if (id === 's1') assert.match(p.calls('page_log')[0].line, /skills of \/p\/a: ccfzf exited with 2/);
    p.type('reply', '@lea');
    assert.deepStrictEqual(p.names('reply'), ['s2'], id);
  }
});

test('отправка и закрытие поля гасят список', async () => {
  const sending = await opened('reply');
  sending.ctx.invoke = () => new Promise(() => {});
  sending.type('reply', '@b-plain');
  assert.deepStrictEqual(sending.names('reply'), ['s1']);
  sending.press('Enter');
  assert.deepStrictEqual(sending.names('reply'), []);

  const note = await opened('box');
  note.type('box', '@lea');
  note.ctx.closeDraft(true);
  note.ctx.render();
  assert.deepStrictEqual(note.names('box'), []);
});

test('открытие поля с готовым `@…` список не показывает — только набор', async () => {
  const p = await opened('box');
  p.type('box', 'see @lea');
  p.press('Escape');
  p.press('Escape');
  p.ctx.answersNotes.set('s1', [{ quote: '', comment: 'see @lea', at: 0 }]);
  p.ctx.editNote(0, { getBoundingClientRect: () => ({ bottom: 0 }) });
  p.ctx.render();
  assert.strictEqual(p.box('box').value, 'see @lea');
  assert.deepStrictEqual(p.names('box'), []);
});

test('@: иконки сессий просятся и в окне Answer', async () => {
  const sessions = [...SESSIONS, { id: 'w1', title: 'with-icon', live: true, source: 'host', window: { host: 'pc', icon: 'w.ico' } }];
  const p = await opened('reply', { sessions });
  p.type('reply', '@');
  assert.deepStrictEqual(p.calls('window_icons'), [{ paths: ['w.ico'] }]);
});

test('значок сессии кадра просится без списка и без открытого поля', async () => {
  const sessions = [{ id: 's1', title: 'with-icon', live: true, source: 'host', window: { host: 'pc', icon: 'w.ico' } }];
  const p = page({ sessions });
  assert.deepStrictEqual(p.calls('window_icons'), [{ paths: ['w.ico'] }]);
});

test('разметка и стили: список под каждым полем, гаснет с ним, у #ans-box привязан к полю', () => {
  assert.match(SESSIONS_HTML, /<textarea id="ans-box"[^>]*><\/textarea><div id="ans-box-skills" class="ans-skills" hidden><\/div>/);
  assert.match(SESSIONS_HTML, /<textarea id="ans-reply"[^>]*><\/textarea><div id="ans-reply-skills" class="ans-skills" hidden><\/div>/);
  assert.match(SESSIONS_HTML, /#ans-box\[hidden\] \+ \.ans-skills, #ans-reply\[hidden\] \+ \.ans-skills \{ display: none; \}/);
  assert.match(SESSIONS_HTML, /#ans-box \{[^}]*anchor-name: --ans-box;/);
  assert.match(SESSIONS_HTML, /#ans-box-skills \{[^}]*position-anchor: --ans-box;[^}]*top: anchor\(bottom\);/);
  assert.match(SESSIONS_HTML, /addEventListener\('selectionchange', paintAnswersSuggest\)/);
});

const LOGINS = [{ name: 'ivan_test', description: 'Иван Тестов' }, { name: 'petr_demo', description: '<b>"x"&' }];
const TELEGRAM = {
  skills: [{ name: 'telegram-connect', description: '' }, { name: 'create-task', description: '' }],
  mentions: [{ after: ['telegram-connect'], items: LOGINS }],
};
const withLogins = { skills: () => Promise.resolve(TELEGRAM) };

test('@ после telegram-команды: логины вместо сессий, Tab вставляет, в обоих полях', async () => {
  for (const which of FIELDS) {
    const p = await opened(which, withLogins);
    const logged = [];
    p.ctx.used = id => logged.push(id);
    p.type(which, '/telegram-connect @');
    assert.deepStrictEqual(p.names(which), ['ivan_test', 'petr_demo'], which);
    const html = p.el(which).innerHTML;
    assert.match(html, /<span>@ivan_test<\/span><span>Иван Тестов<\/span>/);
    assert.ok(html.includes('&#60;b&#62;&#34;x&#34;&#38;') && !html.includes('<b>'), html);
    assert.ok(p.press('Tab').prevented);
    assert.strictEqual(p.box(which).value, '/telegram-connect @ivan_test ');
    assert.deepStrictEqual(logged, ['answers.login']);
  }
});

test('@ без telegram-команды, без совпадений среди логинов и без mentions — сессии', async () => {
  for (const which of FIELDS) {
    const p = await opened(which, withLogins);
    p.type(which, 'see @');
    assert.deepStrictEqual(p.names(which), ['s2', 's1', 'x1', 'k1'], which);
    p.type(which, '/telegram-connect @lead');
    assert.deepStrictEqual(p.names(which), ['s2'], which);
    p.type(which, '/telegram-connect /create-task @');
    assert.deepStrictEqual(p.names(which), ['s2', 's1', 'x1', 'k1'], which);

    // Старый ccfzf: поля `mentions` в ответе нет.
    const old = await opened(which, { skills: () => Promise.resolve({ skills: TELEGRAM.skills }) });
    old.type(which, '/telegram-connect @');
    assert.deepStrictEqual(old.names(which), ['s2', 's1', 'x1', 'k1'], which);
  }
});

test('@ после /close-task: задача вставляется без `@` и кавычек, в обоих полях', async () => {
  const items = [{ name: 'Дождаться доставки коробки', description: 'Waiting', insert: 'Дождаться доставки коробки' }];
  const reply = { skills: [], mentions: [{ after: ['close-task'], items }] };
  for (const which of FIELDS) {
    const p = await opened(which, { skills: () => Promise.resolve(reply) });
    const logged = [];
    p.ctx.used = id => logged.push(id);
    p.type(which, '/close-task @коробки');
    assert.deepStrictEqual(p.names(which), ['Дождаться доставки коробки'], which);
    assert.match(p.el(which).innerHTML, /<span class="sug-task">Дождаться доставки коробки<\/span><span>Waiting<\/span>/);
    assert.ok(p.press('Enter').prevented, which);
    assert.strictEqual(p.box(which).value, '/close-task Дождаться доставки коробки ', which);
    assert.deepStrictEqual(logged, ['answers.task'], which);
  }
});

test('@ логины: выбор стрелкой переживает опрос раз в секунду', async () => {
  for (const which of FIELDS) {
    const p = await opened(which, withLogins);
    p.type(which, '/telegram-connect @');
    p.press('ArrowDown');
    p.ctx.lastState = { ...p.ctx.lastState, sessions: [...SESSIONS, { id: 'h0', title: 'a-new', live: true, source: 'host' }] };
    p.ctx.render();
    assert.strictEqual(p.current(which), 'petr_demo', which);
  }
});

test('codex в Answer: логинов нет, сессии под `@` есть', async () => {
  const p = page({ ...withLogins, frames: { first: review('x1'), x1: review('x1') } });
  await p.open('reply');
  p.type('reply', '/telegram-connect @lea');
  assert.deepStrictEqual(p.names('reply'), ['s2']);
});
