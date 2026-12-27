const { test } = require('node:test');
const assert = require('node:assert');
const {
  BUILTIN_ACTION_KEYS, BUILTIN_SHORTCUTS, RESERVED_CODES,
  parseHotkey, isReserved, matchesHotkey, formatHotkey, builtinGlyph, menuKeys,
  comboFromEvent, heldModifiers,
} = require('../frontend-src/action-hotkey');

/** Событие клавиатуры в том объёме, в каком его читает matchesHotkey. */
function ev(code, mods = {}) {
  return {
    code,
    ctrlKey: Boolean(mods.ctrl),
    metaKey: Boolean(mods.meta),
    altKey: Boolean(mods.alt),
    shiftKey: Boolean(mods.shift),
  };
}

test('комбинация разбирается в модификаторы и физическую клавишу', () => {
  assert.deepStrictEqual(parseHotkey('Ctrl+Shift+E'), {
    code: 'KeyE', ctrl: true, meta: false, alt: false, shift: true,
  });
  assert.deepStrictEqual(parseHotkey('Cmd+1'), {
    code: 'Digit1', ctrl: false, meta: true, alt: false, shift: false,
  });
});

test('имена модификаторов принимаются в привычных написаниях', () => {
  const alt = parseHotkey('alt+shift+q');
  assert.strictEqual(alt.alt, true);
  assert.strictEqual(alt.shift, true);
  assert.strictEqual(alt.code, 'KeyQ');
  // Option — это Alt, Command и Super — это Meta.
  assert.strictEqual(parseHotkey('Option+Q').alt, true);
  assert.strictEqual(parseHotkey('Command+Q').meta, true);
  assert.strictEqual(parseHotkey('Super+Q').meta, true);
});

test('негодная комбинация даёт null, а не исключение', () => {
  // Конфиг правит человек, и опечатка в одной комбинации не должна лишать его
  // пикера: вызывающий на null оставляет действие в меню, но без клавиши.
  assert.strictEqual(parseHotkey('Ctrl+Влево'), null);
  assert.strictEqual(parseHotkey('Хрен+E'), null);
  assert.strictEqual(parseHotkey(''), null);
  assert.strictEqual(parseHotkey(null), null);
  assert.strictEqual(parseHotkey(42), null);
});

test('голая буква без модификатора не комбинация', () => {
  // Фокус в окне всегда стоит в поле поиска — такая клавиша ушла бы в фильтр.
  assert.strictEqual(parseHotkey('E'), null);
  assert.strictEqual(parseHotkey('Ctrl'), null);
  // Имя из цепочки прототипов — не модификатор. Иначе `constructor+E`
  // разбирался бы в комбинацию без единого флага, то есть в ту самую голую
  // букву, и срабатывал бы на набранное в поиске «E».
  assert.strictEqual(parseHotkey('constructor+E'), null);
  assert.strictEqual(parseHotkey('toString+E'), null);
  assert.strictEqual(formatHotkey('constructor+E'), 'constructor+E');
});

// Прямые клавиши действий гасят событие через preventDefault, а поле поиска в
// пикере сфокусировано всегда. Буква действия, совпавшая с правкой текста,
// отобрала бы её насовсем: `^V` перестал бы вставлять то, что ищут. Ярлыки
// режимов (`^P`, `^L`, `^H`) в этот список не входят намеренно: они
// клавишу тоже отнимают, но сознательно, и цена `^H` на macOS записана в
// action-hotkey.js.
test('буква действия не отбирает у поиска буфер обмена', () => {
  const editing = ['c', 'v', 'x', 'z'];
  for (const [id, letter] of Object.entries(BUILTIN_ACTION_KEYS)) {
    assert.ok(!editing.includes(letter), `действие ${id} забрало ^${letter.toUpperCase()}`);
  }
});

