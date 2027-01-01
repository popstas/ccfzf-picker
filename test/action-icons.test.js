const { test } = require('node:test');
const assert = require('node:assert');
const { GLYPHS, imagesFor, iconSpecs, actionIcon } = require('../frontend-src/action-icons');
const { availableActions } = require('../frontend-src/session-actions');

// Сторож на будущее: новый встроенный пункт приедет в меню без значка, и
// заметить это можно только глазами на той машине, где пикер стоит. Спрос
// идёт с actionIcon, а не с одного GLYPHS: значок пункту даёт любая из двух
// таблиц, и пункт с картинкой (`pr`) глифа не имеет вовсе. Список id берётся
// не из BUILTIN_ACTION_KEYS (там только те, у кого есть прямая клавиша —
// `open-remote` в неё уже пришлось дописывать руками), а прямым вызовом
// availableActions на строке, у которой есть всё сразу: живая сессия с pid
// (даёт attach), cwd (даёт new), pr_url с номером PR (даёт pr), lastActivity
// и agentSeen (даёт unread) — info в списке всегда. Строк две, потому что
// `seen` и `unread` — пара взаимоисключающих: одна строка показала бы только
// один из них, и второй приехал бы в меню без значка незамеченным.
test('у каждого встроенного пункта есть свой значок', () => {
  const row = {
    kind: 'session',
    cwd: '/home/user/projects/ccfzf',
    live: true,
    pid: 4242,
    pr_url: 'https://github.com/popstas/ccfzf/pull/3',
    lastActivity: 1785870255,
    agentSeen: 1785870300,
  };
  const ids = [
    ...availableActions(row),
    ...availableActions({ ...row, agentSeen: false }),
    // `cwd: ''` — без `reopen`: своего значка у него нет и не было.
    ...availableActions({ ...row, id: 's-lost', lost: true, cwd: '' }, {}, { canCloseWindow: true }),
    // Третья строка — заголовок снимка: его единственный пункт (`restore`)
    // общая ветка сессии не отдаёт вовсе, и без отдельного спроса он приехал
    // бы в меню без значка.
    ...availableActions({ kind: 'snapshot', id: 'snap-1' }),
    // Строки с ssh-источника: `codex-new`/`agy-new` у удалённых сессий и
    // `codex-continue`/`agy-continue` у закрытых codex/agy. Поле `id` у двух
    // последних нужно для `*-continue`, а `comment` живёт на запасном глифе —
    // исключаем только его, чтобы не расширять область сторожа мимо значков.
    ...availableActions({ ...row, id: 's-ssh', source: 'remote-host' }),
    ...availableActions({ ...row, id: 's-codex', live: false, vendor: 'codex', source: 'remote-host' }),
    ...availableActions({ ...row, id: 's-agy', live: false, vendor: 'agy', source: 'remote-host' }),
  ].map(a => a.id).filter(id => id !== 'comment');
  assert.ok(ids.length > 1, 'availableActions вернул слишком мало — тест сторожит не то');
  for (const required of ['codex-new', 'agy-new', 'codex-continue', 'agy-continue', 'close', 'close-window']) {
    assert.ok(ids.includes(required), `в выборке сторожа пропал ${required} — тест сторожит не то`);
  }
  // `open-remote` availableActions не отдаёт вовсе — этот пункт добавляет
  // страница (окно уже открыто на этой машине), а не сборка списка действий.
  // Дописан руками, потому и особый.
  for (const id of [...ids, 'open-remote', 'tile', 'cascade']) {
    assert.ok(
      GLYPHS[id] || imagesFor('dark')[id],
      `у встроенного пункта ${id} нет ни глифа, ни картинки — встанет запасной знак`,
    );
  }
});

// Стрелка `↗` значила «уедет наружу», а не «GitHub», и заменена значком
// службы. Сторож смотрит на вывод actionIcon, а не на таблицу: важно, что
// строка меню получит картинку.
test('у pr значок GitHub, а не глиф', () => {
  const icon = actionIcon({ id: 'pr' }, {});
  assert.strictEqual(icon.kind, 'img', 'pr должен приезжать картинкой');
  assert.ok(icon.src.startsWith('data:image/svg+xml'), 'картинка pr вшита в страницу');
  assert.ok(icon.src.includes('viewBox'), 'в data-URI должен лежать разобранный svg');
});

test('у snooze, unsnooze, auto-extend, auto-extend-stop и background монохромные SVG-значки под тему', () => {
  for (const id of ['snooze', 'unsnooze', 'auto-extend', 'auto-extend-stop', 'background']) {
    const dark = actionIcon({ id }, {}, 'dark');
    const light = actionIcon({ id }, {}, 'light');
    assert.strictEqual(dark.kind, 'img', `${id} (dark) должен приезжать картинкой`);
    assert.strictEqual(light.kind, 'img', `${id} (light) должен приезжать картинкой`);
    assert.notStrictEqual(dark.src, light.src, `${id}: тёмная и светлая заливки должны отличаться`);
    assert.ok(decodeURIComponent(dark.src).includes('#e6edf3'), `${id}: тёмная заливка #e6edf3`);
    assert.ok(decodeURIComponent(light.src).includes('#1f2328'), `${id}: светлая заливка #1f2328`);
  }
});

