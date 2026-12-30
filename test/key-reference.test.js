const { test } = require('node:test');
const assert = require('node:assert');
const { buildKeyReference, askKeys } = require('../frontend-src/key-reference');
const { DEFAULT_MODIFIERS, DEFAULT_PRESETS } = require('../frontend-src/picker-ask');
const { BUILTIN_SHORTCUTS } = require('../frontend-src/action-hotkey');

/** Развернуть секции в плоский список строк — так их удобнее искать. */
function flat(sections) {
  return sections.flatMap(s => s.rows);
}

function findKey(sections, key) {
  return flat(sections).find(r => r.key === key);
}

test('встроенные клавиши приезжают из таблицы, а не переписаны здесь', () => {
  // Тот самый единственный источник: пропусти справочник хоть одну запись —
  // окно молчало бы про работающую клавишу.
  const sections = buildKeyReference({ trackerHere: true, answersHere: true });
  const shown = flat(sections).map(r => r.key);
  for (const entry of BUILTIN_SHORTCUTS) {
    assert.ok(shown.includes(`^${entry.code === 'Comma' ? ',' : entry.code.replace('Key', '')}`),
      `клавиша ${entry.code} выпала из справочника`);
  }
});

test('^G в справочнике — pin окна', () => {
  const row = findKey(buildKeyReference({ trackerHere: false }), '^G');
  assert.ok(row, '^G показан и без трекера: pin есть на обеих системах');
  assert.strictEqual(row.label, 'Pin window');
});

test('^S — Snooze…, есть и без трекера', () => {
  assert.strictEqual(findKey(buildKeyReference({ trackerHere: false }), '^S')?.label, 'Snooze…');
});

test('^B — To / from background, только на Windows', () => {
  const win = buildKeyReference({ trackerHere: false, answersHere: true });
  assert.strictEqual(findKey(win, '^B')?.label, 'To / from background');
  assert.strictEqual(findKey(buildKeyReference({ trackerHere: true }), '^B'), undefined);
});

test('^R обещается только там, где есть режим ответов', () => {
  const win = buildKeyReference({ trackerHere: false, answersHere: true });
  assert.strictEqual(findKey(win, '^R')?.label, 'Answer for the selected session, refresh in answers');
  // На маке режима нет — и клавиши в справочнике нет, даже при живом трекере.
  assert.strictEqual(findKey(buildKeyReference({ trackerHere: true }), '^R'), undefined);
});

test('настроенные человеком действия названы своей комбинацией', () => {
  const sections = buildKeyReference({
    trackerHere: false,
    actions: [
      { id: 'edit', label: 'Open in editor', hotkey: 'Ctrl+Shift+E' },
      // Без клавиши — только пункт меню ^K, и в справочнике клавиш ему нечего
      // делать: строка без клавиши обещала бы клавишу.
      { id: 'noop', label: 'No hotkey' },
    ],
  });
  const row = findKey(sections, '^⇧E');
  assert.ok(row, 'настроенное действие не попало в справочник');
  assert.strictEqual(row.label, 'Open in editor');
  assert.strictEqual(flat(sections).some(r => r.label === 'No hotkey'), false);
});

test('глобальные хоткеи названы отдельно — они работают при скрытом окне', () => {
  const sections = buildKeyReference({
    trackerHere: false,
    hotkey: 'Cmd+Shift+C',
    projectsHotkey: 'Option+Cmd+Shift+C',
  });
  const global = sections.find(s => /hidden/i.test(s.title));
  assert.ok(global, 'секции глобальных клавиш нет');
  const keys = global.rows.map(r => r.key);
  assert.ok(keys.includes('⌘⇧C'), keys.join(' '));
  // Порядок знаков фиксированный (⌘⌥⇧), а не тот, что написан в конфиге, —
  // см. formatHotkey. Справочник берёт его как есть, ради единого вида.
  assert.ok(keys.includes('⌘⌥⇧C'), keys.join(' '));
});