test('занятыми считаются встроенные клавиши окна и только они', () => {
  for (const letter of Object.values(BUILTIN_ACTION_KEYS)) {
    assert.strictEqual(isReserved(parseHotkey(`Ctrl+${letter}`)), true, `Ctrl+${letter}`);
    assert.strictEqual(isReserved(parseHotkey(`Cmd+${letter}`)), true, `Cmd+${letter}`);
  }
  // Меню — не действие, но клавишу занимает.
  assert.strictEqual(isReserved(parseHotkey('Ctrl+K')), true);
  // И `^P` — тоже не действие, а ярлык `/p ` в строке поиска; отдавать эту
  // букву настроенному действию нельзя, встроенная ветка перехватит первой.
  assert.strictEqual(isReserved(parseHotkey('Ctrl+P')), true);
  assert.strictEqual(isReserved(parseHotkey('Cmd+P')), true);
  // `^L` и `^H` — ярлыки своих сессий и истории, по тому же правилу.
  assert.strictEqual(isReserved(parseHotkey('Ctrl+L')), true);
  assert.strictEqual(isReserved(parseHotkey('Ctrl+H')), true);
  // А `^A` вернулся полю поиска: ярлык проектов уехал на `^P`, и «выделить
  // всё» в строке поиска снова работает.
  assert.strictEqual(isReserved(parseHotkey('Ctrl+A')), false);
  assert.strictEqual(isReserved(parseHotkey('Cmd+A')), false);
  // ^S — Snooze (Стас 22.12, раньше — ярлык режима снимков).
  assert.strictEqual(isReserved(parseHotkey('Ctrl+S')), true);
  assert.strictEqual(isReserved(parseHotkey('Cmd+S')), true);
  // ^F — ярлык широкого режима, не действие. Не займи его окно, встроенная
  // ветка съедала бы событие у действия, которое человек назначил на Ctrl+F,
  // и оно молча перестало бы работать.
  assert.strictEqual(isReserved(parseHotkey('Ctrl+F')), true);
  assert.strictEqual(isReserved(parseHotkey('Cmd+F')), true);
  // Та же буква с добавленным модификатором свободна.
  assert.strictEqual(isReserved(parseHotkey('Ctrl+Shift+K')), false);
  assert.strictEqual(isReserved(parseHotkey('Ctrl+Alt+P')), false);
  // Ctrl и Cmd вместе окно не ловит.
  assert.strictEqual(isReserved(parseHotkey('Ctrl+Cmd+P')), false);
  assert.strictEqual(isReserved(parseHotkey('Ctrl+Shift+E')), false);
  assert.strictEqual(isReserved(null), false);
});

// Справочник клавиш (модалка по `?`/F1) и RESERVED_CODES обязаны расти из
// одной таблицы. Написанный руками второй список разошёлся бы с первым молча:
// окно показывало бы клавишу, которую никто не слушает, — или, наоборот,
// незанятая буква досталась бы настроенному действию, которое встроенная
// ветка съедала бы первой. Ровно за это уже заплачено списком `c v x z` и
// правилом про `KeyF`.
test('RESERVED_CODES вырастает из таблицы справочника, а не пишется рядом', () => {
  assert.deepStrictEqual(RESERVED_CODES, BUILTIN_SHORTCUTS.map(s => s.code),
    'два списка разошлись — значит, один из них написан руками');
});

test('у каждой клавиши в таблице есть подпись', () => {
  // Пустая подпись — строка в справочнике, которая ничего не объясняет.
  for (const entry of BUILTIN_SHORTCUTS) {
    assert.ok(entry.code, `запись без code: ${JSON.stringify(entry)}`);
    assert.ok(entry.label && entry.label.trim(), `клавиша ${entry.code} без подписи`);
  }
});

test('каждое встроенное действие названо в таблице своей клавишей', () => {
  // Иначе действие есть, клавиша работает, а в справочнике её нет.
  for (const [id, letter] of Object.entries(BUILTIN_ACTION_KEYS)) {
    const code = `Key${letter.toUpperCase()}`;
    const entry = BUILTIN_SHORTCUTS.find(s => s.code === code);
    assert.ok(entry, `действие ${id} (${code}) выпало из таблицы`);
    assert.strictEqual(entry.action, id, `${code} назван не тем действием`);
  }
});

