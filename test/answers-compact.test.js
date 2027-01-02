// Кнопка «compact, then continue» в блоке кода Answer (Стас 27.12).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const NO_SUGGEST = require('./no-suggest');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const UiState = require('../frontend-src/ui-state.js');
const ActionHotkey = require('../frontend-src/action-hotkey.js');
const Vendors = require('../frontend-src/vendors.js');
const { compactPrompt, compactNote, compactBeforeRun, initialState, render, markdown } = PickerAnswers;

const block = s => '```\n' + s + '\n```';
const ask = 'Промпт для продолжения после compact:';
const frame = (text, over = {}) => ({ kind: 'review', id: 's1', version: 'v1', notesOk: true, compactOk: true, text, ...over });
const html = (text, over, opts) => render(initialState(frame(text, over)), 0, opts);
const has = (text, over, opts) => /ans-compact/.test(html(text, over, opts));

test('кнопка есть', () => {
  assert.ok(has(`${ask}\n\n${block('go')}`));
  assert.ok(has(`Prompt to paste after /compact:\n${block('go')}`));
  assert.ok(has(`**Промпта** после \`compact\` хватит:\n~~~\ngo\n~~~`));
});

test('кнопки нет', () => {
  assert.ok(!has(`${ask}\n${block('go')}`, { compactOk: undefined }));
  assert.ok(!has(`Задача «compact children rows»:\n${block('go')}`)); // нет слова «промпт»
  assert.ok(!has(`Промпт про AGY_CLI_AUTO_COMPACT_OVERRIDE:\n${block('go')}`)); // не отдельное слово
  assert.ok(!has(`Промпт ветки compact-run:\n${block('go')}`));
  assert.ok(!has(`Prompt while compacting:\n${block('go')}`));
  assert.ok(!has(`${ask}\n\nЕщё строка.\n\n${block('go')}`)); // не строка перед блоком
  assert.ok(!has(`${ask}\n\`\`\`\ngo`)); // ограда не закрыта
  assert.ok(!has(`${ask}\n${block('  ')}`));
  assert.ok(!has(`> ${ask}\n> \`\`\`\n> go\n> \`\`\``)); // цитата
  assert.ok(!/ans-compact/.test(markdown(`${ask}\n${block('go')}`))); // окно View
});

test('compactPrompt: без экранирования, отступ первой строки цел, хвост срезан', () => {
  assert.strictEqual(compactPrompt(ask, 'a &lt;b&gt; &amp; &quot;c&quot;'), 'a <b> & "c"');
  assert.strictEqual(compactPrompt(ask, '\n  \n   go\n then  \n\n'), '   go\n then');
  assert.strictEqual(compactPrompt('Промпт:', 'go'), '');
});

test('после отправки кнопка видна и без compactOk, состояние - по тексту блока', () => {
  const seen = [];
  const compacted = text => (seen.push(text), 'done');
  assert.match(html(`${ask}\n${block('a < b')}`, { compactOk: undefined }, { compacted }), /class="ans-compact done"/);
  assert.deepStrictEqual(seen, ['a < b']);
});

test('в кнопке нет текстовых узлов, копирование стоит прямо перед кодом', () => {
  const out = html(`${ask}\n${block('go')}`);
  const found = out.match(/<pre>(<button[^>]*class="ans-compact"[\s\S]*?<\/button>)<button[^>]*class="ans-copy"(?:(?!<\/button>)[\s\S])*<\/button><code>go<\/code>/);
  assert.ok(found, out);
  assert.strictEqual(found[1].replace(/<[^>]*>/g, ''), '');
  assert.match(found[1], /aria-label="Compact, then send this prompt"/);
});

test('choices: кнопка в тексте хода', () => {
  const questions = [{ n: 1, text: 'Да?', options: [{ letter: 'a', text: 'Да' }] }];
  assert.ok(has('', { kind: 'choices', questions, message: `${ask}\n${block('go')}` }));
});

// ── что сказать при неясном исходе ──────────────────────────────────────────

const SECOND_HALF = '/compact нажат, промпт нет: посмотрите на поле ввода';
const FIRST_HALF = 'ответ в поле ввода, Enter не нажат';