test('хоткеи плитки и истории тоже названы среди глобальных', () => {
  const sections = buildKeyReference({
    trackerHere: false,
    tileHotkey: 'Ctrl+Alt+Cmd+C',
    historyHotkey: 'Ctrl+Alt+Shift+C',
  });
  const global = sections.find(s => /hidden/i.test(s.title));
  const labels = global.rows.map(r => r.label);
  assert.ok(labels.includes('Tile the windows on this machine'), labels.join(' | '));
  assert.ok(labels.includes('Show the picker on history'), labels.join(' | '));
});

test('хоткей ответов назван среди глобальных, выключенный — нет', () => {
  const labels = (o) => buildKeyReference({ trackerHere: false, ...o })
    .flatMap(s => (/hidden/i.test(s.title) ? s.rows : [])).map(r => r.label);
  assert.ok(labels({ answersHotkey: 'Alt+Win+F10' }).includes('Show the picker on answers'));
  assert.ok(!labels({ answersHotkey: 'none' }).includes('Show the picker on answers'));
  assert.ok(!labels({ answersHotkey: '' }).includes('Show the picker on answers'));
});

test('клавиша группы названа среди глобальных, а выключенная плитка — нет', () => {
  const sections = buildKeyReference({
    trackerHere: false,
    tileHotkey: 'none',
    groupTileHotkey: 'Ctrl+Win+F10',
  });
  const global = sections.find(s => /hidden/i.test(s.title));
  const labels = global.rows.map(r => r.label);
  assert.ok(labels.includes('Lay out the head session group'), labels.join(' | '));
  assert.ok(!labels.includes('Tile the windows on this machine'), labels.join(' | '));
  const off = buildKeyReference({ trackerHere: false, groupTileHotkey: 'None' });
  assert.ok(!flat(off).some(r => r.label === 'Lay out the head session group'));
});

test('пустой projectsHotkey не показывается пустой строкой', () => {
  // Пустое поле значит «взять встроенное», а встроенное живёт в Rust и
  // отсюда не видно. Показать пустую клавишу — соврать точнее, чем промолчать.
  const sections = buildKeyReference({ trackerHere: false, hotkey: 'Cmd+Shift+C', projectsHotkey: '' });
  const global = sections.find(s => /hidden/i.test(s.title));
  assert.deepStrictEqual(global.rows.map(r => r.key), ['⌘⇧C']);
});

test('проектные хоткеи приезжают из ответа агрегатора', () => {
  const sections = buildKeyReference({
    trackerHere: false,
    projects: [
      { label: 'picker', cwd: '/home/user/picker', hotkey: 'Ctrl+F11' },
      { label: 'no key', cwd: '/home/user/other', hotkey: '' },
    ],
  });
  const row = findKey(sections, '^F11');
  assert.ok(row, 'проектный хоткей не попал в справочник');
  assert.strictEqual(row.label, 'picker');
  assert.strictEqual(flat(sections).some(r => r.label === 'no key'), false);
});

test('не вставшая клавиша показана зачёркнутой, а не убрана', () => {
  // Убери её — и человек не отличит «не настроено» от «отобрал сосед по
  // системе». Ровно это расследование однажды заняло полдня.
  const sections = buildKeyReference({
    trackerHere: false,
    projects: [{ label: 'picker', cwd: '/home/user/picker', hotkey: 'Ctrl+F11' }],
    hotkeysTaken: [{ cwd: '/home/user/picker', hotkey: 'Ctrl+F11', reason: 'reserved' }],
  });
  const row = findKey(sections, '^F11');
  assert.ok(row, 'зачёркнутая клавиша всё равно показывается');
  assert.strictEqual(row.taken, true);
});

test('пустых секций в справочнике не бывает', () => {
  // Заголовок без строк обещает то, чего нет.
  const sections = buildKeyReference({ trackerHere: false });
  for (const section of sections) {
    assert.ok(section.rows.length, `секция «${section.title}» пуста`);
  }
});

