// Режим ответов: клавиши и вид. Кадр приходит от менеджера своей машины
// (контракт `/claude-wt/session-answers` — в парном плане windows11-manager),
// модуль только ведёт выбор и рисует; печатает менеджер.
const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../frontend-src/picker-answers');

function choicesFrame(over = {}) {
  return {
    version: 'v1', id: 's1', name: 'budva-head', state: 'review', at: 1000,
    kind: 'choices',
    questions: [
      { n: 1, text: 'Поставить обход?', options: [{ letter: 'a', text: 'Да' }, { letter: 'b', text: 'Нет' }], recommended: 'a' },
      { n: 2, text: 'Куда класть ноту?', options: [{ letter: 'a', text: 'Notes/claude-wt' }, { letter: 'b', text: 'Notes/2026/12' }], recommended: null },
    ],
    waiting: [{ id: 's1', name: 'budva-head' }, { id: 's2', name: 'other' }, { id: 's3', name: 'third' }],
    ...over,
  };
}

function dialogFrame(over = {}) {
  return {
    version: 'd1', id: 's1', name: 'budva-head', state: 'active', at: 1000,
    kind: 'dialog',
    dialog: { question: 'Какой вариант?', options: [{ n: 1, text: 'Первый' }, { n: 2, text: 'Второй' }] },
    waiting: [{ id: 's1', name: 'budva-head' }],
    ...over,
  };
}

/** Нажать клавиши по очереди и вернуть последний результат. */
function press(state, ...keys) {
  let out = { state };
  for (const k of keys) out = A.onKey(out.state, k);
  return out;
}

test('initialState ставит текущим первый вопрос', () => {
  const st = A.initialState(choicesFrame());
  assert.deepStrictEqual(st.picks, []);
  assert.strictEqual(st.current, 1);
  assert.strictEqual(st.hint, '');
  assert.strictEqual(A.initialState(dialogFrame()).current, null);
});

test('буква отвечает на текущий вопрос и переводит к следующему', () => {
  const out = press(A.initialState(choicesFrame()), 'a');
  assert.deepStrictEqual(out.state.picks, [{ n: 1, letter: 'a' }]);
  assert.strictEqual(out.state.current, 2);
  assert.strictEqual(out.send, undefined);
  assert.strictEqual(out.handled, true);
});

test('повторная буква того же вопроса заменяет пару', () => {
  const st = press(A.initialState(choicesFrame()), 'a', '1', 'b').state;
  assert.deepStrictEqual(st.picks, [{ n: 1, letter: 'b' }]);
});

test('буквы без такого варианта нет — подсказка, пары не меняются', () => {
  const out = press(A.initialState(choicesFrame()), 'z');
  assert.deepStrictEqual(out.state.picks, []);
  assert.match(out.state.hint, /no option z/);
});

test('цифра выбирает вопрос, Backspace снимает последнюю пару', () => {
  let st = press(A.initialState(choicesFrame()), '2').state;
  assert.strictEqual(st.current, 2);
  st = press(st, 'b', 'a').state; // 2b, затем текущий — 1, 1a
  assert.deepStrictEqual(st.picks, [{ n: 2, letter: 'b' }, { n: 1, letter: 'a' }]);
  st = press(st, 'Backspace').state;
  assert.deepStrictEqual(st.picks, [{ n: 2, letter: 'b' }]);
  assert.strictEqual(st.current, 1);
});

test('Enter без пар — подсказка, без отправки', () => {
  const out = press(A.initialState(choicesFrame()), 'Enter');
  assert.strictEqual(out.send, undefined);
  assert.strictEqual(out.state.hint, 'choose an answer');
});

test('Enter шлёт пары по порядку n с версией кадра', () => {
  const out = press(A.initialState(choicesFrame()), '2', 'b', 'a', 'Enter');
  assert.deepStrictEqual(out.send, {
    id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }, { n: 2, letter: 'b' }],
  });
});