test('сорвалась вторая половина: /compact ушёл', () => {
  assert.strictEqual(compactNote(SECOND_HALF, true), '/compact sent, the prompt is in the clipboard');
  assert.strictEqual(compactNote(SECOND_HALF, false), '/compact sent, the prompt is not: look at the session window');
});

test('прочие неясные исходы и 5xx: причина менеджера, о буфере - если скопировалось', () => {
  assert.strictEqual(compactNote(FIRST_HALF, true), 'the answer is in the input box, Enter was not pressed; the prompt is in the clipboard');
  assert.strictEqual(compactNote(FIRST_HALF, false), 'the answer is in the input box, Enter was not pressed');
  assert.strictEqual(compactNote('HTTP 502', true), 'HTTP 502; the prompt is in the clipboard');
  assert.strictEqual(compactNote(undefined, false), 'unexpected reply');
});

// ── страница ────────────────────────────────────────────────────────────────

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const plain = v => JSON.parse(JSON.stringify(v));
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
const TEXT = `${ask}\n${block('go')}`;
const s1 = frame(TEXT);
const COMPACT = { id: 's1', version: 'v1', picks: [], notes: 'go', compactFirst: true };
const SECOND = { result: 'unclear', reason: SECOND_HALF, frame: s1 };

/** `press()` — ответ менеджера; промис или исключение — тоже ответ. */
function page({ press = () => ({ result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } }), clipboard = true, first = s1, rows = [], config = {} } = {}) {
  const sent = [];
  const logged = [];
  const features = [];
  const copied = [];
  const notices = [];
  const ctx = {
    window: { PickerAnswers, ActionHotkey, UiState, Vendors, PathMap: { mapTextPath: () => null, vaultOf: () => '' }, getSelection: () => ({ removeAllRanges: () => {}, toString: () => '' }) },
    navigator: { clipboard: { writeText: async (t) => { if (!clipboard) throw new Error('denied'); copied.push(t); } } },
    document: { activeElement: null },
    CONFIG: { answersAfterSend: 'stay', ...config },
    used: id => features.push(id),
    answersState: initialState(first),
    answersSeq: 0, answersLog: null, answersBusy: false, answersReopening: new Set(), answersEnding: false, answersDone: new Set(),
    answersNotes: new Map(), answersPicks: new Map(), answersReplies: new Map(), answersCarry: new Set(), answersAsks: new Map(),
    answersAllowed: new Map(), answersCompacted: new Map(), obsidianVaults: [],
    answersDrafts: [], answersDirty: new Set(), answersSaveTimer: 0, answersHtml: '',
    answersDraft: null, answersLastOpt: null, replyShown: false,
    setTimeout: () => 0, clearTimeout: () => {},
    ROLE: 'answers', sortMode: 'recent', uiToggles: {}, fullscreen: false, collapsed: {}, order: {}, hidden: {}, tree: false, cards: false,
    wideSplit: 'equal', answersZoom: 100, pin: 'off', askUi: {}, childRows: 'full', phonePrefs: {},
    answersBox: { value: '', hidden: true, focus: () => {} }, answersReply: { value: '', hidden: true, focus: () => {}, scrollIntoView: () => {} },
    answersBody: { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] },
    answersRoot: { style: {}, prepend() {}, querySelector: () => null },
    answersPanel: { querySelector: () => null, scrollTop: 0, style: {} },
    shownQuestions: () => ({ querySelector: () => null }),
    ansStatus: { textContent: '', hidden: true }, selectionSync: { sync: () => {} }, list: { style: {} }, message: { style: {} }, notice: '',
    lastState: { sessions: rows }, rowsOf: state => state.sessions, answersHeadHtml: () => '', taskTitleHtml: require('../frontend-src/session-glyph.js').taskTitleHtml, answersSessionOf: () => null,
    syncAgain: () => {}, placeQuoted: () => {}, paintNotes: () => {}, focusSearch: () => {}, leaveAnswers: () => {}, requestWindowIcons: () => {},
    showNotice: text => notices.push(text),
    press,
    invoke: (cmd, args) => {
      if (cmd === 'page_log') logged.push(args.line);
      if (cmd !== 'answers_press') return Promise.resolve({});
      sent.push(plain(args.body));
      return new Promise(resolve => resolve(ctx.press()));
    },
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(['notesNow', 'sendingThis', 'closeDraft', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'loadAnswers', 'revealReply', 'sendAnswers', 'applyAnswers',
    'answersClick', 'answersMouseDown', 'syncReplyBox', 'goToNeighbour', 'lastInQueue', 'keepDraft', 'keepDraftSoon', 'flushAnswersDrafts', 'saveUi', 'answersRow', 'notesShown', 'renderAnswers', 'hasLog',
    'clarifyRefusal', 'askable', 'allowStateKey', 'compactFromAnswers', 'sendCompacted'].map(sourceOf).join('\n')
    + '\nfunction render() { renderAnswers(); }' + NO_SUGGEST, ctx, { filename: 'sessions.html' });
  ctx.render();
  const button = { nextElementSibling: { nextElementSibling: { textContent: 'go' } } };
  const target = { closest: s => (s.split(', ').includes('.ans-compact') ? button : null) };
  const click = (detail = 1) => { ctx.answersClick({ detail, target }); return settle(); };
  /** Тот же кадр ещё раз: как вернуться на сообщение. */
  const show = (over) => { ctx.answersState = initialState({ ...s1, ...over }); ctx.render(); };
  const state = () => /class="ans-compact ?(\w*)"/.exec(ctx.answersBody.innerHTML)?.[1];
  /** Клавиши окна: тот же путь, что у нажатия — `onKey`, затем `applyAnswers`. */
  const press_ = async (...keys) => {
    for (const key of keys) ctx.applyAnswers(PickerAnswers.onKey(ctx.answersState, { key }, ctx.notesNow()));
    await settle();
  };
  return { ctx, sent, copied, notices, logged, features, click, keys: press_, show, state, target, hint: () => ctx.answersState.hint };
}