test('^S — Snooze…, своей клавиши у снимков нет', () => {
  assert.strictEqual(BUILTIN_ACTION_KEYS.snooze, 's');
  assert.deepStrictEqual(BUILTIN_SHORTCUTS.filter(e => e.code === 'KeyS'),
    [{ code: 'KeyS', label: 'Snooze…', action: 'snooze' }]);
  assert.deepStrictEqual(menuKeys([{ id: 'snooze', label: 'Snooze…' }]), ['s']);
});

test('^B — To / from background, в меню буква b', () => {
  assert.deepStrictEqual(BUILTIN_SHORTCUTS.filter(e => e.code === 'KeyB'),
    [{ code: 'KeyB', label: 'To / from background', action: 'background', needsAnswers: true }]);
  assert.deepStrictEqual(menuKeys([{ id: 'background', label: 'To background' }]), ['b']);
});

test('встроенная клавиша показывается в том же виде, что и в статуслайне', () => {
  assert.strictEqual(builtinGlyph('KeyK'), '^K');
  assert.strictEqual(builtinGlyph('KeyF'), '^F');
  // Не буква — отдаётся как есть: у `Comma` своего знака нет, и выдумывать
  // его ради одной строки незачем.
  assert.strictEqual(builtinGlyph('Comma'), '^,');
});

test('событие сверяется по физической клавише', () => {
  const parsed = parseHotkey('Ctrl+Shift+E');
  assert.strictEqual(matchesHotkey(ev('KeyE', { ctrl: true, shift: true }), parsed), true);
  // Раскладка на code не влияет — это и есть причина сверять его, а не key.
  assert.strictEqual(matchesHotkey(ev('KeyF', { ctrl: true, shift: true }), parsed), false);
});

test('лишний модификатор в событии комбинацию не подходит', () => {
  // Иначе Ctrl+E срабатывал бы и на Ctrl+Shift+E, отбирая клавишу у соседа.
  const parsed = parseHotkey('Ctrl+E');
  assert.strictEqual(matchesHotkey(ev('KeyE', { ctrl: true }), parsed), true);
  assert.strictEqual(matchesHotkey(ev('KeyE', { ctrl: true, shift: true }), parsed), false);
  assert.strictEqual(matchesHotkey(ev('KeyE', { ctrl: true, alt: true }), parsed), false);
  // Ctrl и Cmd взаимозаменяемыми не считаются: конфиг свой на каждой машине.
  assert.strictEqual(matchesHotkey(ev('KeyE', { meta: true }), parsed), false);
});

test('без разобранной комбинации не совпадает ничего', () => {
  assert.strictEqual(matchesHotkey(ev('KeyE', { ctrl: true }), null), false);
  assert.strictEqual(matchesHotkey(null, parseHotkey('Ctrl+E')), false);
});

test('комбинация показывается символами, а не словами', () => {
  assert.strictEqual(formatHotkey('Ctrl+K'), '^K');
  assert.strictEqual(formatHotkey('Ctrl+Shift+E'), '^⇧E');
  assert.strictEqual(formatHotkey('Cmd+Shift+1'), '⌘⇧1');
  assert.strictEqual(formatHotkey('Alt+Shift+Q'), '⌥⇧Q');
});

test('порядок модификаторов не зависит от того, как их написали', () => {
  // Ctrl+Shift+E и Shift+Ctrl+E — одна и та же комбинация. Показывать её
  // двумя способами значит заставлять читателя сверять по буквам.
  assert.strictEqual(formatHotkey('Shift+Ctrl+E'), formatHotkey('Ctrl+Shift+E'));
});

test('функциональная клавиша доживает до подсказки', () => {
  // parseHotkey такую комбинацию не разбирает вовсе (только буквы и цифры), а
  // проектные хоткеи в конфиге — как раз Ctrl+F11/F12.
  assert.strictEqual(formatHotkey('Ctrl+F12'), '^F12');
});

test('непонятную строку formatHotkey отдаёт как есть', () => {
  // Конфиг правит человек, и опечатка не должна стирать подсказку целиком.
  assert.strictEqual(formatHotkey('Хрен+E'), 'Хрен+E');
  assert.strictEqual(formatHotkey('  Ctrl+  '), 'Ctrl+');
  assert.strictEqual(formatHotkey(''), '');
  assert.strictEqual(formatHotkey(null), '');
});