test('буква в верхнем регистре — та же буква', () => {
  const st = press(A.initialState(choicesFrame()), 'A').state;
  assert.deepStrictEqual(st.picks, [{ n: 1, letter: 'a' }]);
});

test('в диалоге цифра шлёт пункт сразу', () => {
  const out = press(A.initialState(dialogFrame()), '2');
  assert.deepStrictEqual(out.send, { id: 's1', version: 'd1', picks: [{ option: 2 }] });
  const miss = press(A.initialState(dialogFrame()), '7');
  assert.strictEqual(miss.send, undefined);
});

test('Tab, Shift+Tab и Esc называют переход', () => {
  const st = A.initialState(choicesFrame());
  assert.strictEqual(A.onKey(st, 'Tab').go, 'next');
  assert.strictEqual(A.onKey(st, { key: 'Tab', shift: true }).go, 'prev');
  assert.strictEqual(A.onKey(st, 'Escape').go, 'back');
});

test('незнакомая клавиша не перехватывается', () => {
  assert.strictEqual(A.onKey(A.initialState(choicesFrame()), 'ArrowDown').handled, false);
  // Буквы с модификатором — хоткеи пикера (^K и соседи), не ответ.
  assert.strictEqual(A.onKey(A.initialState(choicesFrame()), { key: 'k', ctrl: true }).handled, false);
});

test('у none клавиши ответа ничего не шлют', () => {
  const st = A.initialState({ version: 'n1', id: null, kind: 'none', reason: 'никто не ждёт', waiting: [] });
  assert.strictEqual(press(st, '1').send, undefined);
  assert.strictEqual(press(st, 'Enter').send, undefined);
});

test('stale сбрасывает пары и рисует новый кадр', () => {
  const st = press(A.initialState(choicesFrame()), 'a').state;
  const fresh = choicesFrame({ version: 'v2' });
  const out = A.onResult(st, { error: 'stale', frame: fresh }, 'next');
  assert.strictEqual(out.state.frame.version, 'v2');
  assert.deepStrictEqual(out.state.picks, []);
  assert.strictEqual(out.state.hint, 'questions changed');
  assert.strictEqual(out.go, undefined);
});

test('sent при next без других ждущих — close', () => {
  const st = A.initialState(choicesFrame());
  const after = { version: 'v9', id: 's1', kind: 'none', reason: 'нет вопросов', waiting: [] };
  assert.strictEqual(A.onResult(st, { result: 'sent', frame: after }, 'next').go, 'close');
  const others = { ...after, waiting: [{ id: 's2', name: 'other' }] };
  assert.strictEqual(A.onResult(st, { result: 'sent', frame: others }, 'next').go, 'next');
  assert.strictEqual(A.onResult(st, { result: 'sent', frame: others }, 'close').go, 'close');
  const stay = A.onResult(st, { result: 'sent', frame: others }, 'stay');
  assert.strictEqual(stay.go, 'stay');
  assert.strictEqual(stay.state.frame.version, 'v9');
});

test('после sent в stay — кадр none «ответ отправлен», повторно не шлётся', () => {
  // Контракт (уточнение 06.12): кадр этой сессии после отправки — none с
  // причиной «ответ отправлен», пока хук не сменит ответ. Это и защита от
  // второго ответа: у none клавиши ответа ничего не шлют.
  const st = press(A.initialState(choicesFrame()), 'a').state;
  const after = { version: 'v5', id: 's1', name: 'budva-head', kind: 'none', reason: 'ответ отправлен', waiting: [] };
  const out = A.onResult(st, { result: 'sent', frame: after }, 'stay');
  assert.strictEqual(out.go, 'stay');
  assert.ok(A.render(out.state, 0).includes('answer sent'));
  assert.strictEqual(press(out.state, 'a', 'Enter').send, undefined);
});