test('клик шлёт compactFirst один раз: ни пока идёт отправка, ни после sent', async () => {
  let resolve;
  const p = page({ press: () => new Promise(done => { resolve = done; }) });
  await p.click();
  assert.deepStrictEqual(p.sent, [COMPACT]);
  assert.strictEqual(p.state(), 'busy');
  await p.click(2);
  resolve({ result: 'sent', frame: { kind: 'none', id: 's1', waiting: [] } });
  await settle();
  p.show({ compactOk: undefined });
  assert.strictEqual(p.state(), 'done');
  await p.click();
  assert.strictEqual(p.sent.length, 1);
  assert.deepStrictEqual(p.copied, []);
});

test('refused, 409 и 400 - кнопка снова обычная, в буфер ничего', async () => {
  const replies = [
    () => ({ result: 'refused', reason: 'агент работает', frame: s1 }),
    () => ({ error: 'stale', frame: s1 }),
    () => { throw 'manager refused /claude-wt/session-answers/press: status 400: Reply starts with /'; },
  ];
  for (const press of replies) {
    const p = page({ press });
    await p.click();
    assert.strictEqual(p.state(), '', String(press));
    await p.click();
    assert.strictEqual(p.sent.length, 2);
    assert.deepStrictEqual(p.copied, []);
  }
});

test('unclear и 5xx - fail, блок в буфере, повторный клик не шлёт', async () => {
  const cases = [
    [() => SECOND, '/compact sent, the prompt is in the clipboard'],
    [() => ({ result: 'unclear', reason: FIRST_HALF, frame: s1 }), 'the answer is in the input box, Enter was not pressed; the prompt is in the clipboard'],
    [() => { throw 'manager refused press: status 502'; }, 'manager refused press: status 502; the prompt is in the clipboard'],
  ];
  for (const [press, note] of cases) {
    const p = page({ press });
    await p.click();
    assert.strictEqual(p.state(), 'fail', note);
    assert.deepStrictEqual(p.copied, ['go']);
    assert.strictEqual(p.hint(), note);
    assert.strictEqual(p.notices.at(-1), note);
    await p.click();
    assert.strictEqual(p.sent.length, 1);
  }
});

test('буфер не дался - об этом и сказано', async () => {
  const p = page({ press: () => SECOND, clipboard: false });
  await p.click();
  assert.strictEqual(p.hint(), '/compact sent, the prompt is not: look at the session window');
  // Веб-версия по http: `navigator.clipboard` нет вовсе.
  const phone = page({ press: () => SECOND });
  phone.ctx.navigator = {};
  await phone.click();
  assert.strictEqual(phone.hint(), '/compact sent, the prompt is not: look at the session window');
});