test('у codex-new и codex-continue значок OpenAI под тему', () => {
  for (const id of ['codex-new', 'codex-continue']) {
    const dark = actionIcon({ id }, {}, 'dark');
    const light = actionIcon({ id }, {}, 'light');
    assert.strictEqual(dark.kind, 'img', `${id} (dark) должен приезжать картинкой`);
    assert.strictEqual(light.kind, 'img', `${id} (light) должен приезжать картинкой`);
    for (const [theme, icon] of [['dark', dark], ['light', light]]) {
      assert.ok(icon.src.startsWith('data:image/svg+xml;utf8,'), `${id} (${theme}): вшитый utf8 data-URI`);
      assert.ok(icon.src.includes('viewBox'), `${id} (${theme}): svg с viewBox`);
    }
    assert.notStrictEqual(dark.src, light.src, `${id}: тёмная и светлая заливки должны отличаться`);
    assert.ok(decodeURIComponent(dark.src).includes('#e6edf3'), `${id}: тёмная заливка #e6edf3`);
    assert.ok(decodeURIComponent(light.src).includes('#1f2328'), `${id}: светлая заливка #1f2328`);
  }
});

test('у agy-new и agy-continue цветной значок Antigravity', () => {
  for (const id of ['agy-new', 'agy-continue']) {
    for (const theme of ['dark', 'light']) {
      const icon = actionIcon({ id }, {}, theme);
      assert.strictEqual(icon.kind, 'img', `${id} (${theme}) должен приезжать картинкой`);
      assert.ok(icon.src.startsWith('data:image/svg+xml;utf8,'), `${id} (${theme}): вшитый utf8 data-URI`);
      const svg = decodeURIComponent(icon.src);
      assert.ok(svg.includes('viewBox'), `${id} (${theme}): svg с viewBox`);
      assert.ok(svg.includes('linearGradient'), `${id} (${theme}): svg с градиентом`);
      for (const color of ['#3186FF', '#00B95C', '#F4B400', '#EA4335']) {
        assert.ok(svg.includes(color), `${id} (${theme}): цвет градиента ${color}`);
      }
    }
  }
});

test('иконка пункта редактора — с найденного Rust файла', () => {
  // Путь знает только Rust (`editor_info`): страница не ищет, где что стоит.
  const specs = iconSpecs({ actions: [] }, 'X:\\Zed\\Zed.exe');
  assert.ok(specs.some(s => s.id === 'editor' && s.path === 'X:\\Zed\\Zed.exe'));
  assert.ok(!iconSpecs({ actions: [] }, null).some(s => s.id === 'editor'));
  assert.ok(GLYPHS.editor, 'без иконки (мак, не найден) пункт получает глиф');
});

test('icon перевешивает argv[0], а без него берётся argv[0]', () => {
  const specs = iconSpecs({ actions: [
    { id: 'explorer', icon: '%SystemRoot%\\explorer.exe', argv: ['cmd', '/c', 'start'] },
    { id: 'cursor', icon: '', argv: ['Cursor.exe', '{localPath}'] },
  ] });
  assert.deepStrictEqual(
    specs.filter(s => s.id !== 'new'),
    [
      { id: 'explorer', path: '%SystemRoot%\\explorer.exe' },
      { id: 'cursor', path: 'Cursor.exe' },
    ],
  );
});

// Пункт `new` в конфиге не описан вовсе, а иконку у него взять есть откуда —
// у агента. На машине без агента запрос вернётся пустым, и встанет глиф.
// Кандидатов у него несколько: в `PATH` агента может не быть, а установщик
// на Windows кладёт его в каталог с версией в имени — оттого `*` в пути.
test('new спрашивается всегда, даже с пустым конфигом', () => {
  const specs = iconSpecs(null);
  assert.deepStrictEqual(specs.map(s => s.id), ['new', 'new']);
  assert.strictEqual(specs[0].path, 'claude.exe');
  assert.ok(specs[1].path.includes('*'), 'второй кандидат ищет каталог с версией по маске');
  assert.ok(specs[1].path.endsWith('claude.exe'), 'и всё же кончается именем агента');
});

test('действие без icon и без argv в запрос не попадает', () => {
  const specs = iconSpecs({ actions: [{ id: 'broken', icon: '', argv: [] }] });
  assert.deepStrictEqual(specs.filter(s => s.id !== 'new'), []);
});

test('картинка выигрывает у глифа, когда она есть', () => {
  const icon = actionIcon({ id: 'info' }, { info: 'data:image/png;base64,AAA' });
  assert.deepStrictEqual(icon, { kind: 'img', src: 'data:image/png;base64,AAA' });
});

test('без картинки встаёт глиф пункта, у неизвестного — запасной', () => {
  assert.deepStrictEqual(actionIcon({ id: 'info' }, {}), { kind: 'glyph', text: 'ⓘ', cls: '' });
  assert.deepStrictEqual(actionIcon({ id: 'unread' }, {}), { kind: 'glyph', text: '●', cls: 'unread' });
  assert.deepStrictEqual(actionIcon({ id: 'close' }, {}), { kind: 'glyph', text: '×', cls: '' });
  assert.deepStrictEqual(actionIcon({ id: 'whatever' }, {}), { kind: 'glyph', text: '▸', cls: '' });
});

test('галка значком — только у пунктов View: у `Type: …` значок прежний', () => {
  const plainIcon = actionIcon({ id: 'type:none' }, {}, 'dark');
  for (const checked of [true, false]) {
    assert.deepStrictEqual(actionIcon({ id: 'type:work', checked }, {}, 'dark'), plainIcon);
  }
  assert.deepStrictEqual(actionIcon({ id: 'view:title', checked: false }, {}, 'dark'), { kind: 'glyph', text: '' });
});