test('диалог продолжается — после пункта остаёмся на его следующем вопросе', () => {
  const st = A.initialState(dialogFrame());
  const next = dialogFrame({ version: 'd2', waiting: [{ id: 's1' }, { id: 's2' }] });
  const out = A.onResult(st, { result: 'sent', frame: next }, 'next');
  assert.strictEqual(out.go, 'stay');
  assert.strictEqual(out.state.frame.version, 'd2');
});

test('refused и unclear — кадр из ответа и причина подсказкой', () => {
  const st = press(A.initialState(choicesFrame()), 'a').state;
  const out = A.onResult(st, { result: 'refused', reason: 'поле ввода не пустое', frame: choicesFrame({ version: 'v3' }) }, 'next');
  assert.strictEqual(out.state.frame.version, 'v3');
  assert.strictEqual(out.state.hint, 'the input box is not empty');
  assert.strictEqual(out.go, undefined);
  const unclear = A.onResult(st, { result: 'unclear', reason: 'send failed' }, 'next');
  assert.strictEqual(unclear.state.frame.version, 'v1', 'без кадра в ответе остаётся прежний');
  assert.strictEqual(unclear.state.hint, 'send failed');
});

test('neighbour идёт по waiting по кругу и пропускает текущую', () => {
  const f = choicesFrame();
  assert.strictEqual(A.neighbour(f, 's1', 1), 's2');
  assert.strictEqual(A.neighbour(f, 's3', 1), 's1');
  assert.strictEqual(A.neighbour(f, 's1', -1), 's3');
  // Отвеченной сессии в waiting уже нет — вперёд значит первая в списке.
  assert.strictEqual(A.neighbour(f, 'gone', 1), 's1');
  assert.strictEqual(A.neighbour(f, 'gone', -1), 's3');
  assert.strictEqual(A.neighbour({ waiting: [{ id: 's1' }] }, 's1', 1), null);
  assert.strictEqual(A.neighbour({ waiting: [] }, null, 1), null);
  assert.strictEqual(A.neighbour({}, null, 1), null);
});

test('reasonText переводит причины менеджера, незнакомые оставляет', () => {
  assert.strictEqual(A.reasonText('никто не ждёт'), 'nobody is waiting');
  assert.strictEqual(A.reasonText('диалог разрешения не поддерживается'), 'permission dialogs are not supported');
  assert.strictEqual(A.reasonText('ответ отправлен'), 'answer sent');
  assert.strictEqual(A.reasonText('курсор в поле ввода диалога'), 'the cursor is in the dialog input');
  assert.strictEqual(A.reasonText('something new'), 'something new');
  assert.strictEqual(A.reasonText(undefined), '');
});

test('render экранирует текст вопроса и показывает «текст не разобран»', () => {
  const f = choicesFrame();
  f.questions[0].text = '<b>evil</b> & co';
  let html = A.render(press(A.initialState(f), 'a').state, 1000 * 1000 + 120000);
  assert.ok(html.includes('&lt;b&gt;evil&lt;/b&gt; &amp; co'));
  assert.ok(!html.includes('<b>evil'));
  assert.ok(html.includes('(recommended)'));
  assert.ok(html.includes('budva-head'));
  assert.ok(html.includes('1 of 3 waiting'));
  assert.ok(html.includes('answer: 1a 2_'));
  assert.ok(html.includes('2m'));

  const missing = A.initialState(choicesFrame({
    textMissing: true,
    questions: [{ n: 1, text: null, options: [{ letter: 'a', text: null }, { letter: 'b', text: null }], recommended: null }],
  }));
  html = A.render(missing, 1000 * 1000);
  assert.ok(html.includes('text not parsed'));
  assert.ok(html.includes('a)'));
});