test('набранный комментарий и общий ответ целы после sent', async () => {
  const p = page();
  const key = PickerAnswers.draftKey(s1);
  const notes = [{ quote: 'x', comment: 'мой комментарий', at: 0 }];
  p.ctx.answersNotes.set(key, notes);
  p.ctx.answersReplies.set(key, 'мой ответ');
  await p.click();
  assert.strictEqual(p.sent.length, 1);
  assert.deepStrictEqual(p.ctx.answersNotes.get(key), notes);
  assert.strictEqual(p.ctx.answersReplies.get(key), 'мой ответ');
});

test('при открытом поле клик ничего не шлёт', async () => {
  const comment = page();
  comment.ctx.answersDraft = { quote: 'x' };
  await comment.click();
  const reply = page();
  reply.ctx.answersState = PickerAnswers.setReply(reply.ctx.answersState, 'набираю');
  await reply.click();
  assert.deepStrictEqual([comment.sent, reply.sent], [[], []]);
  assert.strictEqual(reply.ctx.answersState.reply.text, 'набираю');
});

test('mousedown на кнопке гасится: фокус и выделение на месте', () => {
  const p = page();
  let stopped = false;
  p.ctx.answersMouseDown({ target: p.target, detail: 1, preventDefault: () => { stopped = true; } });
  assert.ok(stopped);
});

// ── тот же промпт в другом сообщении ────────────────────────────────────────

test('новое сообщение с тем же промптом - кнопка обычная и отправляет', async () => {
  const p = page();
  await p.click();
  p.show({ version: 'v2', text: `Этап 2 готов.\n\n${TEXT}` });
  assert.strictEqual(p.state(), '');
  await p.click();
  assert.strictEqual(p.sent.length, 2);
});

// `review` несёт ход целиком, `choices` - без строк блоков вопросов (`without_questions` хука).
const QUESTIONS = '**1.** Мержить? (ок)\n- a) Да (рекомендую)\n- b) Нет';
const asReview = { version: 'v2', kind: 'review', text: `Итог.\n\n${QUESTIONS}\n\n${TEXT}` };
const asChoices = {
  version: 'v3', kind: 'choices', message: `Итог.\n\n\n\n${TEXT}\n`,
  questions: [{ n: 1, text: 'Мержить? (ок)', options: [{ letter: 'a', text: 'Да' }, { letter: 'b', text: 'Нет' }] }],
};

test('то же сообщение после обновления кадра - галочка остаётся, второй отправки нет', async () => {
  for (const [from, to] of [[asReview, asChoices], [asChoices, asReview]]) {
    const p = page();
    p.show(from);
    await p.click();
    p.show(to);
    assert.strictEqual(p.state(), 'done', `${from.kind} -> ${to.kind}`);
    await p.click();
    assert.strictEqual(p.sent.length, 1);
  }
});

// ── compact перед выполнением плана (Стас 29.12) ────────────────────────────

const PROMPT = 'имя: head\nследующий шаг: запуск';
const yes = [{ letter: 'a', text: 'Да' }, { letter: 'b', text: 'Нет' }];
const PLAN = { n: 1, text: 'Выполнять план? (ок)', options: yes };
const OTHER = { n: 2, text: 'Где?', options: yes };
const planText = `План.\n\n${ask}\n${block(PROMPT)}`;
const plan = frame('', { kind: 'choices', questions: [PLAN], message: planText });
const two = { ...plan, questions: [PLAN, OTHER] };
const row = { id: 's1', agentContextTokens: 250000, autoCompact: true };
const picksOf = (...p) => ({ id: 's1', version: 'v1', picks: p.map(([n, letter, auto]) => ({ n, letter, ...(auto && { auto }) })) });
const run = (over = {}) => compactBeforeRun(
  'frame' in over ? over.frame : plan,
  over.send || picksOf([1, 'a']),
  'row' in over ? over.row : row,
  'from' in over ? over.from : 250000);

test('compact перед выполнением: /compact, затем ответ и промпт; порог равен контексту', () => {
  assert.deepStrictEqual(run(), { prompt: PROMPT, body: { id: 's1', version: 'v1', picks: [], notes: `1a\n\n${PROMPT}`, compactFirst: true } });
});