test('мусор на входе не роняет справочник', () => {
  // Конфиг правит человек, ответ агрегатора приезжает с чужой машины.
  for (const opts of [undefined, {}, { actions: null, projects: 'nope', hotkeysTaken: 7 }]) {
    const sections = buildKeyReference(opts);
    assert.ok(Array.isArray(sections) && sections.length, JSON.stringify(opts));
  }
});

test('клавиши режима ответов — только там, где режим есть', () => {
  const { buildKeyReference } = require('../frontend-src/key-reference');
  const titles = opts => buildKeyReference(opts).map(s => s.title);
  assert.ok(titles({ answersHere: true, annotateKey: 'Alt+Q' }).includes('Answers mode'));
  assert.ok(!titles({ annotateKey: 'Alt+Q' }).includes('Answers mode'));
});

test('окно ввода задачи — своим разделом и только на Windows, клавиши модификаторов из конфига', () => {
  const { buildKeyReference } = require('../frontend-src/key-reference');
  const modifiers = [{ name: 'brainstorming', key: 'Alt+2' }, { name: 'quiet', key: '' }];
  const section = buildKeyReference({ answersHere: true, askModifiers: modifiers }).find(s => s.title === 'Task window');
  const text = section.rows.map(r => `${r.key} — ${r.label}`).join('\n');
  assert.match(text, /Win\+project hotkey — Open the task window/);
  assert.match(text, /Alt\+P — Change the project/);
  assert.match(text, /Alt\+A — Next agent/);
  assert.match(text, /Alt\+2 — brainstorming/);
  // Без пресетов строк про них нет.
  assert.doesNotMatch(text, /Ctrl\+|Double click/);
  assert.doesNotMatch(text, /quiet/);
  assert.ok(!buildKeyReference({ askModifiers: modifiers }).some(s => s.title === 'Task window'));
});

test('отказ по паре с Win не перечёркивает рабочую клавишу проекта', () => {
  const projects = [{ cwd: '/p/a', label: 'a', hotkey: 'Ctrl+F10' }];
  const rows = taken => buildKeyReference({ projects, hotkeysTaken: taken })
    .find(s => s.title.startsWith('Global')).rows.filter(r => r.label === 'a').map(r => r.taken);
  assert.deepStrictEqual(rows([{ cwd: '/p/a', hotkey: 'Super+Ctrl+F10' }]), [false]);
  assert.deepStrictEqual(rows([{ cwd: '/p/a', hotkey: 'Ctrl+F10' }]), [true]);
  assert.deepStrictEqual(rows([{ cwd: '/p/a' }]), [true]);
});