test('render диалога и none', () => {
  let html = A.render(A.initialState(dialogFrame()), 1000 * 1000);
  assert.ok(html.includes('Какой вариант?'));
  assert.ok(html.includes('2. Второй'));
  html = A.render(A.initialState({ version: 'n', id: null, kind: 'none', reason: 'никто не ждёт', waiting: [] }), 0);
  assert.ok(html.includes('nobody is waiting'));
  html = A.render(A.initialState({ version: 'n', id: 's9', name: 'x', kind: 'none', reason: 'окна нет', waiting: [{ id: 's2' }] }), 0);
  assert.ok(html.includes('1 waiting'), 'сессии нет в waiting — счёт без позиции');
});

test('render показывает подсказку и ошибку состояния', () => {
  const st = { ...A.initialState(choicesFrame()), hint: 'choose an answer' };
  assert.ok(A.render(st, 0).includes('choose an answer'));
  const err = A.errorState('the manager does not know answers mode - update windows11-manager');
  assert.strictEqual(err.frame.kind, 'none');
  assert.ok(A.render(err, 0).includes('update windows11-manager'));
});

// ── находки ревью codex 06.12 ──────────────────────────────────────────────

test('пока грузится соседняя, клавиши ответа ничего не шлют', () => {
  // Tab спрашивает кадр соседней; до ответа на экране «Loading…», и Enter не
  // должен уйти в сессию, которую человек только что покинул.
  const st = A.loadingState(choicesFrame());
  assert.strictEqual(st.frame.kind, 'none');
  assert.deepStrictEqual(st.frame.waiting, choicesFrame().waiting, 'ждущие прошлого кадра остаются для Tab');
  for (const k of ['a', '1', 'Enter']) assert.strictEqual(A.onKey(st, k).send, undefined, k);
  assert.ok(A.render(st, 0).includes('Loading…'));
});

test('ответ на отправку по прошлому кадру не трогает текущий', () => {
  // Отправили по v1, потом Tab увёл на другую сессию: опоздавший ответ не
  // должен ни подменить кадр, ни закрыть пикер.
  const sent = { id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }] };
  const now = A.initialState(choicesFrame({ id: 's2', version: 'w1' }));
  const out = A.onResult(now, { result: 'sent', frame: { id: 's1', kind: 'none', waiting: [] } }, 'close', sent);
  assert.strictEqual(out.late, true);
  assert.strictEqual(out.go, undefined);
  assert.strictEqual(out.state, now);
  // Тот же кадр — ответ применяется как обычно.
  const same = A.initialState(choicesFrame());
  assert.strictEqual(A.onResult(same, { result: 'sent', frame: { id: 's1', kind: 'none', waiting: [] } }, 'close', sent).go, 'close');
});

test('keyOfEvent: буквы и цифры по коду клавиши, Numpad без NumLock — не цифра, автоповтор — ничего', () => {
  assert.strictEqual(A.keyOfEvent({ code: 'KeyA', key: 'ф' }), 'a');
  assert.strictEqual(A.keyOfEvent({ code: 'Digit2', key: '"' }), '2');
  assert.strictEqual(A.keyOfEvent({ code: 'Numpad3', key: '3' }), '3');
  assert.strictEqual(A.keyOfEvent({ code: 'Numpad1', key: 'End' }), 'End');
  assert.strictEqual(A.keyOfEvent({ code: 'Enter', key: 'Enter' }), 'Enter');
  // Зажатая цифра диалога ответила бы тем же пунктом и на следующий вопрос.
  assert.strictEqual(A.keyOfEvent({ code: 'Digit1', key: '1', repeat: true }), null);
});

// ── находки второго прогона ревью codex и уточнения контракта 06.12 ─────────

test('answersArmed: режим включается префиксом с пробелом, `/api` — обычный поиск', () => {
  // Без пробела `/a` при наборе `/api` открыл бы режим и съел бы `pi` как ответ.
  assert.strictEqual(A.answersArmed('/a '), true);
  assert.strictEqual(A.answersArmed('  /answers  x'), true);
  assert.strictEqual(A.answersArmed('/a'), false);
  assert.strictEqual(A.answersArmed('/api'), false);
  assert.strictEqual(A.answersArmed('/s '), false);
  assert.strictEqual(A.answersArmed(''), false);
});