test('ярлыки режимов заняли свои буквы, а pr уступил свою', () => {
  // `^P` отдан ярлыку проектов, `^G` — pin окна (Стас 11.12): у `pr` буквы
  // нет вовсе, «Open PR» остаётся пунктом `^K`. Оставь ему `g` — и встроенная
  // ветка действия перехватывала бы клавишу у pin, ровно та поломка, за
  // которую уже заплачено списком `c v x z` и правилом про `KeyF`.
  assert.strictEqual(BUILTIN_ACTION_KEYS.pr, undefined);
  for (const code of ['KeyP', 'KeyL', 'KeyH', 'KeyS', 'KeyF', 'KeyK', 'KeyG', 'KeyJ']) {
    assert.ok(RESERVED_CODES.includes(code), code);
  }
  // `^A` вернулся полю поиска: ярлык проектов ушёл на `^P`, и «выделить всё»
  // в строке поиска снова работает.
  assert.ok(!RESERVED_CODES.includes('KeyA'));
});

test('^R — вход в режим ответов, а переклейка осталась без клавиши', () => {
  // `r` отдана режиму ответов: пункт reptyr живёт только в `^K`, без буквы.
  assert.deepStrictEqual(menuKeys([{ id: 'attach', label: 'Copy reptyr command' }]), ['']);
  const entry = BUILTIN_SHORTCUTS.find(s => s.code === 'KeyR');
  assert.ok(entry, 'KeyR выпала из таблицы');
  assert.strictEqual(entry.label, 'Answer for the selected session, refresh in answers');
  assert.strictEqual(entry.action, undefined, '^R — режим, а не действие строки');
  assert.strictEqual(entry.needsAnswers, true);
});

test('Ctrl+G — pin окна, а не действие pr', () => {
  const pin = BUILTIN_SHORTCUTS.filter(s => s.code === 'KeyG');
  assert.strictEqual(pin.length, 1, 'KeyG занят ровно одной записью');
  assert.strictEqual(pin[0].label, 'Pin window');
  assert.strictEqual(pin[0].action, undefined, 'pin — клавиша окна, а не пункт ^K');
  // В меню `^K` пункт «Open PR» остаётся, но без буквы.
  assert.deepStrictEqual(menuKeys([{ id: 'pr', label: 'Open PR #1' }]), ['']);
  // Настроенному действию `Ctrl+G` не достаётся: встроенная ветка pin
  // перехватила бы первой, и действие молчало бы.
  assert.ok(isReserved(parseHotkey('Ctrl+G')));
});

test('буквы пунктов меню: встроенные из таблицы, настроенные из menuKey', () => {
  // Вторая таблица тех же букв разошлась бы с первой, поэтому встроенные
  // берутся из BUILTIN_ACTION_KEYS, а не переписываются здесь.
  const keys = menuKeys([
    { id: 'new', label: 'New session' },
    { id: 'cursor', label: 'Open in Cursor', menuKey: 'o' },
    { id: 'info', label: 'Session info' },
  ]);
  assert.deepStrictEqual(keys, ['n', 'o', 'i']);
});

test('Ctrl+O и буква o — у встроенного «открыть в редакторе»', () => {
  // Прежде `o` в меню отдавали настроенному «Open in Cursor», а `^O` держала
  // сортировка. Сортировку теперь крутит только клик, и клавиша ушла
  // редактору по умолчанию; настроенное действие с той же буквой остаётся в
  // меню без неё — встроенный пункт стоит выше и забирает её первым.
  assert.strictEqual(BUILTIN_ACTION_KEYS.editor, 'o');
  assert.ok(isReserved(parseHotkey('Ctrl+O')));
  const keys = menuKeys([
    { id: 'editor', label: 'Open in Zed' },
    { id: 'cursor', label: 'Open in Cursor', menuKey: 'o' },
  ]);
  assert.deepStrictEqual(keys, ['o', '']);
});

