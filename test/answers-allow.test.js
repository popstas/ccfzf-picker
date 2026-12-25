// Щит «разрешить» в вопросе Answer (Стас 25.12): команда из блока кода уходит в
// названную сессию, и только после этого выбирается `a`. Чистые функции —
// напрямую, страница — функциями из sessions.html в vm.
const { test } = require('node:test');
const assert = require('node:assert');

const PickerAnswers = require('../frontend-src/picker-answers.js');
const { allowsOf, allowRefusal, allowAnswered, initialState, render } = PickerAnswers;

const live = { x: 'id-x', y: 'id-y' };
const sessionOf = n => live[n] || null;
const q = (n, name, over = {}) => ({ n, text: `Вставить строку ниже в окно @${name}? (ок)`, options: [{ letter: 'a', text: 'Да' }, { letter: 'b', text: 'Нет' }], ...over });
const frame = (questions, message, over = {}) => ({ kind: 'choices', id: 's1', version: 'v1', notesOk: true, questions, message, ...over });
const block = s => '```\n' + s + '\n```';

// ── кто получает кнопку ─────────────────────────────────────────────────────

test('один вопрос и один блок', () => assert.deepStrictEqual(
  allowsOf(frame([q(248, 'x')], `Вопросы 1-1\n\n${block('a <b> & "c" \'d\' &lt;\nвторая')}\n\nРазрешаешь?`), sessionOf),
  [{ n: 248, name: 'x', target: 'id-x', command: 'a <b> & "c" \'d\' &lt;\nвторая' }]));

test('два вопроса - блоки по порядку; закрытая сессия пары не сдвигает', () => {
  const two = [q(1, 'x'), q(2, 'y')];
  const text = `${block('one')}\n${block('two')}`;
  assert.deepStrictEqual(allowsOf(frame(two, text), sessionOf).map(a => [a.target, a.command]), [['id-x', 'one'], ['id-y', 'two']]);
  assert.deepStrictEqual(allowsOf(frame(two, text), n => (n === 'y' ? 'id-y' : null)).map(a => [a.n, a.command]), [[2, 'two']]);
});

test('слово - в варианте a; имя в кавычках кода и повтор имени считаются', () => {
  const text = block('cmd');
  const via = over => allowsOf(frame([q(1, 'x', over)], text), sessionOf).map(a => a.name);
  assert.deepStrictEqual(via({ text: 'Строка в окне `@x`? (ok)', options: [{ letter: 'a', text: 'Insert it' }] }), ['x']);
  assert.deepStrictEqual(via({ text: 'Окно @x, потом снова @x. (ок)', options: [{ letter: 'A', text: 'вставил' }] }), ['x']);
  assert.deepStrictEqual(via({ text: 'Paste into **@x**? (OK)' }), ['x']);
});

test('кнопки нет', () => {
  const none = (qs, msg = block('cmd'), over) => assert.deepStrictEqual(allowsOf(frame(qs, msg, over), sessionOf), [], JSON.stringify([qs[0].text, msg, over]));
  none([q(1, 'x', { text: 'Вставить в @x?' })]);                       // нет (ок)
  none([q(1, 'x', { text: 'Закрыть @x? (ок)' })]);                     // не про вставку
  none([q(1, 'x', { text: 'Вставить в @x или @y? (ок)' })]);           // две сессии
  none([q(1, 'x', { options: [{ letter: 'b', text: 'Нет' }] })]);      // нет варианта a
  none([q(1, 'x')], `${block('1')}\n${block('2')}`);                   // блоков больше
  none([q(1, 'x')], 'без блока, только `код`');
  none([q(1, 'x')], '```\nобрезано…');
  none([q(1, 'x')], `${block('cmd')}\nхвост обрезан…`);
  none([q(1, 'x')], block('cmd'), { readOnly: true });
  none([q(1, 'x')], block('cmd'), { id: 'id-x' });                     // сама себе
  none([q(1, 'x')], block('  '));                                      // пустая команда
  none([q(1, 'x')], block('cmd'), { kind: 'dialog' });
  none([q(1, 'x', { text: null })]);
  assert.deepStrictEqual(allowsOf(frame([q(1, 'x')], block('cmd'))), [], 'без sessionOf');
  assert.deepStrictEqual(allowsOf(null, sessionOf), []);
});

// ── куда можно печатать и чем отвечать ──────────────────────────────────────