test('загрузка помнит, куда идёт: второй Tab считается от неё', () => {
  const f = choicesFrame(); // ждут s1, s2, s3
  const st = A.loadingState(f, 's2');
  assert.strictEqual(st.frame.id, 's2');
  assert.strictEqual(st.frame.name, 'other');
  assert.strictEqual(A.neighbour(st.frame, st.frame.id, 1), 's3');
});

test('номер вопроса из двух цифр набирается подряд', () => {
  const qs = Array.from({ length: 12 }, (_, i) => ({ n: i + 1, text: `q${i + 1}`, options: [{ letter: 'a', text: 'x' }], recommended: null }));
  const st = A.initialState(choicesFrame({ questions: qs }));
  assert.strictEqual(press(st, '1', '2').state.current, 12);
  assert.strictEqual(press(st, '1', '0').state.current, 10);
  assert.strictEqual(press(st, '3').state.current, 3);
  // Буква после одной цифры отвечает на вопрос этой цифры.
  const one = press(st, '1', 'a').state;
  assert.deepStrictEqual(one.picks, [{ n: 1, letter: 'a' }]);
  // После буквы цифры набираются заново: `1` `a` `2` — вопрос 2, а не 12.
  assert.strictEqual(press(one, '2').state.current, 2);
});

test('пометка (recommended) не дублирует ту, что агент написал в тексте', () => {
  const f = choicesFrame();
  f.questions[0].options[0].text = 'Красный (рекомендую)';
  const html = A.render(A.initialState(f), 0);
  assert.ok(!html.includes('(recommended)'), html);
  assert.ok(html.includes('Красный (рекомендую)'));
});

test('пометка (recommended) есть, если в тексте варианта своей нет', () => {
  // Правило coord 06.12: своя пометка при recommended === letter, если в тексте
  // нет подстроки «реком»/«recommend» без учёта регистра.
  const html = (text) => {
    const f = choicesFrame();
    f.questions[0].options[0].text = text;
    return A.render(A.initialState(f), 0);
  };
  assert.ok(html('Да').includes('(recommended)'));
  assert.ok(!html('Да — рекомендую').includes('(recommended)'));
  assert.ok(!html('Yes (Recommended)').includes('<span class="ans-rec">'));
  assert.ok(!html('Да, РЕКОМ.').includes('(recommended)'));
  // У textMissing текста нет — пометка нужна.
  const missing = A.initialState(choicesFrame({
    textMissing: true,
    questions: [{ n: 1, text: null, options: [{ letter: 'a', text: null }, { letter: 'b', text: null }], recommended: 'a' }],
  }));
  assert.ok(A.render(missing, 0).includes('(recommended)'));
});

test('новые причины менеджера переведены', () => {
  assert.strictEqual(A.reasonText('у сессии есть тёзка, окно не однозначно'), 'the session has a namesake, its window is ambiguous');
});

test('просмотренные: аргументы кадра несут настройку булевым', () => {
  assert.deepStrictEqual(A.frameArgs('s1', true), { id: 's1', includeSeen: true });
  assert.deepStrictEqual(A.frameArgs(null, false), { id: null, includeSeen: false });
});

test('просмотренные: тело отправки несёт флаг только при включённой настройке', () => {
  const send = { id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }] };
  assert.deepStrictEqual(A.pressBody(send, true), { ...send, includeSeen: true });
  // Выключено — ключа нет вовсе, а не `false`: тело ровно прежнее.
  assert.deepStrictEqual(A.pressBody(send, false), send);
  assert.ok(!('includeSeen' in A.pressBody(send, false)));
  assert.ok(!('includeSeen' in send), 'исходный выбор не меняется');
});