test('букву забирает первый сверху пункт', () => {
  // Порядок меню человек видит глазами; второй список приоритетов разошёлся
  // бы с ним, а молчащая буква хуже отсутствующей.
  const keys = menuKeys([
    { id: 'new', label: 'New session' },
    { id: 'note', label: 'Note', menuKey: 'n' },
  ]);
  assert.deepStrictEqual(keys, ['n', '']);
});

test('буквой бывает только латинская буква', () => {
  // Нажатие сверяется по e.code (`KeyO`), а кириллицу и знаки им не назвать
  // вовсе: подпись обещала бы клавишу, которой не нажать.
  const keys = menuKeys([
    { id: 'a', label: 'A', menuKey: 'щ' },
    { id: 'b', label: 'B', menuKey: '5' },
    { id: 'c', label: 'C', menuKey: 'X' },
    { id: 'd', label: 'D' },
  ]);
  assert.deepStrictEqual(keys, ['', '', 'x', '']);
});

test('Ctrl+M занята комментарием и настроенному действию не достаётся', () => {
  // Правило CLAUDE.md, за которое уже заплачено дважды — списком `c v x z` и
  // `KeyF`: клавиша, которую слушает встроенная ветка, обязана стоять в
  // RESERVED_CODES, иначе настроенное человеком действие на ней молчит.
  //
  // Один список на всё: буква приходит из BUILTIN_ACTION_KEYS, и подписью в
  // меню, и хоткеем, и запретом — переписанный руками второй разошёлся бы с
  // первым молча.
  assert.ok(isReserved(parseHotkey('Ctrl+M')),
    'Ctrl+M свободна — настроенное действие на ней перестанет работать');
});

test('нажатие собирается в комбинацию тем же письмом, что и умолчания в Rust', () => {
  // Порядок и слова — те же, что у DEFAULT_*_ACCELERATOR в main.rs
  // (`Control+Alt+Super+C`, `Super+Shift+C`): комбинация, записанная тут,
  // уезжает в config.yaml и разбирается парсером global-hotkey. Разойдись
  // письмо — пикер молча откатился бы на встроенное умолчание.
  assert.strictEqual(
    comboFromEvent(ev('KeyC', { ctrl: true, alt: true, meta: true })),
    'Control+Alt+Super+C');
  assert.strictEqual(
    comboFromEvent(ev('F10', { ctrl: true, meta: true })), 'Control+Super+F10');
  assert.strictEqual(
    comboFromEvent(ev('KeyC', { meta: true, shift: true })), 'Super+Shift+C');
});

test('клавиша без модификатора хоткеем не становится', () => {
  // Глобальная комбинация на голой букве отобрала бы её у всей системы.
  assert.strictEqual(comboFromEvent(ev('KeyC')), '');
  assert.strictEqual(comboFromEvent(ev('F10')), '');
});

test('нажатие одного модификатора комбинации ещё не даёт', () => {
  // Запись идёт по мере набора, и Ctrl, нажатый первым, приходит сюда сам по
  // себе: комбинацией он станет только вместе с обычной клавишей.
  for (const code of ['ControlLeft', 'ShiftRight', 'AltLeft', 'MetaLeft']) {
    assert.strictEqual(comboFromEvent(ev(code, { ctrl: true })), '', code);
  }
});

test('клавиша, которой не знает разбор в Rust, отвергается на месте', () => {
  // Список сверен с parse_key в global-hotkey: F13, ContextMenu и
  // IntlBackslash там отсутствуют, и такая строка в конфиге молча
  // откатилась бы на умолчание — то есть клавиша перестала бы работать, а
  // окно настроек отрапортовало бы «saved».
  for (const code of ['F13', 'ContextMenu', 'IntlBackslash', 'Escape', 'Fn']) {
    assert.strictEqual(comboFromEvent(ev(code, { ctrl: true, alt: true })), '', code);
  }
});

test('зажатые модификаторы видны до того, как нажата обычная клавиша', () => {
  // Показ «по мере набора» считается той же таблицей, что и сама комбинация:
  // второй список разошёлся бы с первым, и записанное отличалось бы от
  // показанного.
  assert.deepStrictEqual(
    heldModifiers(ev('ControlLeft', { ctrl: true, meta: true })), ['Control', 'Super']);
  assert.deepStrictEqual(heldModifiers(ev('KeyC')), []);
  assert.deepStrictEqual(heldModifiers(null), []);
});

