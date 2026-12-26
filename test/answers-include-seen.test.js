// Настройка `answersIncludeSeen` на самой странице: флаг обязан уехать в оба
// запроса режима ответов — и за кадром, и с отправкой. Ответ на отправку несёт
// `waiting`, по которому считается `next`, и забытый там флаг молча вернул бы
// пропуск просмотренных после первого же ответа.
//
// Проверяется настоящий код страницы: функции вычитываются из sessions.html и
// исполняются в vm — тем же приёмом, что и в bell-button.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const PickerAnswers = require('../frontend-src/picker-answers.js');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

const FRAME = { kind: 'none', id: 's1', version: 'v1', waiting: [] };
const SEND = { id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }] };

/** Прогнать `call` на странице; вернуть то, что ушло в Rust. */
async function run(call, answersIncludeSeen, answersAllowCommands) {
  const calls = [];
  const ctx = {
    window: { PickerAnswers },
    CONFIG: { answersIncludeSeen, answersAllowCommands, answersAfterSend: 'stay' },
    answersState: PickerAnswers.initialState(FRAME),
    answersSeq: 0,
    answersLog: null, answersBusy: false, answersReopening: new Set(),
    answersDone: new Set(),
    answersNotes: new Map(),
    answersPicks: new Map(),
    answersReplies: new Map(), answersCarry: new Set(),
    answersAsks: new Map(), answersAllowed: new Map(),
    keepDraft: () => {},
    syncReplyBox: () => {},
    closeDraft: () => {},
    // Объект из vm чужой по прототипу — deepStrictEqual нужен свой.
    invoke: async (cmd, args) => {
      calls.push([cmd, JSON.parse(JSON.stringify(args))]);
      return cmd === 'answers_press' ? { result: 'sent', frame: FRAME } : FRAME;
    },
    render: () => {},
    showNotice: () => {},
    SEND,
  };
  vm.createContext(ctx);
  ctx.showLast = () => {};
  vm.runInContext(['loadAnswers', 'carriedKeys', 'moveDraftText', 'withDrafts', 'answersPaged', 'revealReply', 'sendAnswers'].map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  await vm.runInContext(call, ctx);
  return calls;
}

test('включено: флаг уходит и за кадром, и с отправкой', async () => {
  assert.deepStrictEqual(await run("loadAnswers('s1')", true),
    [['answers_frame', { id: 's1', includeSeen: true, active: false }]]);
  assert.deepStrictEqual(await run('sendAnswers(SEND)', true),
    [['answers_press', { body: { ...SEND, includeSeen: true } }]]);
});

test('answersAllowCommands: включённая добавляет allowCommands в тело отправки', async () => {
  assert.deepStrictEqual(await run('sendAnswers(SEND)', false, true),
    [['answers_press', { body: { ...SEND, allowCommands: true } }]]);
});

test('выключено: кадр просят без флага, а тело отправки прежнее', async () => {
  assert.deepStrictEqual(await run("loadAnswers('s1')", false),
    [['answers_frame', { id: 's1', includeSeen: false, active: false }]]);
  assert.deepStrictEqual(await run('sendAnswers(SEND)', false),
    [['answers_press', { body: SEND }]]);
});
