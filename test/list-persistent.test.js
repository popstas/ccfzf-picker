// Список, который не гаснет от открытого из него (`listPersistent`), и Answer,
// которому `/a` и `^R` без сессии отдают только фокус. Функции вычитываются из
// sessions.html и исполняются в vm — приёмом hide-before-request.test.js.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { normalizeConfig } = require('../frontend-src/config-shape.js');
const { PAGES } = require('../frontend-src/settings-form.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const SESSIONS_HTML = read('sessions.html');
const MAIN_RS = read('src-tauri', 'src', 'main.rs');
const HOTKEYS_RS = read('src-tauri', 'src', 'project_hotkeys.rs');

function sourceOf(name) {
  const re = new RegExp(`\\n {2}(?:async )?function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`);
  const found = SESSIONS_HTML.match(re);
  assert.ok(found, `${name} не найдена в sessions.html — тест сторожит не то`);
  return found[0];
}

/** Страница с настоящими функциями `names`; `log` — команды и их аргументы по порядку. */
function page(names, extra = {}) {
  const log = [];
  const ctx = {
    ROLE: 'picker', CONFIG: { listPersistent: true }, pin: 'off', error: '',
    invoke: (cmd, args) => {
      log.push(cmd === 'set_pin' ? `set_pin ${args.mode}` : cmd);
      return extra.fail === cmd ? Promise.reject(new Error('нет')) : Promise.resolve();
    },
    openFailed: (text) => { log.push(`failed ${text}`); },
    showNotice: (text) => { log.push(`notice ${text}`); },
    clearAfterOpen: () => { log.push('clear'); },
    render: () => {},
    ...extra,
  };
  vm.createContext(ctx);
  vm.runInContext(names.map(sourceOf).join('\n'), ctx, { filename: 'sessions.html' });
  return { ctx, log };
}

const HOLD = ['listStays', 'makeWay'];

test('ключ listPersistent: умолчание false, включает только true', () => {
  assert.strictEqual(normalizeConfig(null).listPersistent, false);
  assert.strictEqual(normalizeConfig({ listPersistent: true }).listPersistent, true);
  for (const junk of ['true', 1, {}, null]) {
    assert.strictEqual(normalizeConfig({ listPersistent: junk }).listPersistent, false);
  }
});

test('галка listPersistent стоит на General рядом с hideOnBlur', () => {
  const fields = PAGES.find(p => p.id === 'general').fields;
  const at = fields.findIndex(f => f.id === 'hideOnBlur');
  const field = fields[at + 1];
  assert.strictEqual(field.id, 'listPersistent');
  assert.strictEqual(field.label, 'Keep the list open after opening a session');
  assert.strictEqual(field.type, 'bool');
  assert.strictEqual(field.default, false);
  assert.match(field.hint, /Esc/);
});

test('makeWay с галкой: pin once и пустой поиск вместо гашения', async () => {
  const { ctx, log } = page(HOLD);
  await ctx.makeWay();
  assert.deepStrictEqual(log, ['set_pin once', 'clear']);
});

test('makeWay с галкой: отказ просьбы снимает поставленный pin и называет причину', async () => {
  const { ctx, log } = page(HOLD);
  const failed = await ctx.makeWay();
  await failed('нет');
  assert.deepStrictEqual(log, ['set_pin once', 'clear', 'set_pin off', 'failed нет']);
});

test('makeWay с галкой: свой pin человека не трогается', async () => {
  const { ctx, log } = page(HOLD, { pin: 'always' });
  const failed = await ctx.makeWay();
  await failed('нет');
  assert.deepStrictEqual(log, ['clear', 'failed нет']);
});

test('без галки и в окне Answer makeWay гасит, как раньше', async () => {
  for (const extra of [{ CONFIG: {} }, { ROLE: 'answers' }]) {
    const { ctx, log } = page(HOLD, extra);
    await ctx.makeWay();
    assert.deepStrictEqual(log, ['hide_picker']);
  }
});

const LAUNCH = [...HOLD, 'launchThenLeave'];
const run = (ctx) => ctx.launchThenLeave(() => ctx.invoke('spawn_detached'));

test('launchThenLeave без галки: гасит после удачного запуска и не гасит после отказа', async () => {
  const ok = page(LAUNCH, { CONFIG: {} });
  assert.strictEqual(await run(ok.ctx), true);
  assert.deepStrictEqual(ok.log, ['spawn_detached', 'hide_picker']);
  const bad = page(LAUNCH, { CONFIG: {}, fail: 'spawn_detached' });
  assert.strictEqual(await run(bad.ctx), false);
  assert.deepStrictEqual(bad.log, ['spawn_detached', 'failed Error: нет']);
});

test('launchThenLeave с галкой: pin встаёт до запуска, гашения нет', async () => {
  const ok = page(LAUNCH);
  assert.strictEqual(await run(ok.ctx), true);
  assert.deepStrictEqual(ok.log, ['set_pin once', 'clear', 'spawn_detached']);
  const bad = page(LAUNCH, { fail: 'spawn_detached' });
  assert.strictEqual(await run(bad.ctx), false);
  assert.deepStrictEqual(bad.log, ['set_pin once', 'clear', 'spawn_detached', 'set_pin off', 'failed Error: нет']);
});

/** Настоящий `openSession` на дороге местного терминала. */
function opening(extra = {}) {
  return page([...HOLD, 'openSession'], {
    window: {
      OpenStrategy: {
        chooseOpenStrategy: () => 'resume',
        buildOpenCommand: () => ({ argv: ['t'], cwd: '/x' }),
      },
      OpenTransport: { chooseEnterAction: () => 'local' },
    },
    rowCanFocus: () => false, openManagerHere: () => null, managerReachable: () => false,
    noSources: () => false, currentTerminal: async () => ({}), helperPath: async () => '',
    PICKER_OS: 'linux', markSeen: async () => {},
    ...extra,
  });
}

test('openSession в местный терминал: без галки гасит, с галкой — нет', async () => {
  const off = opening({ CONFIG: {} });
  await off.ctx.openSession({ id: 'a' });
  assert.deepStrictEqual(off.log, ['spawn_detached', 'hide_picker']);
  const on = opening();
  await on.ctx.openSession({ id: 'a' });
  assert.deepStrictEqual(on.log, ['set_pin once', 'clear', 'spawn_detached']);
});

test('пункт трея Reopen disconnected: с галкой список остаётся', async () => {
  for (const [config, hidden] of [[{ listPersistent: true }, 0], [{}, 1]]) {
    const { ctx, log } = page(['listStays', 'reopenDisconnected'], {
      CONFIG: config, openSession: async () => {}, confirm: () => true,
      sessionName: (r) => r.id, sourceLabel: () => 'h',
    });
    await ctx.reopenDisconnected([{ id: 'a' }]);
    assert.strictEqual(log.filter(c => c === 'hide_picker').length, hidden);
  }
});

test('дороги открытия не гасят список мимо makeWay и launchThenLeave', () => {
  for (const fn of ['placeWindows', 'restoreSnapshot', 'vendorNewHere', 'openProjectRow', 'newSessionHere',
    'newSession', 'openTerminalHere', 'runAction', 'focusSession', 'openViaManager', 'openInDesktopApp']) {
    assert.ok(!sourceOf(fn).includes("invoke('hide_picker')"), `${fn} гасит список сама`);
  }
});

test('после открытия поиск пуст, ^K закрыто, выбрана та же строка', () => {
  const { ctx, log } = page(['selectionKey', 'closeSearch', 'clearAfterOpen'], {
    searchOpen: true, paintSearch: () => {},
    search: { value: 'ab' }, active: 0, selectionReset: false,
    rows: [{ id: 'b' }], rowKey: (r) => r.id, scrollActiveIntoView: () => {},
    closeMenu: () => { log.push('closeMenu'); }, paint: () => {},
  });
  ctx.onSearchInput = () => { ctx.rows = [{ id: 'a' }, { id: 'b' }]; ctx.active = 0; };
  ctx.clearAfterOpen();
  assert.strictEqual(ctx.search.value, '');
  assert.strictEqual(ctx.active, 1);
  assert.deepStrictEqual(log, ['closeMenu']);
});

test('/a и ^R без сессии просят только фокус, строка ждущих — первую ждущую', () => {
  const asked = [];
  const { ctx } = page(['openAnswers'], {
    invoke: (cmd, args) => { asked.push({ ...args }); return Promise.resolve(); },
  });
  ctx.openAnswers(null, { focusOnly: true });
  ctx.openAnswers('s1', { focusOnly: true });
  ctx.openAnswers();
  assert.deepStrictEqual(asked, [{ id: null, focusOnly: true }, { id: 's1' }, { id: null }]);
  assert.match(SESSIONS_HTML, /openAnswers\(null, \{ focusOnly: true \}\);/, '/a');
  assert.match(SESSIONS_HTML, /openAnswers\(answerIdOf\(rows\[active\]\), \{ focusOnly: true \}\);/, '^R');
});

const body = (src, head) => {
  const found = src.split(`\n${head}`)[1];
  assert.ok(found, `${head} не найдена — тест сторожит не то`);
  return found.split('\n}\n')[0];
};

test('Rust: пять гашений списка идут через leave_picker', () => {
  for (const [src, head] of [[MAIN_RS, 'fn open_answers('], [MAIN_RS, 'async fn open_settings('],
    [MAIN_RS, 'fn tile_press('], [MAIN_RS, 'fn group_press('], [HOTKEYS_RS, 'pub fn press(']]) {
    const text = body(src, head);
    assert.match(text, /leave_picker\(/, `${head} гасит список мимо leave_picker`);
    assert.ok(!/hide_window\([^)]*Win::Picker/.test(text), `${head} гасит список сама`);
  }
  const leave = body(MAIN_RS, 'pub(crate) fn leave_picker(');
  assert.match(leave, /set_pin\(/);
  assert.match(leave, /"picker-kept"/);
  assert.match(SESSIONS_HTML, /listen\('picker-kept', clearAfterOpen\)/);
});

test('Rust: открытый Answer по focus_only получает фокус без нового кадра', () => {
  const text = body(MAIN_RS, 'fn open_answers(');
  assert.match(text, /focus_only == Some\(true\) && id\.is_none\(\) && Win::Answers\.visible\(&app\)/);
  const [focused, shown] = text.split('} else {');
  assert.match(focused, /set_focus\(\)/);
  assert.ok(!focused.includes('emit_answers_open'));
  assert.match(shown, /show_window[\s\S]*emit_answers_open/);
});

test('с галкой зажатая клавиша и двойной клик не открывают дважды', () => {
  assert.match(SESSIONS_HTML, /if \(e\.repeat && listStays\(\)\) return;\n {6}if \(!staleFound\(\)\) choose\(/);
  assert.match(SESSIONS_HTML, /if \(e\.repeat && listStays\(\)\) return;\n {6}runAction\(rows\[active\], configured\.id\);/);
  assert.match(SESSIONS_HTML, /if \(e\.repeat && listStays\(\)\) return;\n {8}\/\/ \^S и \^B/);
  assert.match(SESSIONS_HTML, /e\.detail > 1 && \(tailClicked \|\| listStays\(\)\)/);
});

/** Перерисовка: ключ взят до пересборки строк, `after` — строки после неё. */
function redraw(before, after, { active = 1, stays = true, selectionReset = false } = {}) {
  const { ctx } = page(['listStays', 'selectionKey', 'followSelection'], {
    CONFIG: { listPersistent: stays }, rows: before, active, selectionReset,
    rowKey: (r) => r.id,
  });
  const follow = ctx.followSelection();
  ctx.rows = after;
  follow();
  return ctx.active;
}

const session = (id) => ({ kind: 'session', id });
const A = session('a');
const B = session('b');
const C = session('c');
const HEADER = { kind: 'section', sectionKey: 'live' };

test('с галкой выбор идёт за строкой при пересортировке', () => {
  assert.strictEqual(redraw([A, B, C], [B, A, C]), 0);
  assert.strictEqual(redraw([A, B, C], [C, session('new'), A, B]), 3);
});

test('без галки выбор остаётся на том же номере', () => {
  assert.strictEqual(redraw([A, B, C], [B, A, C], { stays: false }), 1);
});

test('строка исчезла или это заголовок — выбор остаётся на номере', () => {
  assert.strictEqual(redraw([A, B, C], [A, C]), 1);
  assert.strictEqual(redraw([A, HEADER], [HEADER, A]), 1);
  assert.strictEqual(redraw([A, B], [B, A], { active: -1 }), -1);
});

test('набор в поиске и показ окна выбор не держат', () => {
  assert.strictEqual(redraw([A, B, C], [B, A, C], { selectionReset: true }), 1);
});

test('строка, стоящая дважды, не уводит выбор на первое вхождение', () => {
  assert.strictEqual(redraw([B, B], [B, B]), 1);
});

test('render берёт ключ до пересборки строк и применяет его до зажима номера', () => {
  const render = sourceOf('render');
  const took = render.indexOf('const follow = followSelection();');
  const applied = render.indexOf('follow();');
  assert.ok(took > 0 && took < render.indexOf('rows = [];'), 'ключ берётся до rows = []');
  assert.ok(applied > render.indexOf('selectionReset = false;'), 'после сброса выбора');
  assert.ok(applied < render.indexOf('if (active >= rows.length)'), 'до зажима');
});

test('трей: lost поднимаются без вопроса, вопрос перечисляет только живые процессы', async () => {
  const lost = { id: 'gone', lost: true };
  const stuck = { id: 'stuck', pid: 7 };
  const run = async (targets, answer) => {
    const asked = [];
    const done = [];
    const { ctx } = page(['listStays', 'reopenDisconnected'], {
      CONFIG: {}, openSession: async row => { done.push(row.id); }, confirm: text => { asked.push(text); return answer; },
      sessionName: r => r.id, sourceLabel: () => 'h',
    });
    await ctx.reopenDisconnected(targets);
    return { asked, done };
  };
  assert.deepStrictEqual(await run([lost, { ...lost, id: 'gone2' }], false), { asked: [], done: ['gone', 'gone2'] });
  const mixed = await run([lost, stuck], true);
  assert.deepStrictEqual(mixed.done, ['gone', 'stuck']);
  assert.strictEqual(mixed.asked.length, 1);
  assert.match(mixed.asked[0], /^Reopen 1 disconnected session\?\n\n {2}stuck — process 7 on h\n/);
  assert.ok(!mixed.asked[0].includes('gone'), mixed.asked[0]);
  // Отказ — только про живые процессы: мёртвые поднимаются всё равно.
  assert.deepStrictEqual((await run([lost, stuck], false)).done, ['gone']);
  assert.deepStrictEqual((await run([stuck], false)).done, []);
});