test('compact перед выполнением: блок message промптом не считается', () => {
  const message = `План.\n\n${ask}\n\`\`\`message\nпривет\n\`\`\``;
  assert.strictEqual(run({ frame: { ...plan, message } }), null);
});

test('compact перед выполнением: первая строка - ответ, как у менеджера, затем пустая строка', () => {
  const out = run({ frame: two, send: picksOf([1, 'a'], [2, 'b', true]) });
  assert.deepStrictEqual(out.body.notes.split('\n').slice(0, 3), ['1a 2b!', '', 'имя: head']);
});

test('compact перед выполнением: пункт истории называет entry отправки', () => {
  const latest = { ...plan, entry: 'e1', history: { index: 3, total: 3 } };
  assert.strictEqual(run({ frame: latest, send: { ...picksOf([1, 'a']), entry: 'e1' } }).body.entry, 'e1');
});

test('compact перед выполнением: каждое условие по отдельности', () => {
  const no = (over, why) => assert.strictEqual(run(over), null, why);
  no({ frame: { ...plan, kind: 'review' } }, 'не вопросы');
  no({ frame: { ...plan, compactOk: undefined } }, 'без compactOk');
  no({ frame: { ...plan, readOnly: true } }, 'отвеченный пункт');
  no({ frame: { ...plan, state: 'active' } }, 'посреди хода по кадру: ответ встаёт в очередь');
  no({ row: { ...row, agentState: 'active' } }, 'посреди хода по строке списка');
  no({ frame: { ...plan, history: { index: 2, total: 3 } } }, 'не последний ответ');
  no({ frame: { ...plan, questions: [{ ...PLAN, text: 'Выполнять план?' }] } }, 'нет вопроса с (ок)');
  no({ send: picksOf([1, 'b']) }, 'не первый вариант');
  no({ frame: two, send: picksOf([1, 'a']) }, 'отвечены не все');
  no({ frame: two, send: picksOf([2, 'a']) }, 'вопрос с (ок) не отвечен');
  no({ frame: { ...two, questions: [PLAN, { ...OTHER, text: 'Мержить? (ok)' }] }, send: picksOf([1, 'a'], [2, 'b']) }, 'у второго (ок) не первый вариант');
  no({ send: { ...picksOf([1, 'a']), notes: 'поправь' } }, 'есть комментарий');
  no({ frame: { ...plan, message: 'План без блока.' } }, 'нет блока');
  no({ frame: { ...plan, message: `${planText}\n\n${ask}\n${block('ещё')}` } }, 'два блока');
  no({ frame: { ...plan, message: `${ask}\n> \`\`\`\n> go\n> \`\`\`` } }, 'блок в цитате');
  no({ frame: { ...plan, message: `${ask}\n${block('x'.repeat(8000))}` } }, 'длиннее, чем берёт менеджер');
  no({ row: { ...row, agentContextTokens: 249999 } }, 'контекст меньше порога');
  no({ row: { id: 's1' } }, 'контекст неизвестен');
  no({ row: undefined }, 'строки нет');
  no({ row: { ...row, autoCompact: false } }, 'автокомпакт сессии выключен');
  no({ from: 0 }, 'настройка 0');
  no({ from: undefined }, 'настройки нет');
});

test('compact перед выполнением: сессия ждёт - состояние не мешает', () => {
  assert.ok(run({ frame: { ...plan, state: 'review' }, row: { ...row, agentState: 'idle' } }));
});

test('compact перед выполнением: вопрос не с первым вариантом без (ок) не мешает', () => {
  assert.ok(run({ frame: two, send: picksOf([1, 'a'], [2, 'b']) }));
});

