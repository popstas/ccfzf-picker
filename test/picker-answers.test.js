// Режим ответов: клавиши и вид. Кадр приходит от менеджера своей машины
// (контракт `/claude-wt/session-answers` — в парном плане windows11-manager),
// модуль только ведёт выбор и рисует; печатает менеджер.
const { test } = require('node:test');
const assert = require('node:assert');
const A = require('../frontend-src/picker-answers');

// Начало блока кода: кнопка копирования и открытый `<code>`.
const PRE = `<pre>${A.COPY_BUTTON}<code>`;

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
  const st = press(A.initialState(choicesFrame()), 'a', 'ArrowUp', 'b').state;
  assert.deepStrictEqual(st.picks, [{ n: 1, letter: 'b' }]);
});

test('буквы без такого варианта нет — подсказка, пары не меняются', () => {
  const out = press(A.initialState(choicesFrame()), 'z');
  assert.deepStrictEqual(out.state.picks, []);
  assert.match(out.state.hint, /no option z/);
});

test('цифра выбирает вариант текущего вопроса, как буква', () => {
  // Решение Стаса 09.12: 1–9 — это a–i; переход к следующему тот же.
  const out = press(A.initialState(choicesFrame()), '2');
  assert.deepStrictEqual(out.state.picks, [{ n: 1, letter: 'b' }]);
  assert.strictEqual(out.state.current, 2);
  assert.strictEqual(out.send, undefined);
  const nine = choicesFrame();
  nine.questions[0].options = [...'abcdefghi'].map(letter => ({ letter, text: letter }));
  assert.deepStrictEqual(press(A.initialState(nine), '9').state.picks, [{ n: 1, letter: 'i' }]);
});

test('цифры без такого варианта и ноль пар не меняют', () => {
  const out = press(A.initialState(choicesFrame()), '3');
  assert.deepStrictEqual(out.state.picks, []);
  assert.strictEqual(out.state.hint, 'no option 3 in question 1');
  const zero = press(A.initialState(choicesFrame()), '0');
  assert.deepStrictEqual(zero.state.picks, []);
  assert.strictEqual(zero.handled, true);
});

test('стрелки ходят по вопросам по кругу, Backspace снимает последнюю пару', () => {
  let st = press(A.initialState(choicesFrame()), 'ArrowDown').state;
  assert.strictEqual(st.current, 2);
  assert.strictEqual(press(st, 'ArrowDown').state.current, 1);
  assert.strictEqual(press(A.initialState(choicesFrame()), 'ArrowUp').state.current, 2);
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
  const out = press(A.initialState(choicesFrame()), 'ArrowDown', 'b', 'a', 'Enter');
  assert.deepStrictEqual(out.send, {
    id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }, { n: 2, letter: 'b' }],
  });
});

test('повтор последнего выбора при всех отвеченных — отправка, как Enter', () => {
  // Как на доске: вторым нажатием той же клавиши ответ уходит без Enter.
  const out = press(A.initialState(choicesFrame()), 'a', '2', 'b');
  assert.deepStrictEqual(out.send, {
    id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }, { n: 2, letter: 'b' }],
  });
  // Цифра и буква — одно и то же нажатие.
  assert.ok(press(A.initialState(choicesFrame()), 'a', 'b', '2').send);
  // Другой вариант последнего вопроса — замена пары, не отправка.
  const swap = press(A.initialState(choicesFrame()), 'a', 'b', 'a');
  assert.strictEqual(swap.send, undefined);
  assert.deepStrictEqual(swap.state.picks, [{ n: 1, letter: 'a' }, { n: 2, letter: 'a' }]);
  // Повтор не последней пары тоже не шлёт.
  assert.strictEqual(press(A.initialState(choicesFrame()), 'a', 'b', 'ArrowUp', 'a').send, undefined);
});

test('повтор при неотвеченных вопросах не шлёт', () => {
  const out = press(A.initialState(choicesFrame()), 'a', 'ArrowUp', 'a');
  assert.strictEqual(out.send, undefined);
  assert.deepStrictEqual(out.state.picks, [{ n: 1, letter: 'a' }]);
});

test('повторный клик по последнему выбору шлёт ответ вместе с комментариями', () => {
  const st = press(A.initialState(choicesFrame({ notesOk: true })), 'a', 'b').state;
  const notes = [{ quote: 'обход', comment: 'проверь' }];
  const out = A.onClick(st, { q: 2, letter: 'b' }, notes);
  assert.deepStrictEqual(out.send.picks, [{ n: 1, letter: 'a' }, { n: 2, letter: 'b' }]);
  assert.strictEqual(out.send.notes, A.onKey(st, 'Enter', notes).send.notes);
  assert.ok(out.send.notes);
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
  assert.strictEqual(A.onKey(A.initialState(choicesFrame()), 'ArrowLeft').handled, false);
  // Буквы с модификатором — хоткеи пикера (^K и соседи), не ответ.
  assert.strictEqual(A.onKey(A.initialState(choicesFrame()), { key: 'k', ctrl: true }).handled, false);
});

test('в диалоге и none стрелки съедаются: список под панелью не листается', () => {
  for (const st of [A.initialState(dialogFrame()), A.errorState('x')]) {
    for (const k of ['ArrowUp', 'ArrowDown']) assert.strictEqual(A.onKey(st, k).handled, true, k);
  }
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
  assert.strictEqual(A.onResult(st, { result: 'sent', frame: after }, 'next').go, 'nobody');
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
  assert.strictEqual(A.queueText(f), '[1 of 3 waiting]');
  assert.ok(html.includes('answer: 1a 2_'));
  // Возраста в шапке больше нет (шапка — строка списка, у неё свой возраст справа).
  assert.ok(!html.includes('2m'));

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
  assert.strictEqual(A.queueText({ id: 's9', waiting: [{ id: 's2' }] }), '[1 waiting]', 'сессии нет в waiting — счёт без позиции');
  assert.strictEqual(A.queueText({ id: 's2', waiting: [{ id: 's2' }], newer: true }), 'new answer · ^R [1 of 1 waiting]');
  assert.strictEqual(A.queueText({ id: 's2', waiting: [], newer: true }, true), 'new answer', 'на телефоне клавиш нет');
});

test('render показывает ошибку состояния', () => {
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
  assert.deepStrictEqual(A.frameArgs('s1', true), { id: 's1', includeSeen: true, active: false });
  assert.deepStrictEqual(A.frameArgs(null, false), { id: null, includeSeen: false, active: false });
});

test('просмотренные: тело отправки несёт флаг только при включённой настройке', () => {
  const send = { id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }] };
  assert.deepStrictEqual(A.pressBody(send, true), { ...send, includeSeen: true });
  // Выключено — ключа нет вовсе, а не `false`: тело ровно прежнее.
  assert.deepStrictEqual(A.pressBody(send, false), send);
  assert.ok(!('includeSeen' in A.pressBody(send, false)));
  assert.ok(!('includeSeen' in send), 'исходный выбор не меняется');
});

// ── мышь ───────────────────────────────────────────────────────────────────

test('клик по варианту выбирает его в его вопросе', () => {
  const out = A.onClick(A.initialState(choicesFrame()), { q: 2, letter: 'b' });
  assert.deepStrictEqual(out.state.picks, [{ n: 2, letter: 'b' }]);
  assert.strictEqual(out.state.current, 1, 'дальше — следующий без ответа');
  assert.strictEqual(out.send, undefined);
  assert.strictEqual(out.handled, true);
});

test('клик по вопросу делает его текущим', () => {
  const out = A.onClick(A.initialState(choicesFrame()), { q: 2 });
  assert.strictEqual(out.state.current, 2);
  assert.deepStrictEqual(out.state.picks, []);
});

test('кнопка Send — тот же Enter', () => {
  const empty = A.onClick(A.initialState(choicesFrame()), { send: true });
  assert.strictEqual(empty.send, undefined);
  assert.strictEqual(empty.state.hint, 'choose an answer');
  const st = press(A.initialState(choicesFrame()), 'a').state;
  assert.deepStrictEqual(A.onClick(st, { send: true }).send, { id: 's1', version: 'v1', picks: [{ n: 1, letter: 'a' }] });
});

test('в диалоге клик по пункту отправляет сразу', () => {
  const out = A.onClick(A.initialState(dialogFrame()), { option: 2 });
  assert.deepStrictEqual(out.send, { id: 's1', version: 'd1', picks: [{ option: 2 }] });
});

test('клик по тому, чего в кадре нет, ничего не делает', () => {
  const none = A.errorState('Loading…');
  for (const target of [{ q: 1, letter: 'a' }, { q: 1 }, { option: 1 }, { send: true }]) {
    assert.strictEqual(A.onClick(none, target).send, undefined);
  }
  assert.strictEqual(A.onClick(A.initialState(choicesFrame()), { q: 7, letter: 'a' }).handled, false);
  assert.strictEqual(A.onClick(A.initialState(dialogFrame()), {}).handled, false);
});

test('render несёт адреса клика, кнопку Send и новые подсказки', () => {
  let html = A.render(A.initialState(choicesFrame()), 0);
  assert.ok(html.includes('data-q="2" data-letter="b"'), html);
  assert.ok(/class="ans-q current" data-q="1"/.test(html), html);
  assert.ok(/<button type="button" class="ans-send" title="[^"]*">Send<\/button>/.test(html), html);
  assert.ok(keysOf(html).includes('1-9 or letter choose · ↑↓ question'));
  html = A.render(A.initialState(dialogFrame()), 0);
  assert.ok(html.includes('data-option="2"'), html);
  assert.ok(html.includes('digit or click choose'));
  assert.ok(!html.includes('ans-send'), 'в диалоге пункт уходит сразу, кнопки нет');
});

// ── последний комментарий (`frame.message`) ─────────────────────────────────