test('allowRefusal', () => {
  const ok = [{ kind: 'review', notesOk: true }, { kind: 'none', reason: 'агент работает', notesOk: true }, { kind: 'choices', notesOk: true }];
  for (const f of ok) assert.strictEqual(allowRefusal({ id: 't', ...f }, 't'), '');
  assert.strictEqual(allowRefusal({ id: 't', kind: 'dialog' }, 't'), 'a dialog is open');
  assert.strictEqual(allowRefusal({ id: 't', kind: 'none', reason: 'окна нет' }, 't'), 'the session has no window');
  assert.strictEqual(allowRefusal({ id: 't', kind: 'review', notesOk: true, readOnly: true, reason: 'окна нет' }, 't'), 'the session has no window');
  assert.ok(allowRefusal({ id: 'other', kind: 'review', notesOk: true }, 't'));
  assert.ok(allowRefusal({ id: 't', kind: 'choices' }, 't'));
  assert.ok(allowRefusal(null, 't'));
});

test('allowAnswered: последний вопрос - отправка, иначе отметка и следующий', () => {
  const one = allowAnswered(initialState(frame([q(248, 'x')], '')), 248, []);
  assert.deepStrictEqual(one.send.picks, [{ n: 248, letter: 'a' }]);
  const two = allowAnswered(initialState(frame([q(1, 'x'), q(2, 'y')], '')), 1, []);
  assert.strictEqual(two.send, undefined);
  assert.deepStrictEqual([two.state.picks, two.state.current], [[{ n: 1, letter: 'a' }], 2]);
  const again = allowAnswered({ ...initialState(frame([q(1, 'x')], '')), picks: [{ n: 1, letter: 'b' }] }, 1, []);
  assert.deepStrictEqual(again.send.picks, [{ n: 1, letter: 'a' }], 'прежний b заменён');
  const repeat = allowAnswered({ ...initialState(frame([q(1, 'x')], '')), picks: [{ n: 1, letter: 'a' }] }, 1, []);
  assert.deepStrictEqual(repeat.send.picks, [{ n: 1, letter: 'a' }]);
  // Вопроса в кадре нет — чужие выборы не отправляются.
  const gone = allowAnswered({ ...initialState(frame([q(1, 'x')], '')), picks: [{ n: 1, letter: 'b' }] }, 9, []);
  assert.strictEqual(gone.send, undefined);
});

// ── разметка ────────────────────────────────────────────────────────────────

const qtext = html => /<div class="ans-qtext">([\s\S]*?)<\/div>/.exec(html)[1];
const cmd = 'echo "<b>" & \'x\'\nвторая';
const marked = over => render(initialState(frame([q(248, 'x')], block(cmd))), 0, { sessionOf, canClarify: true, ...over });

test('щит, ✎ и ? - в одном .ans-acts, подсказка атрибутами, новых текстовых узлов нет', () => {
  const html = marked();
  const inner = qtext(html);
  assert.match(inner, /<span class="ans-acts"><button type="button" class="ans-allow" data-q="248" aria-label="Send the command to @x and answer 248a"><svg[^>]*>(<path[^>]*\/>)+<\/svg><\/button><span class="ans-tip" data-to="Send to @x, then answer 248a" data-command="echo &quot;&lt;b&gt;&quot; &amp; &#39;x&#39;\nвторая"><\/span><button type="button" class="ans-own"[^>]*><svg[^>]*>(<path[^>]*\/>)+<\/svg><\/button><button type="button" class="ans-ask"[^>]*><svg[^>]*>(<path[^>]*\/>)+<\/svg><\/button><\/span>$/);
  assert.ok(!/class="ans-allow"[^>]*title=/.test(inner), 'подсказка своя, не title');
  assert.strictEqual(inner.replace(/<[^>"']*(?:(?:"[^"]*"|'[^']*')[^>"']*)*>/g, ''), '248. Вставить строку ниже в окно @x? (ок)');
});

test('состояние allowed - классом кнопки, и получает пару целиком', () => {
  for (const state of ['busy', 'done', 'fail', 'unclear']) {
    const seen = [];
    const html = marked({ allowed: a => { seen.push(a); return state; } });
    assert.ok(html.includes(`class="ans-allow ${state}"`), state);
    assert.deepStrictEqual(seen[0], { n: 248, name: 'x', target: 'id-x', command: cmd });
  }
});

test('без кандидатов щита нет; ни одной кнопки - нет и ans-acts', () => {
  const html = render(initialState(frame([q(248, 'x', { text: 'Что? (ок)' })], block('cmd'))), 0, { sessionOf });
  assert.ok(!html.includes('ans-allow') && html.includes('<span class="ans-acts"><button type="button" class="ans-own"'), html);
  const bare = render(initialState(frame([q(248, 'x', { text: 'Что?' })], '', { notesOk: false })), 0, { sessionOf });
  assert.ok(!bare.includes('ans-acts'), bare);
});