test('compact перед выполнением: agy и codex (компакт при compactOk и >= порога)', () => {
  const agyRow = { id: 's1', vendor: 'agy', agentContextTokens: 321430, agentState: 'review' };
  const codexRow = { id: 's2', vendor: 'codex', agentContextTokens: 260000, agentState: 'review' };
  const codexPlan = { ...plan, id: 's2' };
  const codexSend = { ...picksOf([1, 'a']), id: 's2' };

  assert.deepStrictEqual(run({ row: agyRow }), {
    prompt: PROMPT,
    body: { id: 's1', version: 'v1', picks: [], notes: `1a\n\n${PROMPT}`, compactFirst: true },
  });
  assert.deepStrictEqual(run({ frame: codexPlan, send: codexSend, row: codexRow }), {
    prompt: PROMPT,
    body: { id: 's2', version: 'v1', picks: [], notes: `1a\n\n${PROMPT}`, compactFirst: true },
  });

  for (const [label, f, s, r] of [['agy', plan, picksOf([1, 'a']), agyRow], ['codex', codexPlan, codexSend, codexRow]]) {
    assert.strictEqual(run({ frame: f, send: s, row: { ...r, agentContextTokens: 249999 } }), null, `${label}: контекст меньше порога`);
    assert.strictEqual(run({ frame: f, send: s, row: { ...r, autoCompact: false } }), null, `${label}: автокомпакт сессии выключен`);
    assert.strictEqual(run({ frame: { ...f, compactOk: undefined }, send: s, row: r }), null, `${label}: без compactOk`);
  }
});

const RUN = { id: 's1', version: 'v1', picks: [], notes: `1a\n\n${PROMPT}`, compactFirst: true };
const planPage = (over = {}) => page({ first: plan, rows: [{ id: 's1' }], config: { autoCompact: { beforeRun: 1000 } }, ...over });
/** Строка списка с контекстом — мимо `buildSessionList`: он проверен своими тестами. */
const withContext = (over, tokens = 300000) => {
  const p = planPage(over);
  p.ctx.rowsOf = () => [{ id: 's1', agentContextTokens: tokens, autoCompact: true }];
  return p;
};

test('страница: выбор первого варианта шлёт compactFirst, строка в журнал и фича', async () => {
  const p = withContext();
  await p.keys('a', 'Enter');
  assert.deepStrictEqual(p.sent, [RUN]);
  assert.deepStrictEqual(p.logged, ['compact-before-run: s1 context 300000 sent']);
  assert.deepStrictEqual(p.features, ['answers.compact-before-run']);
  assert.deepStrictEqual(p.copied, []);
  assert.strictEqual(p.ctx.answersPicks.size, 0, 'выборы убраны, как после обычного ответа');
});

test('страница: вариант b и контекст меньше порога - обычная отправка', async () => {
  for (const [keys, tokens, letter] of [[['b', 'Enter'], 300000, 'b'], [['a', 'Enter'], 999, 'a']]) {
    const p = withContext({}, tokens);
    await p.keys(...keys);
    assert.deepStrictEqual(p.sent, [{ id: 's1', version: 'v1', picks: [{ n: 1, letter }] }]);
    assert.deepStrictEqual(p.logged, []);
    assert.deepStrictEqual(p.features, []);
  }
});

test('страница: сбой после /compact - ответ с промптом в буфер, повтор шлёт обычный ответ', async () => {
  const p = withContext({ press: () => ({ result: 'unclear', reason: SECOND_HALF, frame: plan }) });
  await p.keys('a', 'Enter');
  assert.deepStrictEqual(p.copied, [RUN.notes]);
  assert.strictEqual(p.hint(), '/compact sent, the prompt is in the clipboard');
  assert.strictEqual(p.notices.at(-1), '/compact sent, the prompt is in the clipboard');
  assert.deepStrictEqual(p.logged, ['compact-before-run: s1 context 300000 unclear']);
  await p.keys('Enter');
  assert.deepStrictEqual(p.sent.at(-1), { id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }] });
});

test('страница: refused и 400 - в журнал refused, буфер цел, повтор снова с compact', async () => {
  const replies = [
    () => ({ result: 'refused', reason: 'агент работает', frame: plan }),
    () => { throw 'manager refused press: status 400: Reply starts with /'; },
  ];
  for (const press of replies) {
    const p = withContext({ press });
    await p.keys('a', 'Enter');
    await p.keys('Enter');
    assert.deepStrictEqual(p.sent, [RUN, RUN], String(press));
    assert.deepStrictEqual(p.copied, []);
    assert.deepStrictEqual(p.logged, Array(2).fill('compact-before-run: s1 context 300000 refused'));
  }
});

test('страница: пока уходит другой ответ, compact не начинается и не помечается', async () => {
  const p = withContext();
  p.ctx.answersBusy = { id: 's2', version: 'v9' };
  await p.keys('a', 'Enter');
  assert.deepStrictEqual(p.sent, []);
  assert.deepStrictEqual(p.logged, []);
  assert.strictEqual(p.ctx.answersCompacted.size, 0);
});