test('выключенные none основной хоткей, projects и history в справочник не попадают', () => {
  const sections = buildKeyReference({ hotkey: 'none', projectsHotkey: ' NONE', historyHotkey: 'none' });
  const text = JSON.stringify(sections);
  assert.doesNotMatch(text, /Show the picker"/);
  assert.doesNotMatch(text, /Show the picker on projects/);
  assert.doesNotMatch(text, /Show the picker on history/);
});

test('справочник выключенной клавиши — та же формула bound, что у раскладки', () => {
  const text = JSON.stringify(buildKeyReference({ hotkey: 'Cmd+Shift+C' }));
  assert.match(text, /Show the picker/);
});

test('Close session показывается в секции Session с настроенным хоткеем и пропадает без него', () => {
  const withKey = buildKeyReference({ closeSessionKey: 'Control+W' });
  const sessionSection = withKey.find(s => s.title === 'Session');
  assert.ok(sessionSection, 'секции Session нет');
  const closeRow = sessionSection.rows.find(r => r.label === 'Close session');
  assert.deepStrictEqual(closeRow, { key: '^W', label: 'Close session', taken: false });

  const custom = buildKeyReference({ closeSessionKey: 'Alt+Shift+W' });
  assert.strictEqual(findKey(custom, '⌥⇧W')?.label, 'Close session');

  for (const off of ['', 'none', ' NONE ', undefined]) {
    const sections = buildKeyReference({ closeSessionKey: off });
    assert.strictEqual(
      flat(sections).some(r => r.label === 'Close session'),
      false,
      `при closeSessionKey=${JSON.stringify(off)} строки Close session быть не должно`,
    );
  }
});

test('окно ввода задачи: Ctrl+Enter — после Enter и только когда модель есть', () => {
  const { buildKeyReference } = require('../frontend-src/key-reference');
  const rows = askModel => buildKeyReference({ answersHere: true, askModel })
    .find(s => s.title === 'Task window').rows.map(r => `${r.key} — ${r.label}`);
  const withModel = rows('opus');
  assert.strictEqual(withModel[withModel.findIndex(r => r.startsWith('Enter ')) + 1], 'Ctrl+Enter — Start it on opus');
  assert.ok(!rows('').some(r => r.startsWith('Ctrl+Enter')));
});

test('окно ввода задачи: Ctrl+Shift+Enter — после Ctrl+Enter или Enter и только с моделью', () => {
  const { buildKeyReference } = require('../frontend-src/key-reference');
  const rows = o => buildKeyReference({ answersHere: true, ...o })
    .find(s => s.title === 'Task window').rows.map(r => `${r.key} — ${r.label}`);
  const both = rows({ askModel: 'opus', askStrongModel: 'fable' });
  assert.strictEqual(both[both.indexOf('Ctrl+Enter — Start it on opus') + 1], 'Ctrl+Shift+Enter — Start it on fable');
  const only = rows({ askStrongModel: 'fable' });
  assert.strictEqual(only[only.findIndex(r => r.startsWith('Enter ')) + 1], 'Ctrl+Shift+Enter — Start it on fable');
  assert.ok(!rows({ askModel: 'opus' }).some(r => r.startsWith('Ctrl+Shift+Enter')));
});

test('t статуса задачи в справке - только когда строка статуса включена', () => {
  const { buildKeyReference } = require('../frontend-src/key-reference');
  const keys = opts => buildKeyReference(opts).find(s => s.title === 'Answers mode').rows.map(r => r.key);
  assert.ok(keys({ answersHere: true, taskStatus: true }).includes('t'));
  assert.ok(!keys({ answersHere: true }).includes('t'));
});

test('окно переписки — своей секцией, там, где оно есть', () => {
  const section = opts => buildKeyReference(opts).find(s => s.title === 'Messages window');
  assert.strictEqual(section({}), undefined);
  const keys = section({ chatHere: true, chatKeyFree: true }).rows.map(r => r.key);
  assert.deepStrictEqual(keys, ['^⇧M', '↑ / ↓', '^F', '^= / ^- / ^wheel', '^0', 'Alt+arrows', 'Esc']);
  // Комбинацию занял свой хоткей — открыть ею нельзя, и справочник её не называет.
  assert.ok(!section({ chatHere: true, chatKeyFree: false }).rows.some(r => r.key === '^⇧M'));
});

test('окно ввода называет пресеты их клавишами и двойной щелчок', () => {
  const rows = askKeys('', DEFAULT_MODIFIERS, '', DEFAULT_PRESETS).map(r => `${r.key} — ${r.label}`);
  assert.deepStrictEqual(rows.filter(r => /^(Ctrl\+|Double)/.test(r)), [
    'Ctrl+O — Preset quick', 'Ctrl+R — Preset router', 'Ctrl+N — Preset new-task', 'Ctrl+F — Preset full',
    'Ctrl+D — Preset default', 'Double click — Start with the preset',
  ]);
  // Пресет без клавиши строки не даёт, без пресетов нет и строки щелчка.
  const bare = askKeys('', [], '', [{ name: 'x', key: '' }]).map(r => r.key);
  assert.ok(bare.includes('Double click') && !bare.includes(''));
  assert.ok(!askKeys('', [], '', []).some(r => r.key === 'Double click'));
  // Справочник берёт пресеты из `askPresets`.
  const shown = buildKeyReference({ answersHere: true, askPresets: DEFAULT_PRESETS })
    .find(s => s.title === 'Task window').rows;
  assert.ok(shown.some(r => r.key === 'Ctrl+R' && r.label === 'Preset router'));
});