// ── Общая фикстура с Rust ───────────────────────────────────────────────────
//
// `comboFromEvent` собирает строку, которую разбирает уже не JS, а
// `Shortcut::from_str` в Rust (через `parse_key` в крейте global-hotkey).
// Расхождение поведением не поймать вовсе: окно настроек ответит «saved»,
// строка ляжет в config.yaml, а пикер молча откатится на встроенное
// умолчание — то есть записанная клавиша просто не сработает.
//
// Отсюда тот же приём, что у `terminal-name` и `place-order`: один файл с
// кодами и два сторожа над ним — этот и `hotkey_codes_all_parse` в main.rs.
test('каждый код фикстуры годится в комбинацию', () => {
  const { codes } = require('./fixtures/hotkey-codes.json');
  assert.ok(codes.length > 50, 'фикстура подозрительно короткая');
  for (const code of codes) {
    assert.strictEqual(
      comboFromEvent(ev(code, { ctrl: true })), `Control+${code.replace(/^(?:Key|Digit)/, '')}`,
      `код ${code} отвергнут, хотя Rust его понимает`);
  }
});

test('клавиша комментария: буква или цифра с модификатором, не занятая окном', () => {
  const { parseAnnotateKey } = require('../frontend-src/action-hotkey');
  assert.strictEqual(parseAnnotateKey('Alt+Q').code, 'KeyQ');
  assert.ok(parseAnnotateKey('Control+Shift+0'));
  for (const bad of ['', 'Q', 'Shift+Q', 'Shift+1', 'Alt+F2', 'Control+K', 'Control+0', 'Super+0', undefined]) {
    assert.strictEqual(parseAnnotateKey(bad), null, String(bad));
  }
});

test('comboKey не различает написание модификаторов, порядок и регистр', () => {
  // Повтор клавиши в окне настроек ищется по ней: `Shift+Win+F10`, набранный
  // заново, обязан совпасть со встроенной `Super+Shift+F10` из Rust.
  const { comboKey } = require('../frontend-src/action-hotkey');
  assert.ok(comboKey('Super+Shift+F10'));
  assert.strictEqual(comboKey('Shift+Win+f10'), comboKey('Super+Shift+F10'));
  assert.strictEqual(comboKey('Cmd+Q'), comboKey('meta+q'));
  assert.strictEqual(comboKey('Ctrl+Alt+K'), comboKey('Option+Control+K'));
  assert.notStrictEqual(comboKey('Ctrl+F10'), comboKey('Ctrl+Shift+F10'));
  for (const bad of ['Q', '', 'Foo+Q', null, 'Ctrl+']) {
    assert.strictEqual(comboKey(bad), null, String(bad));
  }
});

test('умолчание клавиши комментария живёт в action-hotkey', () => {
  const { DEFAULT_ANNOTATE_KEY } = require('../frontend-src/action-hotkey');
  assert.strictEqual(DEFAULT_ANNOTATE_KEY, 'Alt+Q');
});

test('клавиша закрытия сессии: умолчание и разбор комбинации', () => {
  const { DEFAULT_CLOSE_SESSION_KEY, parseCloseSessionKey } = require('../frontend-src/action-hotkey');
  assert.strictEqual(DEFAULT_CLOSE_SESSION_KEY, 'Control+W');
  assert.deepStrictEqual(parseCloseSessionKey('Control+W'), {
    code: 'KeyW', ctrl: true, meta: false, alt: false, shift: false,
  });
  assert.ok(parseCloseSessionKey('Alt+W'));
  assert.ok(parseCloseSessionKey('Super+Shift+W'));
  assert.ok(parseCloseSessionKey('Control+0'));
  for (const bad of ['', 'W', 'Shift+W', 'Shift+1', 'Alt+F2', 'Control+K', 'Cmd+P', 'Ctrl+G', undefined]) {
    assert.strictEqual(parseCloseSessionKey(bad), null, String(bad));
  }
});