test('markdown сначала экранирует HTML: тегов из сообщения в разметке нет', () => {
  // CSP у окна выключен: `<img onerror>` из текста агента выполнился бы.
  const html = A.markdown([
    '<script>alert(1)</script>',
    '# <img src=x onerror=alert(1)>',
    '- **<b>жирно</b>** и `<i>код</i>`',
    '```',
    '</code></pre><img src=x onerror=alert(2)>',
    '```',
    '[клик](x" onmouseover="alert(3))',
    '[клик](http://a/"onmouseover="y)',
  ].join('\n'));
  assert.ok(!/<(script|img|b|i)[\s>]/.test(html), html);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(!/ on\w+="/.test(html), html);
});

test('markdown: абзацы, заголовок, жирный, курсив, код', () => {
  const html = A.markdown('## Итог\n\nСделано **всё** и *даже* _больше_: `npm test`.\nвторая строка\n\nновый абзац');
  assert.strictEqual(html, '<div class="md-h">Итог</div>'
    + '<p>Сделано <strong>всё</strong> и <em>даже</em> <em>больше</em>: <code>npm test</code>.<br>вторая строка</p>'
    + '<p>новый абзац</p>');
  assert.strictEqual(A.markdown('**в `x` тут**'), '<p><strong>в <code>x</code> тут</strong></p>');
});

test('markdown: шаблоны файлов и имена с подчёркиваниями курсивом не становятся', () => {
  for (const text of ['*.js и *.ts', 'вызов __init__ и a_b_c', '2*3*4 = 24', 'x * y * z', 'путь `a_*_b*`']) {
    assert.ok(!/<(em|strong)>/.test(A.markdown(text)), text);
  }
});

test('markdown: списки с номерами и вложенностью', () => {
  const html = A.markdown('- один\n  продолжение\n  - вложенный\n3. третий\n\nпосле');
  assert.strictEqual(html, '<div class="md-li md-d0"><span class="md-m">•</span><span>один продолжение</span></div>'
    + '<div class="md-li md-d1"><span class="md-m">•</span><span>вложенный</span></div>'
    + '<div class="md-li md-d0"><span class="md-m">3.</span><span>третий</span></div>'
    + '<p>после</p>');
});

test('markdown: блок кода не разбирается, незакрытый не теряет хвост', () => {
  assert.strictEqual(A.markdown('```js\n**a**\n\n# b\n```\nтекст'), PRE + '**a**\n\n# b</code></pre><p>текст</p>');
  assert.strictEqual(A.markdown('````\n```\nвнутри\n```\n````'), PRE + '```\nвнутри\n```</code></pre>');
  // Сообщение обрезано по размеру посреди блока.
  assert.strictEqual(A.markdown('```\nхвост'), PRE + 'хвост</code></pre>');
});

test('markdown: у блока кода кнопка копирования без текста, и в цитате тоже', () => {
  for (const text of ['```\nx\n```', '> ```\n> x\n> ```']) {
    assert.match(A.markdown(text), /<pre><button type="button" class="ans-copy" aria-label="Copy">.*<\/button><code>x<\/code><\/pre>/);
  }
  // Текстовый узел в кнопке попал бы в `answersTextNodes` и сдвинул цитаты Alt+Q.
  assert.strictEqual(A.COPY_BUTTON.replace(/<[^>]*>/g, ''), '');
});

test('markdown: ссылка — текст без перехода', () => {
  const html = A.markdown('см. [план](docs/plan.md) и [`код`](a_b_c)');
  assert.ok(!html.includes('<a'), html);
  assert.ok(html.includes('<span class="md-link" title="docs/plan.md">план</span>'), html);
  assert.ok(html.includes('<span class="md-link" title="a_b_c"><code>код</code></span>'), html);
});

// ── таблицы ─────────────────────────────────────────────────────────────────

const TABLE_AB = '<div class="md-table"><table><thead><tr><th>A</th><th>B</th></tr></thead>'
  + '<tbody><tr><td>1</td><td>2</td></tr></tbody></table></div>';

test('markdown: таблица с внешними | и без них', () => {
  assert.strictEqual(A.markdown('| A | B |\n|---|---|\n| 1 | 2 |'), TABLE_AB);
  assert.strictEqual(A.markdown('A | B\n--|--\n1 | 2'), TABLE_AB);
});

test('markdown: выравнивание берётся из разделителя', () => {
  const html = A.markdown('| a | b | c | d |\n|:--|:-:|--:|---|\n| 1 | 2 | 3 | 4 |');
  assert.deepStrictEqual([...html.matchAll(/<th( style="text-align:(\w+)")?>/g)].map(m => m[2] || null), ['left', 'center', 'right', null]);
  assert.ok(html.includes('<td style="text-align:right">3</td>'), html);
});

test('markdown: | внутри кода и \\| колонки не делят', () => {
  const html = A.markdown('| cmd | note |\n|---|---|\n| `a | b` | x \\| y |');
  assert.ok(html.includes('<td><code>a | b</code></td><td>x | y</td>'), html);
  // Серия из двух кавычек закрывается такой же серией.
  assert.ok(A.markdown('a | b\n-|-\n`` x | `y `` | z').includes('<td><code>x | `y</code></td><td>z</td>'));
});

test('markdown: ячейки разбираются как строка — жирный, код, ссылка', () => {
  const html = A.markdown('| a | b |\n|---|---|\n| **да** | [тут](u) |');
  assert.ok(html.includes('<td><strong>да</strong></td><td><span class="md-link" title="u">тут</span></td>'), html);
});

test('markdown: без разделителя и с чужим числом колонок это абзац', () => {
  assert.strictEqual(A.markdown('| a | b |\n| 1 | 2 |'), '<p>| a | b |<br>| 1 | 2 |</p>');
  assert.ok(!A.markdown('| a | b |\n|---|\n| 1 | 2 |').includes('<table'));
  assert.ok(!A.markdown('| a | b |\n|-x-|---|').includes('<table'));
});

test('markdown: таблица между абзацами, тело кончается пустой строкой или строкой без |', () => {
  assert.strictEqual(A.markdown('до\n| A | B |\n|---|---|\n| 1 | 2 |\nпосле\n\nконец'), '<p>до</p>' + TABLE_AB + '<p>после</p><p>конец</p>');
  assert.strictEqual(A.markdown('до\n\nA|B\n-|-\n1|2\n\nпосле'), '<p>до</p>' + TABLE_AB + '<p>после</p>');
});

test('markdown: короткая строка тела дополняется, длинная обрезается', () => {
  const html = A.markdown('| A | B |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |');
  assert.ok(html.includes('<tr><td>1</td><td></td></tr><tr><td>1</td><td>2</td></tr>'), html);
});

test('markdown: HTML в ячейке экранирован', () => {
  const html = A.markdown('| <img src=x onerror=alert(1)> | `<b>` |\n|---|---|\n| <script>x</script> | ok |');
  assert.ok(!/<(img|b|script)[\s>]/.test(html), html);
  assert.ok(html.includes('<th>&lt;img src=x onerror=alert(1)&gt;</th>'), html);
});

test('markdown: таблица внутри пункта списка остаётся текстом', () => {
  const html = A.markdown('- пункт\n  | A | B |\n  |---|---|\n  | 1 | 2 |');
  assert.ok(!html.includes('<table'), html);
});

test('render кладёт message под вопросами, без поля не рисует ничего', () => {
  const html = A.render(A.initialState(choicesFrame({ message: 'Всё **готово**' })), 0);
  assert.ok(html.includes('<div class="ans-msg"><p>Всё <strong>готово</strong></p></div>'), html);
  // Под всем, чем отвечают: длинный текст не выталкивает вопросы и Send.
  assert.ok(html.indexOf('ans-msg') > html.indexOf('ans-keys'));
  for (const message of [undefined, '', '  \n ', null, 42]) {
    assert.ok(!A.render(A.initialState(choicesFrame({ message })), 0).includes('ans-msg'), String(message));
  }
});

test('render: в кадре dialog message рисуется под вопросом и пунктами, с markdown и таблицей', () => {
  const html = A.render(A.initialState(dialogFrame({ message: 'Итог **готов**\n\n| A | B |\n|---|---|\n| 1 | 2 |' })), 0);
  assert.ok(html.includes('<div class="ans-msg"><p>Итог <strong>готов</strong></p><div class="md-table"><table>'), html);
  // Последним: после вопроса, пунктов и подсказки клавиш.
  assert.ok(html.indexOf('ans-msg') > html.indexOf('ans-keys'));
  assert.ok(html.indexOf('ans-keys') > html.indexOf('data-option="2"'));
  // Список комментариев у dialog не рисуется даже при переданных notes.
  const noted = A.render(A.initialState(dialogFrame({ message: 'x' })), 0, { notes: [{ quote: 'q', comment: 'c' }], noteKey: 'Alt+Q' });
  assert.ok(!noted.includes('ans-anns') && !noted.includes('comment'), noted);
});

test('render: dialog без message или с пустым — без .ans-msg, HTML в message экранирован', () => {
  for (const message of [undefined, '', '  \n ', null, 42]) {
    assert.ok(!A.render(A.initialState(dialogFrame({ message })), 0).includes('ans-msg'), String(message));
  }
  const html = A.render(A.initialState(dialogFrame({ message: '<img src=x onerror=alert(1)>' })), 0);
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;') && !html.includes('<img'), html);
  // none message не рисует, как и раньше.
  assert.ok(!A.render(A.initialState({ kind: 'none', reason: 'x', waiting: [], message: 'x' }), 0).includes('ans-msg'));
});

// ── находки ревью codex 09.12 ──────────────────────────────────────────────

test('markdown: цитата — один blockquote без знака, пустая `>` делит абзацы, список после неё', () => {
  assert.strictEqual(
    A.markdown('Вот так:\n> первый\n> ещё строка\n>\n>второй\n- пункт'),
    '<p>Вот так:</p><blockquote><p>первый<br>ещё строка</p><p>второй</p></blockquote>'
      + '<div class="md-li md-d0"><span class="md-m">•</span><span>пункт</span></div>');
  // Ленивого продолжения нет: строка без `>` уже снаружи.
  assert.strictEqual(A.markdown('> в цитате\nснаружи'), '<blockquote><p>в цитате</p></blockquote><p>снаружи</p>');
});

test('markdown: внутри цитаты — вложенная цитата, список, код и таблица', () => {
  assert.strictEqual(A.markdown('> раз\n>> два\n> > три'), '<blockquote><p>раз</p><blockquote><p>два<br>три</p></blockquote></blockquote>');
  assert.strictEqual(
    A.markdown('> - пункт\n> ```\n> > код\n> ```'),
    '<blockquote><div class="md-li md-d0"><span class="md-m">•</span><span>пункт</span></div>' + PRE + '&gt; код</code></pre></blockquote>');
  assert.strictEqual(A.markdown('> | A | B |\n> |---|---|\n> | 1 | 2 |'), `<blockquote>${TABLE_AB}</blockquote>`);
  assert.strictEqual(A.markdown('| A | B |\n|---|---|\n| 1 | 2 |\n> a | b'), `${TABLE_AB}<blockquote><p>a | b</p></blockquote>`);
});

test('markdown: в блоке кода `>` — текст, HTML в цитате экранирован один раз', () => {
  assert.strictEqual(A.markdown('```\n> a\n```'), PRE + '&gt; a</code></pre>');
  assert.strictEqual(A.markdown('> <b> &amp;'), '<blockquote><p>&lt;b&gt; &amp;amp;</p></blockquote>');
});

test('markdown: цитата под пунктом — не текст пункта, вложенность за ней та же', () => {
  assert.strictEqual(
    A.markdown('- пункт\n  - вложенный\n  > цитата\n  - соседний'),
    '<div class="md-li md-d0"><span class="md-m">•</span><span>пункт</span></div>'
      + '<div class="md-li md-d1"><span class="md-m">•</span><span>вложенный</span></div>'
      + '<blockquote><p>цитата</p></blockquote>'
      + '<div class="md-li md-d1"><span class="md-m">•</span><span>соседний</span></div>');
});

test('markdown: тысячи `>` подряд стек не переполняют', () => {
  const html = A.markdown(`${'>'.repeat(20000)} x`);
  assert.strictEqual(html.match(/<blockquote>/g).length, 3);
});

test('findQuote: выделение через два абзаца цитаты находится в тексте панели', () => {
  // Текстовые узлы — то, что лежит между тегами.
  const texts = A.markdown('> первый абзац\n>\n> второй абзац').split(/<[^>]*>/).filter(Boolean);
  assert.deepStrictEqual(A.findQuote(texts, A.quoteText('абзац\n\nвторой')), { from: [0, 7], to: [1, 6] });
});

test('markdown: строка с отступом из кавычек блок кода не закрывает', () => {
  assert.strictEqual(A.markdown('```\n    ```\nвнутри\n```\nтекст'), PRE + '    ```\nвнутри</code></pre><p>текст</p>');
  // Блок внутри списка: закрывающая стоит с тем же отступом, что открывающая.
  assert.strictEqual(A.markdown('      ```\n      x\n      ```\nтекст'), PRE + '      x</code></pre><p>текст</p>');
});

test('markdown: жирный курсив — вложенные теги, а не перекрещенные', () => {
  assert.strictEqual(A.markdown('***важно***'), '<p><strong><em>важно</em></strong></p>');
});

test('markdown: глубина списка — по вложенности, а не по числу пробелов', () => {
  const depths = text => [...A.markdown(text).matchAll(/md-d(\d)/g)].map(m => Number(m[1]));
  assert.deepStrictEqual(depths('9. a\n   - b\n10. c\n    - d'), [0, 1, 0, 1]);
  assert.deepStrictEqual(depths('- a\n  - b\n    - c\n- d'), [0, 1, 2, 0]);
  assert.deepStrictEqual(depths('- a\n  - b\n\nабзац\n\n  - c'), [0, 1, 0]);
  assert.deepStrictEqual(depths('- a\n\n  продолжение\n\n  - b'), [0, 1]);
});

test('markdown: скобки в адресе ссылки', () => {
  assert.strictEqual(
    A.markdown('[вики](http://x/Foo_(bar))'),
    '<p><span class="md-link" data-url="http://x/Foo_(bar)" title="http://x/Foo_(bar)">вики</span></p>',
  );
});

test('markdown: http(s)-ссылки получают data-url, прочие схемы и пути — нет', () => {
  assert.strictEqual(
    A.markdown('[док](https://example.com/p?a=1&b=2)'),
    '<p><span class="md-link" data-url="https://example.com/p?a=1&amp;b=2" title="https://example.com/p?a=1&amp;b=2">док</span></p>',
  );
  assert.strictEqual(
    A.markdown('| [s](https://example.com/x) |'),
    '<p>| <span class="md-link" data-url="https://example.com/x" title="https://example.com/x">s</span> |</p>',
  );
  for (const [label, url] of [
    ['plan', 'docs/plan.md'],
    ['file', 'file:///tmp/a.txt'],
    ['js', 'javascript:alert(1)'],
    ['obs', 'obsidian://open?vault=notes'],
  ]) {
    assert.strictEqual(
      A.markdown(`[${label}](${url})`),
      `<p><span class="md-link" title="${url}">${label}</span></p>`,
      url,
    );
  }
});

test('markdown: голые URL с query, кавычками, пунктуацией и сбалансированными скобками', () => {
  // Query-параметры с &amp; не теряют `;` на конце сущности.
  assert.strictEqual(
    A.markdown('https://example.com/p?a=1&b=2'),
    '<p><span class="md-link" data-url="https://example.com/p?a=1&amp;b=2" title="https://example.com/p?a=1&amp;b=2">https://example.com/p?a=1&amp;b=2</span></p>',
  );
  assert.strictEqual(
    A.markdown('https://example.com/p?a=1&'),
    '<p><span class="md-link" data-url="https://example.com/p?a=1&amp;" title="https://example.com/p?a=1&amp;">https://example.com/p?a=1&amp;</span></p>',
  );
  // Экранированные разделители вокруг адреса не попадают в data-url.
  assert.strictEqual(
    A.markdown('<https://example.com> "https://example.com" \'https://example.com\''),
    '<p>&lt;<span class="md-link" data-url="https://example.com" title="https://example.com">https://example.com</span>&gt;'
    + ' &quot;<span class="md-link" data-url="https://example.com" title="https://example.com">https://example.com</span>&quot;'
    + ' &#39;<span class="md-link" data-url="https://example.com" title="https://example.com">https://example.com</span>&#39;</p>',
  );
  // Хвостовая пунктуация и несбалансированные скобки остаются снаружи, парные — внутри.
  assert.strictEqual(
    A.markdown('(см. https://en.wikipedia.org/wiki/Foo_(bar)).'),
    '<p>(см. <span class="md-link" data-url="https://en.wikipedia.org/wiki/Foo_(bar)" title="https://en.wikipedia.org/wiki/Foo_(bar)">https://en.wikipedia.org/wiki/Foo_(bar)</span>).</p>',
  );
  assert.strictEqual(
    A.markdown('см. https://example.com/a, https://example.com/b; [https://example.com/c] {https://example.com/d}!'),
    '<p>см. <span class="md-link" data-url="https://example.com/a" title="https://example.com/a">https://example.com/a</span>,'
    + ' <span class="md-link" data-url="https://example.com/b" title="https://example.com/b">https://example.com/b</span>;'
    + ' [<span class="md-link" data-url="https://example.com/c" title="https://example.com/c">https://example.com/c</span>]'
    + ' {<span class="md-link" data-url="https://example.com/d" title="https://example.com/d">https://example.com/d</span>}!</p>',
  );
  // Непустой authority обязателен.
  assert.strictEqual(A.markdown('https:// и https:///path'), '<p>https:// и https:///path</p>');
});

test('markdown: URL в коде и внутри markdown-ссылок не заворачиваются повторно, _ и * не дают <em>', () => {
  assert.strictEqual(A.markdown('`https://a.com`'), '<p><code>https://a.com</code></p>');
  assert.strictEqual(A.markdown('```\nhttps://a.com\n```'), PRE + 'https://a.com</code></pre>');
  assert.strictEqual(
    A.markdown('[https://a.com](https://b.com)'),
    '<p><span class="md-link" data-url="https://b.com" title="https://b.com">https://a.com</span></p>',
  );
  assert.strictEqual(
    A.markdown('https://a.com/x_y_z https://a.com/*b*'),
    '<p><span class="md-link" data-url="https://a.com/x_y_z" title="https://a.com/x_y_z">https://a.com/x_y_z</span>'
    + ' <span class="md-link" data-url="https://a.com/*b*" title="https://a.com/*b*">https://a.com/*b*</span></p>',
  );
  assert.strictEqual(A.markdown('foo_https://a.com'), '<p>foo_https://a.com</p>');
});

test('render: ссылки в q.text, o.text и dialog остаются обычным текстом', () => {
  const cHtml = A.render(A.initialState(choicesFrame({
    questions: [{
      n: 1,
      text: 'См. https://example.com и [док](https://example.com/d)',
      options: [{ letter: 'a', text: 'https://example.com/opt [x](https://example.com/y)' }],
    }],
  })), 0);
  assert.ok(!cHtml.includes('md-link') && !cHtml.includes('data-url'), cHtml);
  const dHtml = A.render(A.initialState(dialogFrame({
    dialog: {
      question: 'Открыть https://example.com?',
      options: [{ n: 1, text: '[да](https://example.com/yes)' }],
    },
  })), 0);
  assert.ok(!dHtml.includes('md-link') && !dHtml.includes('data-url'), dHtml);
});

test('markdown: блок с малым отступом строка с четырьмя пробелами не закрывает', () => {
  assert.strictEqual(A.markdown('  ```\n    ```\nx\n  ```\nтекст'), PRE + '    ```\nx</code></pre><p>текст</p>');
});

test('markdown: кавычка внутри кода из двух кавычек', () => {
  assert.strictEqual(A.markdown('см. `` a`b `` тут'), '<p>см. <code>a`b</code> тут</p>');
});

test('Ctrl+=, Ctrl+- и Ctrl+0 меняют размер, остальное — не их', () => {
  const zoom = (code, mods = {}) => require('../frontend-src/picker-answers.js').zoomOfEvent({ code, ctrlKey: true, ...mods });
  assert.deepStrictEqual([zoom('Equal'), zoom('Equal', { shiftKey: true }), zoom('Minus'), zoom('Digit0')], [1, 1, -1, 0]);
  // AltGr — это Ctrl+Alt, без Ctrl это ответ, а Ctrl+Shift+0 свободен для действий.
  assert.deepStrictEqual([zoom('Equal', { altKey: true }), zoom('Minus', { ctrlKey: false }), zoom('Digit0', { shiftKey: true }), zoom('KeyK')],
    [null, null, null, null]);
});

// ── Комментарии к выделенному ───────────────────────────────────────────────

const PA = require('../frontend-src/picker-answers.js');
const keysOf = require('./keys-of');
const NOTED = {
  kind: 'choices', id: 's1', version: 'v1', waiting: [], notesOk: true, message: 'text',
  questions: [{ n: 1, text: 'q', options: [{ letter: 'a', text: 'x' }] }],
};
const NOTES = [
  { quote: 'one\r\ntwo', comment: 'no\u0007pe\nsecond\tline', at: 0 },
  { quote: 'three', comment: 'yes', at: 0 },
];

test('notes: «выделенное - комментарий», пустая строка между, управляющие вычищены', () => {
  assert.strictEqual(PA.notesText(NOTES), 'one\ntwo - nope\nsecond\tline\n\nthree - yes');
});

test('одни комментарии без вариантов уходят с пустыми picks', () => {
  const out = PA.onKey(PA.initialState(NOTED), 'Enter', NOTES.slice(1));
  assert.deepStrictEqual(out.send, { id: 's1', version: 'v1', picks: [], notes: 'three - yes' });
  assert.deepStrictEqual(PA.onClick(PA.initialState(NOTED), { send: true }, NOTES.slice(1)).send, out.send);
});

// Сообщение с `!` в начале Claude Code переводит в bash-режим, с `/` —
// выполняет командой; менеджер такие notes без вариантов отвергает 400.
// Кавычки вокруг цитаты — обычный текст (проба на nb 10.12).
test('цитата с ! или / в начале уходит в кавычках, прочие — как были', () => {
  const cmd = [
    { quote: '  !ls -la', comment: 'это что', at: 0 },
    { quote: '/help', comment: 'и это', at: 0 },
    { quote: 'a/b !c', comment: 'ok', at: 0 },
  ];
  assert.strictEqual(PA.notesText(cmd), '"!ls -la" - это что\n\n"/help" - и это\n\na/b !c - ok');
  const out = PA.onKey(PA.initialState(NOTED), 'Enter', cmd.slice(1, 2));
  assert.deepStrictEqual(out.send, { id: 's1', version: 'v1', picks: [], notes: '"/help" - и это' });
});

test('без комментариев поля notes в отправке нет, без всего — отправки нет', () => {
  const picked = PA.onKey(PA.initialState(NOTED), 'a').state;
  assert.ok(!('notes' in PA.onKey(picked, 'Enter').send));
  const empty = PA.onKey(PA.initialState(NOTED), 'Enter');
  assert.strictEqual(empty.send, undefined);
  assert.strictEqual(empty.state.hint, 'choose an answer');
});

test('слишком длинные комментарии не шлются, человеку сказано', () => {
  const long = [{ quote: 'q', comment: 'x'.repeat(PA.NOTES_LIMIT), at: 0 }];
  const out = PA.onKey(PA.initialState(NOTED), 'Enter', long);
  assert.strictEqual(out.send, undefined);
  assert.match(out.state.hint, /too long \(8004 of 8000\)/);
});

test('менеджеру без notesOk комментарии не шлются: он напечатал бы ответ без них', () => {
  const old = { ...NOTED, notesOk: undefined };
  const picked = PA.onKey(PA.initialState(old), 'a').state;
  const out = PA.onKey(picked, 'Enter', NOTES);
  assert.strictEqual(out.send, undefined);
  assert.strictEqual(out.state.hint, 'update windows11-manager');
  assert.deepStrictEqual([old, NOTED, { kind: 'dialog' }, { kind: 'none' }].map(PA.annotateRefusal),
    ['update windows11-manager', '', null, null]);
});

test('цитата и комментарий в списке экранированы', () => {
  const evil = [{ quote: '<script>alert(1)</script>', comment: '<img src=x onerror=alert(1)>', at: 0 }];
  const html = PA.render(PA.initialState(NOTED), 0, { notes: evil, noteKey: '<b>' });
  assert.ok(!/<script|<img|<b>/.test(html), html);
  assert.ok(html.includes('&lt;script&gt;') && html.includes('&lt;img'));
});

test('список и счётчик есть только у вопросов, подсказка клавиши — только с notesOk', () => {
  const html = PA.render(PA.initialState(NOTED), 0, { notes: NOTES, noteKey: 'Alt+Q' });
  assert.ok(html.includes('data-note="1"') && html.includes('+ 2 comments') && html.includes('Alt+Q'));
  // Список — под текстом хода.
  assert.ok(html.indexOf('ans-anns') > html.indexOf('ans-msg'));
  assert.ok(!PA.render(PA.initialState({ ...NOTED, notesOk: false }), 0, { noteKey: 'Alt+Q' }).includes('Alt+Q'));
  assert.ok(!PA.render(PA.initialState({ kind: 'dialog', dialog: {} }), 0, { notes: NOTES }).includes('ans-anns'));
});

test('цитата: маркер списка клеится к своей строке', () => {
  assert.strictEqual(PA.quoteText('\n•\nfirst\n2.\nsecond\n'), '• first\n2. second');
  assert.strictEqual(PA.quoteText('  \n '), '');
});

test('findQuote: через границы узлов и мимо переносов, из одинаковых — ближайшее', () => {
  assert.deepStrictEqual(PA.findQuote(['ab cd', 'ef'], 'cd\nef', 0), { from: [0, 3], to: [1, 2] });
  const texts = ['yes no', 'yes'];
  assert.deepStrictEqual(PA.findQuote(texts, 'yes', 0), { from: [0, 0], to: [0, 3] });
  assert.deepStrictEqual(PA.findQuote(texts, 'yes', 5), { from: [1, 0], to: [1, 3] });
  assert.strictEqual(PA.findQuote(texts, 'maybe', 0), null);
  assert.strictEqual(PA.findQuote(texts, ' ', 0), null);
});

test('выделение вне комментируемого текста не цитата, даже если слова там есть', () => {
  const texts = ['demo cache', ' the cache'];
  // Выделено не здесь (шапка панели): ни один узел не задет.
  assert.strictEqual(PA.quoteStart(texts, [null, null], 'cache'), null);
  // Задето начало узла, а цитата длиннее — часть выделения снаружи.
  assert.strictEqual(PA.quoteStart(texts, [[0, 4], null], 'header demo'), null);
  // Второе вхождение: перед ним восемь непробельных знаков первого узла и три второго.
  assert.strictEqual(PA.quoteStart(texts, [null, [5, 10]], 'cache'), 12);
  assert.strictEqual(PA.quoteStart(texts, [[5, 10], [0, 4]], 'cache\nthe'), 4);
});

test('причины отправки от менеджера переведены', () => {
  // Дословно из session-answers.js менеджера: расхождение в букве оставило бы
  // человеку русский текст.
  for (const reason of [
    'Enter нажат, а поле ввода не опустело: посмотрите на окно сессии',
    'ответ в поле ввода, Enter не нажат',
    'ответ в поле ввода, Enter мог не дойти',
    'неясно, отправлено ли: посмотрите на поле ввода',
    'неясно, выбран ли пункт: посмотрите на окно сессии',
    'в поле ввода не тот текст',
    'на экране не тот диалог',
    'в окне другая сессия',
    'WezTerm не запустился, ничего не отправлено',
  ]) assert.doesNotMatch(PA.reasonText(reason), /[а-яё]/i, reason);
});

// Повтор вопросов под длинным текстом хода: `.ans-again`.
const AGAIN_RE = /<div class="ans-again">([\s\S]*)<\/div>$/;
const againOf = html => (html.match(AGAIN_RE) || [])[1];

test('render choices с message: один .ans-again последним, после текста и комментариев, с теми же вопросами и Send', () => {
  const st = A.onKey(A.initialState(choicesFrame({ message: 'Длинный текст' })), 'b').state;
  const html = A.render({ ...st, hint: 'подсказка' }, 0, { notes: [{ quote: 'q', comment: 'c', at: 0 }] });
  assert.strictEqual(html.split('class="ans-again"').length - 1, 1);
  assert.ok(html.indexOf('ans-again') > html.indexOf('ans-msg'));
  assert.ok(html.indexOf('ans-again') > html.indexOf('ans-anns'));
  const again = againOf(html);
  assert.ok(again, 'повтор стоит последним узлом');
  assert.ok(again.includes('data-q="1"') && again.includes('data-letter="b"'));
  assert.ok(again.includes('class="ans-line"') && again.includes('ans-send'));
  assert.ok(!again.includes('ans-keys'), 'строки клавиш в повторе нет');
  // Выбранный вариант отмечен в обеих копиях.
  assert.strictEqual(html.split('ans-opt picked').length - 1, 2);
});

test('render dialog с message: в .ans-again пункты с data-option', () => {
  const html = A.render(A.initialState(dialogFrame({ message: 'Текст' })), 0);
  assert.ok(againOf(html).includes('data-option="2"'));
});

test('render: без message, с пустым, в review и none повтора нет', () => {
  for (const message of [undefined, '', '  \n']) {
    assert.ok(!A.render(A.initialState(choicesFrame({ message })), 0).includes('ans-again'), String(message));
  }
  assert.ok(!A.render(A.initialState({ kind: 'review', id: 's1', version: 'r', text: 'x', message: 'x', waiting: [] }), 0).includes('ans-again'));
  assert.ok(!A.render(A.initialState({ kind: 'none', reason: 'x', waiting: [], message: 'x' }), 0).includes('ans-again'));
});

test('render askLast (телефон): копия вопросов одна, под текстом и комментариями', () => {
  const notes = [{ quote: 'q', comment: 'c', at: 0 }];
  for (const frame of [choicesFrame({ message: 'Длинный текст' }), dialogFrame({ message: 'Текст' })]) {
    const html = A.render({ ...A.initialState(frame), hint: 'подсказка' }, 0, { notes, askLast: true });
    assert.ok(!html.includes('ans-again'));
    // `ans-qtext`, а не `ans-q`: с той же приставки начинается цитата комментария.
    const count = h => h.split('class="ans-qtext"').length - 1;
    assert.strictEqual(count(html) * 2, count(A.render(A.initialState(frame), 0, { notes })));
    const bottom = html.indexOf('<div class="ans-bottom">');
    assert.ok(html.indexOf('ans-head') < html.indexOf('ans-msg') && html.indexOf('ans-msg') < bottom, 'шапка, текст, вопросы');
    // Комментарии диалога ждут кадра с ответом и тут не показаны.
    if (frame.kind === 'choices') assert.ok(html.indexOf('ans-anns') < bottom && html.indexOf('ans-anns') > 0);
    assert.ok(html.indexOf('class="ans-qtext"') > bottom);
  }
  // Без текста вопросы всё равно в нижнем блоке; без вопросов блока нет.
  assert.ok(A.render(A.initialState(choicesFrame()), 0, { askLast: true }).includes('ans-bottom'));
  const review = { kind: 'review', id: 's1', version: 'r', text: 'x', waiting: [] };
  assert.strictEqual(A.render(A.initialState(review), 0, { askLast: true }), A.render(A.initialState(review), 0));
});

// Путь в тексте хода: `pathOf` получает неэкранированный текст и решает, путь ли это.
const pathOf = raw => (/^(~|docs)\/[^*]+$/.test(raw) ? `x:\\${raw.replace(/^~\//, '')}` : null);
const pathLink = (p, label) => `<span class="md-link" data-path="${p}" title="${p}">${label}</span>`;

test('путь в коде, голый и целью ссылки', () => {
  const md = s => A.markdown(s, pathOf);
  assert.strictEqual(md('см. `~/a.md`'), `<p>см. ${pathLink('x:\\a.md', '<code>~/a.md</code>')}</p>`);
  assert.strictEqual(md('[план](docs/a.md)'), `<p>${pathLink('x:\\docs/a.md', 'план')}</p>`);
  assert.strictEqual(md('(~/a_b_c.png).'), `<p>(${pathLink('x:\\a_b_c.png', '~/a_b_c.png')}).</p>`);
  assert.strictEqual(md('«~/a.png»'), `<p>«${pathLink('x:\\a.png', '~/a.png')}»</p>`);
  assert.strictEqual(md('"~/a.png"'), `<p>&quot;${pathLink('x:\\a.png', '~/a.png')}&quot;</p>`);
  assert.strictEqual(md('**~/a.png**'), `<p><strong>${pathLink('x:\\a.png', '~/a.png')}</strong></p>`);
  assert.strictEqual(md('_см. ~/a.png_'), `<p><em>см. ${pathLink('x:\\a.png', '~/a.png')}</em></p>`);
  assert.strictEqual(md('~/x/__init__'), `<p>${pathLink('x:\\x/__init__', '~/x/__init__')}</p>`);
  assert.strictEqual(md('`~/a&b.md`'), `<p>${pathLink('x:\\a&amp;b.md', '<code>~/a&amp;b.md</code>')}</p>`);
});

test('что путём не становится', () => {
  const md = s => A.markdown(s, pathOf);
  for (const text of ['~/x/*.png', '~/x/*', '~/tmp/shot_*', 'docs/a.md без кавычек', '```\n~/a.md\n```', 'a~/a.md', 'file:~/a.md']) {
    assert.ok(!md(text).includes('data-path'), text);
  }
  assert.ok(!A.markdown('`~/a.md` и ~/b.md и [c](~/c.md)').includes('data-path'));
  const web = md('[`docs/a.md`](https://example.com)');
  assert.ok(web.includes('data-url="https://example.com"') && !web.includes('data-path'), web);
});

test('путь в таблице кликается', () => {
  assert.ok(A.markdown('| a |\n|---|\n| `~/a.md` |', pathOf).includes('data-path'));
});

test('render: путь кликается в тексте хода, в тексте вопроса и варианта — нет', () => {
  const choices = {
    kind: 'choices', id: 's1', version: 'v', waiting: [], message: 'см. `~/a.md`',
    questions: [{ n: 1, text: '`~/a.md`', options: [{ letter: 'a', text: '~/a.md' }] }],
  };
  const review = { kind: 'review', id: 's1', version: 'v', waiting: [], text: 'см. ~/a.md' };
  for (const frame of [choices, review]) {
    const html = A.render(A.initialState(frame), 0, { pathOf });
    assert.strictEqual(html.split('data-path=').length, 2, html);
  }
});

test('пунктуация перед закрывающим выделением в путь не входит', () => {
  const md = s => A.markdown(s, raw => (raw.startsWith('~/') ? raw : null));
  for (const [text, path] of [['**~/tmp/a.png:**', '~/tmp/a.png'], ['**(~/tmp/a.png)**', '~/tmp/a.png'],
    ['**~/a.md:12.**', '~/a.md:12'], ['**Отчёт: ~/tmp/a.png.**', '~/tmp/a.png']]) {
    assert.ok(md(text).includes(`data-path="${path}"`), `${text} → ${md(text)}`);
  }
});

test('интеграция с PathMap: ../, explicit и file:///', () => {
  const { mapTextPath } = require('../frontend-src/path-map');
  const fs = require('fs');
  const path = require('path');
  const row = { cwd: '/home/user/projects/x', source: 'host' };
  const disk = { remote: '/home/user', local: 'x:' };
  const mapOf = (raw, explicit) => mapTextPath(raw, row, disk, { explicit });
  const md = s => A.markdown(s, mapOf);

  // Относительные пути с ../ в ссылке и инлайн-коде (в т.ч. без расширения)
  assert.ok(md('[текст](../../path)').includes('data-path="x:\\path"'));
  assert.ok(md('`../../path`').includes('data-path="x:\\path"'));
  assert.ok(md('[docs](docs/rules)').includes('data-path="x:\\projects\\x\\docs\\rules"'));

  // Голый ../../path и шум в коде — не ссылки (решение 1b и 2a)
  for (const plain of ['../../path', '`..`', '`../`', '`../..`', '`docs/rules`', '`origin/master`', 'file:~/a.md']) {
    assert.ok(!md(plain).includes('data-path'), plain);
  }

  // file:/// и file://localhost/ — в ссылке, коде и голым текстом, только data-path (без data-url)
  for (const input of [
    '[tasks.md](file:///home/user/tasks.md#L274-L277)',
    '`file:///home/user/tasks.md`',
    'file:///home/user/tasks.md#L10',
    'FILE://localhost/home/user/tasks.md',
  ]) {
    const html = md(input);
    assert.ok(html.includes('data-path="x:\\tasks.md"'), `${input} → ${html}`);
    assert.ok(!html.includes('data-url'), `${input} → ${html}`);
  }
  for (const input of ['(file:///home/user/a.md).', '**file:///home/user/a.md**']) {
    const html = md(input);
    assert.ok(html.includes('data-path="x:\\a.md"'), `${input} → ${html}`);
    assert.ok(!html.includes('data-url'), `${input} → ${html}`);
  }
  const encoded = md('[Отчёт](file:///home/user/Notes/%D0%9E%D1%82%D1%87%D1%91%D1%82%201.md#L274-L277)');
  assert.ok(encoded.includes('data-path="x:\\Notes\\Отчёт 1.md"'), encoded);

  // Недопустимые file:// остаются некликабельными
  for (const bad of ['file://evil/share/a.md', 'file:///etc/passwd', '[x](file://evil/share/a.md)', '[x](file:///%2Fevil/share/a.md)']) {
    const html = md(bad);
    assert.ok(!html.includes('data-path') && !html.includes('data-url'), `${bad} → ${html}`);
  }

  // Проверка прокидывания explicit в sessions.html
  const sessions = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  assert.ok(
    sessions.includes('pathOf: (raw, explicit) => window.PathMap.mapTextPath(raw, row, CONFIG.pathMap, { explicit })'),
    'sessions.html обязан передавать explicit в mapTextPath',
  );
});

// Имя открытой сессии в тексте хода: `sessionOf` получает неэкранированное имя без `@`.
const sessionOf = name => (name === 'co-x' || name === '.kid' ? `id-${name}` : null);
const sessionLink = (name, label) => `<span class="md-link" data-session="id-${name}" title="focus ${name}">${label}</span>`;
const coX = label => sessionLink('co-x', label);

test('имя сессии: с @ где угодно и целиком в коде', () => {
  const md = s => A.markdown(s, pathOf, sessionOf);
  for (const [text, html] of [
    ['@co-x', `<p>${coX('@co-x')}</p>`],
    ['`co-x`', `<p>${coX('<code>co-x</code>')}</p>`],
    ['`@co-x`', `<p>${coX('<code>@co-x</code>')}</p>`],
    ['@.kid', `<p>${sessionLink('.kid', '@.kid')}</p>`],
    ['спроси @co-x.', `<p>спроси ${coX('@co-x')}.</p>`],
    ['**@co-x**', `<p><strong>${coX('@co-x')}</strong></p>`],
    ['**ждём @co-x:**', `<p><strong>ждём ${coX('@co-x')}:</strong></p>`],
    ['(@co-x).', `<p>(${coX('@co-x')}).</p>`],
    ['"@co-x"', `<p>&quot;${coX('@co-x')}&quot;</p>`],
    ['@co-x [bbaa91]', `<p>${coX('@co-x')} [bbaa91]</p>`],
  ]) assert.strictEqual(md(text), html, text);
  assert.ok(md('| a |\n|---|\n| @co-x |').includes(`<td>${coX('@co-x')}</td>`));
});

test('что ссылкой на сессию не становится', () => {
  const md = s => A.markdown(s, pathOf, sessionOf);
  for (const text of ['co-x', 'a@co-x', 'из a.@co-x', '@co-x/y', '@co-x-2', '`co-x --flag`', '```\n@co-x\n```', '@other', '~/y/@co-x']) {
    assert.ok(!md(text).includes('data-session'), `${text} → ${md(text)}`);
  }
  const web = md('[`co-x`](https://example.com)');
  assert.ok(web.includes('data-url="https://example.com"') && !web.includes('data-session'), web);
  assert.ok(!A.markdown('@co-x и `co-x`', pathOf).includes('data-session'));
});

test('id сессии в разметке экранирован', () => {
  assert.ok(A.markdown('@co-x', undefined, () => 'a"b').includes('data-session="a&quot;b"'));
});

test('render: сессия кликается в тексте хода, вопроса, варианта и пункта диалога', () => {
  const option = '<b> `co-x` и @co-x ~/a.md https://example.com';
  const choices = {
    kind: 'choices', id: 's1', version: 'v', waiting: [], message: 'см. @co-x',
    questions: [{ n: 1, text: '@co-x', recommended: 'a', options: [{ letter: 'a', text: option }] }],
  };
  const dialog = { kind: 'dialog', id: 's1', version: 'v', waiting: [], message: 'x',
    dialog: { question: 'ждать @co-x?', options: [{ n: 1, text: option }] } };
  const review = { kind: 'review', id: 's1', version: 'v', waiting: [], text: 'см. @co-x' };
  const shown = `&lt;b&gt; ${coX('`co-x`')} и ${coX('@co-x')} ~/a.md https://example.com`;
  // Вопрос с вариантами рисуется дважды (верхний и `.ans-again`), плюс текст хода.
  for (const [frame, links] of [[choices, 7], [dialog, 6], [review, 1]]) {
    const html = A.render(A.initialState(frame), 0, { sessionOf, pathOf });
    assert.strictEqual(html.split('data-session=').length - 1, links, html);
    assert.ok(!html.includes('data-path') && !html.includes('data-url'), html);
  }
  const opts = frame => A.render(A.initialState(frame), 0, { sessionOf }).split(`${shown}`).length - 1;
  assert.deepStrictEqual([opts(choices), opts(dialog)], [2, 2]);
  assert.ok(A.render(A.initialState(choices), 0, { sessionOf }).includes(`a) ${shown} <span class="ans-rec">(recommended)</span></div>`));
  assert.ok(A.render(A.initialState(dialog), 0, { sessionOf }).includes(`ждать ${coX('@co-x')}?</div>`));
  // ✎ своего ответа стоит в той же строке вопроса, после ссылки.
  assert.ok(A.render(A.initialState({ ...choices, notesOk: true }), 0, { sessionOf }).includes(`1. ${coX('@co-x')}<span class="ans-acts"><button type="button" class="ans-own"`));
});

test('render: в тексте вопроса только имена сессий — без markdown, ссылок на пути и веб', () => {
  const text = '<b> `co-x`, `@co-x` и (@co-x). ~/a.md https://example.com/?u=@co-x `npm i @co-x` **x** a@co-x';
  const frame = { kind: 'choices', id: 's1', version: 'v', waiting: [], questions: [{ n: 1, text, options: [] }] };
  const qtext = html => html.match(/<div class="ans-qtext">1\. (.*?)<\/div>/)[1];
  assert.strictEqual(qtext(A.render(A.initialState(frame), 0, { sessionOf, pathOf })),
    `&lt;b&gt; ${coX('`co-x`')}, ${coX('`@co-x`')} и (${coX('@co-x')}). ~/a.md https://example.com/?u=@co-x \`npm i @co-x\` **x** a@co-x`);
  assert.strictEqual(qtext(A.render(A.initialState(frame), 0, { pathOf })),
    '&lt;b&gt; `co-x`, `@co-x` и (@co-x). ~/a.md https://example.com/?u=@co-x `npm i @co-x` **x** a@co-x');
});

test('одинокий `@` не ссылка на безымянную сессию', () => {
  const md = s => A.markdown(s, pathOf, () => 'untitled');
  for (const text of ['жми `@` в поле', 'a @. b', '@: x']) assert.ok(!md(text).includes('data-session'), `${text} → ${md(text)}`);
});

test('имена через запятую и тире без пробела — ссылки', () => {
  const md = s => A.markdown(s, pathOf, sessionOf);
  assert.strictEqual(md('@co-x,@.kid'), `<p>${coX('@co-x')},${sessionLink('.kid', '@.kid')}</p>`);
  assert.strictEqual(md('@co-x—да'), `<p>${coX('@co-x')}—да</p>`);
});

// ── Свой ответ на вопрос ────────────────────────────────────────────────────
// Комментарий без цитаты с номером вопроса: `{ quote: '', comment, at: 0, q }`.

const own = (q, comment) => ({ quote: '', comment, at: 0, q });
const OWN_FRAME = over => choicesFrame({ notesOk: true, ...over });
const ownState = over => A.initialState(OWN_FRAME(over));
const ownRender = (notes, st = ownState(), noteKey = 'Alt+Q') => A.render(st, 0, { notes, noteKey });
const askOf = html => html.slice(0, html.indexOf('class="ans-keys"'));

test('notes: свои ответы по номеру вопроса, потом общий ответ, потом цитаты', () => {
  const notes = [{ quote: 'x', comment: 'c' }, { quote: '', comment: 'r' }, own(123, 'два'), own(122, 'один')];
  assert.strictEqual(A.notesText(notes), '122 - один\n\n123 - два\n\nr\n\nx - c');
});

test('свой ответ на все вопросы без вариантов: Enter шлёт пустые picks и notes', () => {
  const out = A.onKey(ownState(), 'Enter', [own(1, 't')]);
  assert.deepStrictEqual(out.send, { id: 's1', version: 'v1', picks: [], notes: '1 - t' });
});

test('отвеченный своим текстом вопрос пропускается, повтор последнего варианта отправляет', () => {
  const notes = [own(2, 't')];
  const picked = A.onKey(ownState(), 'a', notes).state;
  assert.strictEqual(picked.current, 1, 'неотвеченных не осталось');
  assert.deepStrictEqual(A.onKey(picked, 'a', notes).send.picks, [{ n: 1, letter: 'a' }]);
  // Без своего ответа у второго вопроса повтор — не отправка.
  const bare = A.onKey(A.onKey(ownState(), 'a').state, 'ArrowUp').state;
  assert.strictEqual(A.onKey(bare, 'a').send, undefined);
});

test('ownAnswered переводит к следующему неотвеченному, отвечены все — остаётся', () => {
  const qs = [1, 2, 3].map(n => ({ n, text: 'q', options: [{ letter: 'a', text: 'x' }] }));
  const st = { ...ownState({ questions: qs }), current: 2, hint: 'подсказка' };
  const next = A.ownAnswered(st, 2, [own(2, 't')]);
  assert.strictEqual(next.handled, true);
  assert.deepStrictEqual([next.state.current, next.state.hint], [3, '']);
  assert.strictEqual(A.ownAnswered({ ...st, picks: [{ n: 3, letter: 'a' }] }, 2, [own(2, 't')]).state.current, 1);
  assert.strictEqual(A.ownAnswered(st, 2, [own(1, 'a'), own(2, 'b'), own(3, 'c')]).state.current, 2);
});

test('строка answer: свой ответ «+», вместе с вариантом «b+», счётчик его не считает', () => {
  const qs = [121, 122, 123, 124].map(n => ({ n, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }));
  const st = { ...ownState({ questions: qs }), picks: [{ n: 121, letter: 'a' }, { n: 123, letter: 'b' }] };
  const notes = [own(122, 't'), own(123, 'u'), { quote: 'q', comment: 'c', at: 0 }];
  const html = ownRender(notes, st);
  assert.ok(html.includes('answer: 121a 122+ 123b+ 124_ + 1 comment <button'), html);
  assert.ok(ownRender([own(122, 't')], st).includes('answer: 121a 122+ 123b 124_ <button'));
});

test('у вопроса без своего ответа в конце текста — кнопка ✎ без текстового узла', () => {
  const html = ownRender([]);
  const button = /<span class="ans-acts"><button type="button" class="ans-own" data-q="1" title="Own answer \(Alt\+Q\)" aria-label="Own answer"><svg[^>]*>(<path[^>]*\/>)+<\/svg><\/button><\/span><\/div>/;
  assert.match(html, new RegExp(`Поставить обход\\?${button.source}`));
  assert.ok(keysOf(html).includes(' · r reply · Alt+Q own answer'), html);
  // Без клавиши кнопка остаётся: это путь мышью.
  const bare = ownRender([], ownState(), '');
  assert.ok(bare.includes('title="Own answer" aria-label="Own answer"><svg') && !keysOf(bare).includes('own answer'), bare);
  for (const st of [A.initialState(choicesFrame()), ownState({ readOnly: true })]) {
    assert.ok(!ownRender([], st).includes('ans-own'), 'без notesOk и в «только чтение» кнопки нет');
  }
});

test('свой ответ — строка после вариантов своего вопроса, не в списке внизу', () => {
  const notes = [{ quote: 'q', comment: 'c', at: 0 }, own(1, 'мой <script>x</script>')];
  const html = ownRender(notes);
  const row = '<div class="ans-ownrow"><span class="ans-own" data-q="1">мой &lt;script&gt;x&lt;/script&gt;</span>'
    + '<button type="button" class="ans-edit" data-note="1" title="Edit comment" aria-label="Edit comment">✎</button>'
    + '<button type="button" class="ans-del" data-note="1" title="Delete comment" aria-label="Delete comment">×</button></div></div>';
  assert.ok(askOf(html).includes(`Нет</div>${row}<div class="ans-q" data-q="2">`), html);
  assert.ok(!html.includes('<script>'), html);
  // Кнопки ✎ у этого вопроса больше нет, у второго есть.
  assert.ok(!html.includes('<button type="button" class="ans-own" data-q="1"'));
  assert.ok(html.includes('<button type="button" class="ans-own" data-q="2"'));
  // В списке — только цитата, с исходным индексом.
  const list = html.slice(html.indexOf('class="ans-anns"'), html.indexOf('class="ans-again"') >>> 0);
  assert.ok(list.includes('data-note="0"') && !list.includes('data-note="1"'), list);
  assert.ok(!ownRender([own(1, 't')]).includes('ans-anns'), 'пустого списка нет');
});

test('свой ответ на вопрос, которого в кадре нет, виден в списке и уходит', () => {
  const notes = [own(123, 'потерянный')];
  assert.ok(ownRender(notes).includes('<div class="ans-anntext">123 - потерянный</div>'));
  assert.strictEqual(A.onKey(ownState(), 'Enter', notes).send.notes, '123 - потерянный');
});

test('пустые строки внутри своего ответа уходят одной: следующий `N - ` не теряется', () => {
  assert.strictEqual(A.notesText([own(1, 'абзац\n \n\nвторой'), own(2, 'два')]), '1 - абзац\nвторой\n\n2 - два');
});

test('правка ответа на вопрос не из кадра текущий не уводит', () => {
  const st = { ...ownState(), current: 2 };
  assert.strictEqual(A.ownAnswered(st, 77, [own(77, 't'), own(1, 'a'), own(2, 'b')]).state.current, 2);
});

// Номера у Codex/agy (и у live-кадра без истории) начинаются заново, а ключ
// черновика — id сессии: запись хранит сам вопрос (`qt`, `qk`).
const written = (frame, n, comment) => ({ ...A.ownDraft(frame, n), comment });
const redrawn = text => choicesFrame({
  notesOk: true, version: 'v2',
  questions: [{ ...choicesFrame().questions[0], text }, choicesFrame().questions[1]],
});

test('тот же вопрос после перерисовки — свой ответ на месте', () => {
  const note = written(OWN_FRAME(), 1, 't');
  assert.strictEqual(note.qt, 'Поставить обход?');
  for (const frame of [redrawn('Поставить\nобход? '), { ...OWN_FRAME({ version: 'v9' }), history: { id: 'h1' } }]) {
    const html = ownRender([note], A.initialState(frame));
    assert.ok(html.includes('<span class="ans-own" data-q="1">t</span>') && !html.includes('ans-anns'), html);
    assert.ok(html.includes('answer: 1+ 2_ <button'), html);
    assert.strictEqual(A.onKey(A.initialState(frame), 'Enter', [note]).send.notes, '1 - t');
  }
});

test('под тем же номером другой вопрос — ответ в списке с цитатой прежнего, новый не отвечен', () => {
  const note = written(OWN_FRAME(), 1, 't');
  const otherOptions = OWN_FRAME({ questions: [{ ...choicesFrame().questions[0], options: [{ letter: 'a', text: 'иное' }] }] });
  for (const frame of [redrawn('Мержить?'), otherOptions]) {
    const st = A.initialState(frame);
    const html = ownRender([note], st);
    assert.ok(!html.includes('ans-ownrow') && html.includes('<button type="button" class="ans-own" data-q="1"'), html);
    assert.ok(html.includes('<span class="ans-quote">Поставить обход?</span> - t</div>'), html);
    assert.ok(/answer: 1_[^<]* \+ 1 comment </.test(html), html);
    assert.strictEqual(A.onKey(st, 'Enter', [note]).send.notes, 'Поставить обход? - t');
    // Отвеченным он не считается: буква на последнем вопросе к нему возвращает.
    if (frame.questions.length > 1) assert.strictEqual(A.onKey({ ...st, current: 2 }, 'a', [note]).state.current, 1);
  }
});

test('номера в кадре нет — `N - текст`, даже если вопрос записи сохранён', () => {
  const note = written(OWN_FRAME(), 2, 't');
  const one = OWN_FRAME({ questions: [choicesFrame().questions[0]] });
  assert.ok(ownRender([note], A.initialState(one)).includes('<div class="ans-anntext">2 - t</div>'));
  assert.strictEqual(A.onKey(A.initialState(one), 'Enter', [note]).send.notes, '2 - t');
});

test('у вопроса без текста свой ответ держится только при той же version, иначе — общий ответ', () => {
  const bare = version => OWN_FRAME({ version, textMissing: true, questions: choicesFrame().questions.map(q => ({ ...q, text: null })) });
  const note = written(bare('v1'), 1, 't');
  assert.ok(!('qt' in note));
  assert.ok(ownRender([note], A.initialState(bare('v1'))).includes('<span class="ans-own" data-q="1">t</span>'));
  // Текст разобрали позже, кадр тот же — ответ на месте.
  assert.ok(ownRender([note], ownState()).includes('<span class="ans-own" data-q="1">t</span>'));
  const st = A.initialState(bare('v2'));
  const html = ownRender([note], st);
  assert.ok(html.includes('<div class="ans-anntext">t</div>') && html.includes('answer: 1_ 2_ + 1 comment <'), html);
  assert.strictEqual(A.onKey(st, 'Enter', [note]).send.notes, 't');
});

test('пустые строки схлопываются только при отправке, запись остаётся как набрана', () => {
  const notes = [own(1, 'абзац\n\nвторой')];
  assert.strictEqual(A.onKey(ownState(), 'Enter', notes).send.notes, '1 - абзац\nвторой');
  assert.ok(ownRender(notes).includes('абзац\n\nвторой'));
  assert.strictEqual(notes[0].comment, 'абзац\n\nвторой');
});

// ── фокус на Send (Стас 25.12) ──────────────────────────────────────────────

const threeQs = [1, 2, 3].map(n => ({ n, text: 'q', options: [{ letter: 'a', text: 'x' }, { letter: 'b', text: 'y' }] }));
const three = () => A.initialState(choicesFrame({ notesOk: true, questions: threeQs }));
const where = st => [st.current, st.onSend];

test('последний ответ уводит фокус на Send, current остаётся отвеченным', () => {
  assert.strictEqual(three().onSend, false);
  const two = press(three(), 'a', 'a').state;
  assert.deepStrictEqual(where(two), [3, false]);
  assert.deepStrictEqual(where(press(two, 'a').state), [3, true]);
  // Пропущен один — не на Send; он же, отвеченный последним, — на Send.
  const skipped = press(three(), 'a', 'ArrowDown', 'a').state;
  assert.deepStrictEqual(where(skipped), [2, false]);
  assert.deepStrictEqual(where(press(skipped, 'a').state), [2, true]);
  const one = A.initialState(choicesFrame({ questions: [threeQs[0]] }));
  assert.deepStrictEqual(where(press(one, 'a').state), [1, true]);
});

test('свой ответ на последний вопрос — фокус на Send, ответ мимо кадра его не меняет', () => {
  const notes = [own(3, 't')];
  const st = press(three(), 'a', 'a').state;
  const done = A.ownAnswered(st, 3, notes).state;
  assert.deepStrictEqual(where(done), [3, true]);
  assert.strictEqual(A.sendFocused(done, notes), true);
  assert.strictEqual(A.ownAnswered(three(), 1, [own(1, 't')]).state.onSend, false);
  assert.strictEqual(A.ownAnswered(done, 77, notes).state.onSend, true);
});

test('на Send: Enter и та же буква отправляют, другая меняет ответ и фокус остаётся', () => {
  const st = press(three(), 'a', 'a', 'a').state;
  for (const k of ['Enter', 'a']) assert.ok(press(st, k).send, k);
  const other = press(st, 'b').state;
  assert.deepStrictEqual(where(other), [3, true]);
  assert.deepStrictEqual(other.picks.at(-1), { n: 3, letter: 'b' });
});

test('↑↓: когда отвечены все, Send — остановка круга после последнего вопроса', () => {
  const st = press(three(), 'a', 'a', 'a').state;
  const up = press(st, 'ArrowUp').state;
  assert.deepStrictEqual(where(up), [3, false]);
  assert.deepStrictEqual(where(press(st, 'ArrowDown').state), [1, false]);
  assert.deepStrictEqual(where(press(up, 'ArrowDown').state), [3, true]);
  assert.deepStrictEqual(where(press(st, 'ArrowDown', 'ArrowUp').state), [1, true]);
  // Отвечены не все — круг прежний.
  assert.deepStrictEqual(where(press(three(), 'ArrowUp').state), [3, false]);
  assert.deepStrictEqual(where(press(three(), 'ArrowUp', 'ArrowDown').state), [1, false]);
});

test('Backspace и клик по вопросу уводят фокус с Send, клик по последнему выбору отправляет', () => {
  const st = press(three(), 'a', 'a', 'a').state;
  assert.deepStrictEqual(where(press(st, 'Backspace').state), [3, false]);
  assert.deepStrictEqual(where(A.onClick(st, { q: 1 }).state), [1, false]);
  const again = A.onClick(st, { q: 3, letter: 'a' });
  assert.ok(again.send);
  assert.strictEqual(again.state.onSend, true, 'после отказа фокус остаётся на Send');
});

test('sendFocused: не на readOnly и не после удаления своего ответа', () => {
  const notes = [own(3, 't')];
  const st = { ...press(three(), 'a', 'a').state, onSend: true };
  assert.strictEqual(A.sendFocused(st, notes), true);
  assert.strictEqual(A.sendFocused(st, []), false);
  assert.strictEqual(A.sendFocused({ ...st, frame: { ...st.frame, readOnly: true } }, notes), false);
  assert.strictEqual(A.sendFocused({ ...st, onSend: false }, notes), false);
  // Свой ответ удалён — круг стрелок без Send.
  assert.deepStrictEqual(where(press(st, 'ArrowDown').state), [1, false]);
});

// `sending…`, отказы и прочие подсказки страница пишет в строку статуса (`answers-page.test.js`).
test('render: подсказки кадра в разметке нет ни у какого кадра', () => {
  const review = { kind: 'review', id: 's1', version: 'r', text: 'x', waiting: [] };
  const none = { kind: 'none', reason: 'x', waiting: [] };
  const frames = [choicesFrame({ message: 'Текст' }), choicesFrame({ readOnly: true }), dialogFrame({ message: 'Текст' }), review, none];
  for (const frame of frames) {
    for (const askLast of [false, true]) {
      const html = A.render({ ...A.initialState(frame), hint: A.SENDING }, 0, { askLast });
      assert.ok(!html.includes(A.SENDING) && !html.includes('ans-hint'), frame.kind);
    }
  }
});

test('отказ отправки: причина переживает тихий кадр, взявший те же вопросы заново', () => {
  const sent = choicesFrame();
  const none = { kind: 'none', id: 's1', version: 'n1', reason: 'поле ввода не пустое', waiting: [] };
  const refuse = result => A.onResult(A.initialState(sent), { result, reason: 'поле ввода не пустое', frame: none }, 'next', A.sendOf(sent)).state;
  for (const result of ['refused', 'unclear']) {
    const state = refuse(result);
    const quiet = (next, over = {}) => A.mergeQuiet({ ...state, ...over }, next).state.hint;
    const same = choicesFrame({ version: 'v2' });
    assert.strictEqual(quiet(same), state.hint, result);
    assert.strictEqual(A.mergeQuiet(A.mergeQuiet(state, same).state, same).state.hint, state.hint, 'и следующий такт');
    assert.strictEqual(quiet({ ...none, version: 'n2', reason: 'working' }), state.hint, 'кадр без ответа - не новый ответ');
    assert.strictEqual(quiet(choicesFrame({ message: 'Новый ответ' })), '', 'новый ответ');
    // Уход на другую сессию идёт через «Loading…» - новое состояние без причины.
    assert.strictEqual(A.loadingState(state.frame, 's2').failed, undefined);
    assert.strictEqual(quiet(same, { hint: '' }), '', 'действие человека уже сняло');
    assert.strictEqual(quiet(same, { hint: 'choose an answer' }), '', 'другая подсказка гаснет как раньше');
  }
  const queued = A.onResult(A.initialState(sent), { result: 'sent', queued: true, frame: none }, 'stay', A.sendOf(sent)).state;
  assert.strictEqual(A.mergeQuiet(queued, sent).state.hint, '');
});

test('ссылки Obsidian: только в сессии вольта', () => {
  const md = (s, vault = 'home') => A.markdown(s, pathOf, sessionOf, vault);
  const link = (note, label) => `<span class="md-link" data-note="${note}" data-vault="home" title="${note}">${label}</span>`;
  assert.strictEqual(md('см. [[Стек - head]].'), `<p>см. ${link('Стек - head', 'Стек - head')}.</p>`);
  assert.ok(md('[[a|b]]').includes(link('a', 'b')));
  const hash = '<span class="md-hash">#</span>';
  assert.ok(md('[[a#Итог]]').includes(link('a#Итог', `a${hash}Итог`)));
  assert.ok(md('`[[a#Итог]]`').includes(link('a#Итог', `<code>a${hash}Итог</code>`)));
  assert.ok(md('[[a#Итог|b#c]]').includes(link('a#Итог', 'b#c')));
  // `#` из экранированного апострофа (`&#39;`) — не граница.
  assert.ok(md("[[it's#Итог]]").includes(link('it&#39;s#Итог', `it&#39;s${hash}Итог`)));
  assert.ok(md('**[[a]]**').includes(`<strong>${link('a', 'a')}</strong>`));
  assert.ok(md('[[a_b_c]]').includes(link('a_b_c', 'a_b_c')));
  assert.ok(md('`[[a|b]]`').includes(link('a', '<code>b</code>')));
  assert.ok(md('| x |\n|---|\n| [[a\\|b]] |').includes(link('a', 'b')));
  assert.ok(md('[[R&D "x" 24.12 - head]]').includes('data-note="R&amp;D &quot;x&quot; 24.12 - head"'));
  for (const s of ['[[ -f a ]]', '`[[ -f a ]]`', '[[a ]]', '[[:space:]]', '`[[:alpha:]]`', '[[]]', '[[#Итог]]', '```\n[[a]]\n```']) {
    assert.ok(!md(s).includes('data-note'), s);
  }
  assert.strictEqual(md('[[a]]', ''), '<p>[[a]]</p>');
  // `\|` из таблицы, перенесённый в абзац, в имя не идёт.
  assert.ok(md('[[a\\|b]]').includes(link('a', 'b')));
  // В адресе ссылки заметка не разбирается: вложенный тег порвал бы атрибут.
  for (const s of ['[x](http://e.com/[[b]])', '[x](docs/[[b]])']) assert.ok(!md(s).includes('data-note'), md(s));
});

test('render: ссылка Obsidian в message, review и details, в вопросе и варианте — нет', () => {
  const choices = {
    kind: 'choices', id: 's1', version: 'v', waiting: [], message: '> [[a]]',
    questions: [{ n: 1, text: '[[b]]', options: [{ letter: 'a', text: '[[c]]' }] }],
  };
  const review = { kind: 'review', id: 's1', version: 'v', waiting: [], text: '[[a]]' };
  const links = (frame, extra = {}) => A.render(A.initialState(frame), 0, { vault: 'home', ...extra }).split('data-note=').length - 1;
  assert.strictEqual(links(choices), 1);
  assert.strictEqual(links(review), 1);
  // Вопросы под сообщением повторяются, и блок Details с ними: считать тут нечего.
  const asked = A.render(A.initialState(choices), 0, { vault: 'home', asks: [{ q: 1, qv: 'v', at: 1, text: '[[d]]' }] });
  assert.ok(asked.includes('data-note="d"'), asked);
});

test('работающая сессия: под причиной последнее сообщение с временем, HTML экранирован', () => {
  const working = { kind: 'none', id: 's1', state: 'active', reason: 'агент работает', notesOk: true, waiting: [] };
  const bare = A.render(A.initialState(working), 0);
  assert.ok(!bare.includes('last message'), bare);
  const at = 1797895160;
  const hhmm = [new Date(at * 1000).getHours(), new Date(at * 1000).getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
  const state = A.initialState({ ...working, last: { entry: 'log-1', at, text: '**done** <img src=x>' } });
  const html = A.render(state, 0);
  assert.ok(html.includes(`<div class="ans-reason">the agent is working</div><div class="ans-note">last message ${hhmm}</div><div class="ans-msg ans-review">`), html);
  assert.ok(html.includes('<strong>done</strong> &lt;img src=x&gt;'), html);
  assert.ok(A.render(A.setReply(state, 'typed'), 0).includes('<strong>done</strong>'));
});

test('клик по варианту со stay отправляет, только когда отвечены все', () => {
  const one = A.initialState(choicesFrame({ questions: [choicesFrame().questions[0]] }));
  assert.deepStrictEqual(A.onClick(one, { q: 1, letter: 'b', stay: true }).send.picks, [{ n: 1, letter: 'b' }]);
  assert.strictEqual(A.onClick(one, { q: 1, letter: 'b' }).send, undefined);

  const two = A.initialState(choicesFrame({ notesOk: true }));
  const first = A.onClick(two, { q: 1, letter: 'b', stay: true });
  assert.strictEqual(first.send, undefined);
  assert.deepStrictEqual(first.state.picks, [{ n: 1, letter: 'b' }]);
  assert.strictEqual(first.state.current, 2);

  // Второй вопрос закрыт своим ответом — уходит и выбор, и notes.
  const own = A.onClick(two, { q: 1, letter: 'b', stay: true }, [{ quote: '', comment: 'mine', at: 0, q: 2 }]);
  assert.deepStrictEqual(own.send.picks, [{ n: 1, letter: 'b' }]);
  assert.match(own.send.notes, /mine/);

  const closed = A.initialState(choicesFrame({ readOnly: true }));
  assert.strictEqual(A.onClick(closed, { q: 1, letter: 'b', stay: true }).send, undefined);
});

// Shift — метка «этот вопрос агент должен был решить сам» (Стас 28.12): `1a!`.
const shifted = key => ({ key, shift: true });
const answerLine = st => A.render(st).match(/answer: ([^<]*?) </)[1];

test('Shift+буква и Shift+цифра выбирают, помечают и переходят дальше', () => {
  const first = press(A.initialState(choicesFrame()), shifted('a'));
  assert.deepStrictEqual(first.state.picks, [{ n: 1, letter: 'a', auto: true }]);
  assert.strictEqual(first.state.current, 2);
  assert.strictEqual(first.mark, true);
  const both = press(first.state, 'b');
  assert.deepStrictEqual(both.state.picks, [{ n: 1, letter: 'a', auto: true }, { n: 2, letter: 'b' }]);
  assert.strictEqual(answerLine(both.state), '1a! 2b');
  assert.deepStrictEqual(press(A.initialState(choicesFrame()), shifted('2')).state.picks, [{ n: 1, letter: 'b', auto: true }]);
});

test('Shift ничего не отправляет: ни на последнем, ни на единственном вопросе, ни повтором', () => {
  const single = choicesFrame();
  single.questions = [single.questions[0]];
  let out = { state: A.initialState(single) };
  for (let i = 0; i < 3; i++) {
    out = A.onKey(out.state, shifted('a'));
    assert.strictEqual(out.send, undefined);
  }
  const last = press(A.initialState(choicesFrame()), 'a', 'b', shifted('b'));
  assert.strictEqual(last.send, undefined);
});

test('повторный Shift по помеченному снимает метку, выбор остаётся', () => {
  const single = choicesFrame();
  single.questions = [single.questions[0]];
  const off = press(A.initialState(single), shifted('a'), shifted('a'));
  assert.deepStrictEqual(off.state.picks, [{ n: 1, letter: 'a' }]);
  assert.strictEqual(answerLine(off.state), '1a');
  assert.deepStrictEqual(press(off.state, shifted('a')).state.picks, [{ n: 1, letter: 'a', auto: true }]);
  // Другой вариант под Shift — метка на нём, а не переключение.
  assert.deepStrictEqual(press(A.initialState(single), shifted('a'), shifted('b')).state.picks, [{ n: 1, letter: 'b', auto: true }]);
});

test('повтор без Shift при всех отвеченных отправляет с меткой', () => {
  const out = press(A.initialState(choicesFrame()), 'a', shifted('b'), 'b');
  assert.deepStrictEqual(out.send.picks, [{ n: 1, letter: 'a' }, { n: 2, letter: 'b', auto: true }]);
  assert.deepStrictEqual(press(A.initialState(choicesFrame()), shifted('a'), 'b', 'Enter').send.picks,
    [{ n: 1, letter: 'a', auto: true }, { n: 2, letter: 'b' }]);
});

test('тот же вариант без Shift, пока отвечены не все, метку снимает', () => {
  const out = press(A.initialState(choicesFrame()), shifted('a'), 'ArrowUp', 'a');
  assert.deepStrictEqual(out.state.picks, [{ n: 1, letter: 'a' }]);
  assert.strictEqual(out.send, undefined);
});

test('Shift+клик помечает и не отправляет; Ctrl отправляет и с ним', () => {
  const single = choicesFrame();
  single.questions = [single.questions[0]];
  const st = A.initialState(single);
  const out = A.onClick(st, { q: 1, letter: 'b', mark: true });
  assert.deepStrictEqual(out.state.picks, [{ n: 1, letter: 'b', auto: true }]);
  assert.strictEqual(out.mark, true);
  assert.strictEqual(out.send, undefined);
  assert.strictEqual(A.onClick(out.state, { q: 1, letter: 'b', mark: true }).send, undefined);
  assert.deepStrictEqual(A.onClick(out.state, { q: 1, letter: 'b' }).send.picks, [{ n: 1, letter: 'b', auto: true }]);
  assert.deepStrictEqual(A.onClick(st, { q: 1, letter: 'b', mark: true, stay: true }).send.picks,
    [{ n: 1, letter: 'b', auto: true }]);
});

test('метка переживает восстановление черновика', () => {
  const st = press(A.initialState(choicesFrame()), shifted('a')).state;
  const saved = { version: 'v1', questions: st.frame.questions, picks: st.picks, current: st.current, onSend: st.onSend };
  const back = A.restoreDraft(A.initialState(choicesFrame()), saved);
  assert.strictEqual(answerLine(back), '1a! 2_');
});

test('в диалоге Shift отвечает сразу, метки там нет', () => {
  assert.deepStrictEqual(press(A.initialState(dialogFrame()), shifted('2')).send.picks, [{ option: 2 }]);
});

test('Shift+цифра в русской раскладке берётся по клавише, Shift+7 остаётся пояснением', () => {
  assert.strictEqual(A.keyOfEvent({ code: 'Digit2', key: '"', shiftKey: true }), '2');
  assert.strictEqual(A.keyOfEvent({ code: 'Digit7', key: '?', shiftKey: true }), '?');
});

test('canSnoozeFrame: живые всегда, закрытые и resumable — только при closedUnread: true', () => {
  assert.strictEqual(A.canSnoozeFrame(null), false);
  assert.strictEqual(A.canSnoozeFrame({ id: null, kind: 'none' }), false);
  assert.strictEqual(A.canSnoozeFrame({ id: 's1', loading: true }), false);
  assert.strictEqual(A.canSnoozeFrame({ id: 's1', kind: 'review' }), true);
  assert.strictEqual(A.canSnoozeFrame({ id: 'c1', closed: true }), false);
  assert.strictEqual(A.canSnoozeFrame({ id: 'c1', closed: true, closedUnread: false }), false);
  assert.strictEqual(A.canSnoozeFrame({ id: 'c1', closed: true, closedUnread: true }), true);
  assert.strictEqual(A.canSnoozeFrame({ id: 'c1', resumable: true }), false);
  assert.strictEqual(A.canSnoozeFrame({ id: 'c1', resumable: true, closedUnread: true }), true);
});

test('закрытый кадр с closedUnread: true разрешает s и показывает s snooze в подсказке (для всех вендоров)', () => {
  for (const vendor of [undefined, 'codex', 'agy']) {
    for (const extra of [{ closed: true, readOnly: true }, { closed: true, resumable: true, notesOk: true }]) {
      const f = { id: 'c1', version: 'v1', kind: 'review', text: 'Done.', waiting: [], vendor, ...extra, closedUnread: true };
      const st = A.initialState(f);
      assert.strictEqual(A.onKey(st, 's').snooze, 'c1', `${vendor}`);
      assert.deepStrictEqual(A.onKey(st, 'w'), A.onKey(st, 'q'), `${vendor}:w`);
      assert.strictEqual(A.onKey(st, 't').state.hint, 'the session is closed', `${vendor}:t`);
      assert.ok(keysOf(A.render(st)).includes('q seen · e reopen · s snooze · ^R refresh'), `${vendor}:render`);
    }
    // Прочитанная / History закрытая без closedUnread: s по-прежнему запрещена.
    const hist = A.initialState({ id: 'h1', version: 'v1', kind: 'review', text: 'Old.', closed: true, readOnly: true, vendor });
    assert.strictEqual(A.onKey(hist, 's').snooze, undefined);
    assert.strictEqual(A.onKey(hist, 's').state.hint, 'the session is closed');
    assert.ok(!keysOf(A.render(hist)).includes('s snooze'));
  }
});

test('mergeQuiet переносит closedUnread при переходе последнего кадра в закрытый', () => {
  const live = A.initialState({ id: 'c1', version: 'v1', kind: 'choices', questions: choicesFrame().questions, waiting: [] });
  const closed = { id: 'c1', version: 'v2', kind: 'review', text: 'Done', closed: true, readOnly: true, reason: 'сессия закрыта', closedUnread: true, waiting: [] };
  const merged = A.mergeQuiet(live, closed).state.frame;
  assert.strictEqual(merged.closed, true);
  assert.strictEqual(merged.closedUnread, true);
  assert.strictEqual(A.canSnoozeFrame(merged), true);
});

test('шапка разделяет цели переходов, одиночный счётчик без позиции остаётся текстом', () => {
  const f = choicesFrame({ history: { index: 10, total: 11 }, newer: true, waiting: [{ id: 's1' }, { id: 's2' }] });
  const html = A.render(A.initialState(f));
  assert.match(html, /data-nav="older">10<\/span> of <span class="ans-nav" data-nav="newer">11</);
  assert.doesNotMatch(html, /answer 10 of/);
  const q = A.queueText(f, false, true);
  assert.match(q, /data-nav="refresh">new answer · \^R</);
  assert.match(q, /data-nav="prev">1<\/span> of .*data-nav="next">2</);
  assert.equal(A.queueText({ id: 'other', waiting: [{ id: 's1' }] }, false, true), '[1 waiting]');
});
