// Codex-сессии в пикере: метка вендора, Enter, меню.
//
// Строки codex приезжают от того же `ccfzf --state` с полем `vendor: "codex"`
// (участники шины claude-wt на ssh-машине). Отличаются они тремя вещами:
// продолжает их `ccfzf --session <id> --kiosk` (флаги прав подставляет ccfzf,
// пикер их не знает), reptyr и attach им не предлагаются, а Enter на живом без
// окна ничего не запускает — это был бы второй процесс на той же сессии
// (решение coord 02.12). Вернуть такой можно только пунктом «Reopen session»:
// SIGHUP, дождаться выхода, продолжить (решение Стаса 01.01.2027).
//
// Вторая половина файла — сторожа того, что сессии Claude не изменились:
// буквальные ожидания на строках без `vendor`.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { buildSessionList } = require('../frontend-src/session-list');
const { vendorOf } = require('../frontend-src/vendors');
const { validateState } = require('../frontend-src/state-shape');
const Glyph = require('../frontend-src/session-glyph');
const ActionIcons = require('../frontend-src/action-icons');
const {
  chooseOpenStrategy, buildOpenCommand, resumeCommand, vendorNewCommand, inDir, q,
} = require('../frontend-src/open-strategy');
const { chooseEnterAction, isSshRow, canOpenRemote } = require('../frontend-src/open-transport');
const { buildProjectList } = require('../frontend-src/project-list');
const { availableActions, reopenableRows } = require('../frontend-src/session-actions');

const { runActionCalls } = require('./run-action');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

const ALL_CAPS = [{}, { reptyr: true }, { takeover: true }, { reptyr: true, takeover: true }];

/** Строка списка codex с ssh-машины: закрытая, без окна. */
function codexRow(extra) {
  return {
    id: '019a-codex-0001', cwd: '/home/user/projects/x', title: 'x-codex',
    kind: 'interactive', vendor: 'codex', source: 'remote-host',
    live: false, pid: 0, window: null, windows: [], agentUpdated: 0, agentSeen: false,
    ...extra,
  };
}

/** Строка списка Claude с той же машины — та же форма, без вендора. */
function claudeRow(extra) {
  return {
    id: 'f8ef5e26-24b7-47f7-822c-812a5c25002a', cwd: '/home/user/projects/x', title: 'x',
    kind: 'interactive', vendor: '', source: 'remote-host',
    live: false, pid: 0, window: null, windows: [], agentUpdated: 0, agentSeen: false,
    ...extra,
  };
}

// --- форма строки ---

test('vendor доезжает от агрегатора до строки, у Claude — пустая строка', () => {
  const rows = buildSessionList({ seen: {}, sessions: [
    { id: 'a', cwd: '/p', title: 'a', mtime: 1, live: false, kind: 'interactive', vendor: 'codex' },
    { id: 'b', cwd: '/p', title: 'b', mtime: 1, live: false, kind: 'interactive' },
    // Поле пишет чужой репозиторий: не строка — пусто, а не «undefined».
    { id: 'c', cwd: '/p', title: 'c', mtime: 1, live: false, kind: 'interactive', vendor: 7 },
  ] });
  const byId = Object.fromEntries(rows.map(r => [r.id, r]));
  assert.strictEqual(byId.a.vendor, 'codex');
  assert.strictEqual(byId.a.kind, 'interactive', 'kind остаётся interactive — иначе строка выпадет из SESSION_ID_ROW_KINDS');
  assert.strictEqual(byId.b.vendor, '');
  assert.strictEqual(byId.c.vendor, '');
  assert.strictEqual(vendorOf(byId.a).id, 'codex');
  assert.strictEqual(vendorOf(byId.b).id, 'claude');
  assert.strictEqual(vendorOf(null).id, 'claude');
});

test('живая codex-строка без pid и agent без updated не роняют опрос', () => {
  const codex = {
    id: 'a', cwd: '/p', title: 'a', mtime: 1, live: true, kind: 'interactive',
    vendor: 'codex', agent: { state: 'active' },
  };
  assert.deepStrictEqual(validateState({ generated: 1, sessions: [codex] }), []);
});

test('у Claude те же претензии остаются: pid у живой и agent.updated', () => {
  const claude = {
    id: 'a', cwd: '/p', title: 'a', mtime: 1, live: true, kind: 'interactive',
    agent: { state: 'active' },
  };
  assert.deepStrictEqual(validateState({ generated: 1, sessions: [claude] }), [
    'sessions[0].pid is not a number',
    'sessions[0].agent.updated is not a number',
  ]);
});

// --- метка ---

test('codex-строка получает метку вендора, Claude — нет', () => {
  const html = Glyph.vendorNameHtml(codexRow(), 'text');
  assert.strictEqual(html, '<span class="vname" title="Codex session">codex</span>');
  assert.strictEqual(Glyph.vendorNameHtml(claudeRow()), '');
  assert.strictEqual(Glyph.vendorNameHtml(claudeRow(), 'text'), '');
  assert.strictEqual(Glyph.vendorNameHtml({}), '');
});

test('по умолчанию метка codex — тот же знак OpenAI, что в меню ^K, по теме', () => {
  for (const theme of ['dark', 'light']) {
    const src = ActionIcons.imagesFor(theme)['codex-new'];
    const html = Glyph.vendorNameHtml(codexRow(), 'icon', theme);
    assert.strictEqual(html,
      `<span class="vname vicon" title="Codex session"><img src="${src}" alt="codex"></span>`);
  }
  assert.notStrictEqual(
    Glyph.vendorNameHtml(codexRow(), 'icon', 'dark'),
    Glyph.vendorNameHtml(codexRow(), 'icon', 'light'));
  // Без названного вида — значок: это умолчание настройки.
  assert.match(Glyph.vendorNameHtml(codexRow()), /<img /);
});

test('метка codex не зависит от галки имён терминалов, а глиф c у Claude Desktop — прежний', () => {
  // Колонка окна у codex не меняется: `c` остаётся знаком приложения Claude.
  const desktop = { entrypoint: 'claude-desktop', windows: [] };
  assert.strictEqual(Glyph.windowHtml(desktop, true, true), '<div class="win open" title="Claude Desktop">c</div>');
  assert.strictEqual(Glyph.windowHtml(codexRow(), true, true), '<div class="win"></div>');
  assert.strictEqual(Glyph.windowHtml(claudeRow(), true, true), '<div class="win"></div>');
});

test('смена системной темы перерисовывает строки: знак OpenAI вшит цветом', () => {
  assert.match(SESSIONS_HTML,
    /matchMedia\('\(prefers-color-scheme: light\)'\)\s*\.addEventListener\('change'/);
});

test('цвет метки — токеном палитры, а не литералом', () => {
  assert.match(SESSIONS_HTML, /\.name \.vname \{[^}]*color: var\(--[a-z-]+\);/);
});

// --- стратегия открытия ---

test('codex с pid: Enter не выбирает ни reptyr, ни takeover ни при каких caps', () => {
  for (const caps of ALL_CAPS) {
    for (const live of [true, false]) {
      const s = chooseOpenStrategy(codexRow({ live, pid: 4242 }), caps, {});
      assert.ok(!['reptyr', 'takeover'].includes(s), `live=${live} caps=${JSON.stringify(caps)}: ${s}`);
    }
  }
});

test('живой codex без окна: стратегии, запускающей процесс, нет', () => {
  for (const caps of ALL_CAPS) {
    for (const pid of [0, 4242]) {
      const row = codexRow({ live: true, pid });
      const strategy = chooseOpenStrategy(row, caps, { canFocus: false });
      assert.strictEqual(strategy, 'none', `pid=${pid} caps=${JSON.stringify(caps)}`);
      assert.strictEqual(buildOpenCommand(row, strategy, { terminal: { file: 'kitty', args: [] } }), null);
      // Окно на чужой машине (подъём отсюда невозможен) — то же самое.
      const foreign = codexRow({ live: true, pid, window: { host: 'other-host' } });
      assert.strictEqual(chooseOpenStrategy(foreign, caps, { canFocus: false }), 'none');
    }
  }
});

test('живой codex с окном здесь — подъём окна', () => {
  const row = codexRow({ live: true, pid: 4242, window: { host: 'here' } });
  assert.strictEqual(chooseOpenStrategy(row, { reptyr: true }, { canFocus: true }), 'focus');
});

test('Enter на живом codex без окна не уходит ни менеджеру, ни в терминал', () => {
  const row = codexRow({ live: true, pid: 4242 });
  const strategy = chooseOpenStrategy(row, {}, { canFocus: false });
  const manager = { host: 'win-host' };
  assert.strictEqual(chooseEnterAction(row, strategy, manager, 'win-host', true), 'none');
  assert.strictEqual(chooseEnterAction(row, strategy, null, '', false), 'none');
});

test('страница на ветке none ничего не открывает и говорит об этом в статусе', () => {
  const src = SESSIONS_HTML.match(/\n {2}async function openSession\(row, opts = \{\}\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(src, 'openSession не найдена — тест сторожит не то');
  const branch = src[0].match(/if \(action === 'none'\) \{([\s\S]*?)\n {4}\}/);
  assert.ok(branch, 'ветки none в openSession нет');
  assert.match(branch[1], /openFailed\(/, 'отказ обязан быть виден: строкой отказа или notice кадра');
  assert.match(branch[1], /return;/);
  assert.doesNotMatch(branch[1], /invoke\(/, 'ветка none ничего не просит');
  // Ветка стоит до менеджера и до сборки команды.
  const at = src[0].indexOf("if (action === 'none')");
  assert.ok(at > 0 && at < src[0].indexOf("if (action === 'manager')"));
});

test('закрытый codex продолжается ccfzf --session --kiosk через интерактивный шелл', () => {
  const row = codexRow();
  for (const caps of ALL_CAPS) assert.strictEqual(chooseOpenStrategy(row, caps, {}), 'resume');
  const cmd = buildOpenCommand(row, 'resume', { terminal: { file: 'kitty', args: [] } });
  assert.deepStrictEqual(cmd, {
    argv: ['kitty', 'ssh', '-t', 'remote-host', inDir(row.cwd, `ccfzf --session ${q(row.id)} --kiosk`)],
    destructive: false,
  });
  assert.ok(!cmd.argv.join(' ').includes('claude --resume'));
  assert.strictEqual(resumeCommand(row.cwd, row.id, 'codex'), inDir(row.cwd, `ccfzf --session ${q(row.id)} --kiosk`));
});

test('Reopen у codex: снять процесс и продолжить через ccfzf, reptyr не собирается', () => {
  const row = codexRow({ live: true, pid: 4242 });
  const opts = { terminal: { file: 'kitty', args: [] } };
  const cmd = buildOpenCommand(row, 'takeover', opts);
  assert.strictEqual(cmd.destructive, true);
  const line = cmd.argv.join(' ');
  assert.ok(line.includes('ccfzf --session'), line);
  assert.ok(!line.includes('claude --resume'), line);
  assert.ok(!line.includes(';'), line);
  assert.strictEqual(buildOpenCommand(row, 'reptyr', opts), null);
});

test('codex на своей машине под Windows: голого claude --resume нет', () => {
  const row = codexRow({ source: 'local' });
  assert.strictEqual(buildOpenCommand(row, 'resume', { os: 'windows', terminal: { file: 'wt.exe', args: [] } }), null);
});

test('«Open on <host>» не обходит запрет: у живого codex без окна пункта нет', () => {
  const manager = { host: 'win-host' };
  // Пикер на машине без менеджера, менеджер соседней машины достижим.
  const open = row => canOpenRemote(row, manager, 'mac-host', true);
  assert.strictEqual(open(codexRow({ live: true, pid: 4242 })), false);
  // С окном — менеджер найдёт слот и поднимет окно, пункт остаётся.
  assert.strictEqual(open(codexRow({ live: true, pid: 4242, window: { host: 'win-host' } })), true);
  // Закрытый codex продолжается так же, как его продолжил бы Enter.
  assert.strictEqual(open(codexRow()), true);
  // Claude — прежнее поведение.
  assert.strictEqual(open(claudeRow({ live: true, pid: 42 })), true);
});

test('новый codex в каталоге: ccfzf --codex-new через интерактивный шелл, путь с ; — отказ', () => {
  assert.strictEqual(
    vendorNewCommand('codex', '/home/user/projects/x/'),
    inDir('/home/user/projects/x', `ccfzf --codex-new ${q('/home/user/projects/x')} --kiosk`),
  );
  assert.strictEqual(vendorNewCommand('codex', "/home/user/it's"), inDir("/home/user/it's", `ccfzf --codex-new ${q("/home/user/it's")} --kiosk`));
  assert.strictEqual(vendorNewCommand('codex', '/home/user/a;b'), '');
  assert.strictEqual(vendorNewCommand('codex', ''), '');
  // Ни одной `;` в собранной команде: Windows Terminal режет по ней панели.
  assert.ok(!vendorNewCommand('codex', '/home/user/projects/x').includes(';'));
});

test('Reopen session: живой codex без окна, с pid и каталогом', () => {
  const live = codexRow({ live: true, pid: 4242 });
  const has = (row, opts) => availableActions(row, {}, opts).some(a => a.id === 'reopen');
  assert.ok(has(live));
  // Окно есть (хоть и на чужой машине) и связь цела — снимать нечего.
  assert.ok(!has({ ...live, window: { host: 'win-host' } }));
  assert.ok(has({ ...live, window: { host: 'win-host' }, disconnected: true }));
  assert.ok(!has({ ...live, pid: 0 }));
  assert.ok(!has({ ...live, cwd: '' }));
  assert.ok(!has({ ...live, live: false }));
  assert.ok(!has({ ...live, source: 'local' }, { os: 'windows' }));
  // Claude без окна и без разрыва — как было: Enter, а не Reopen.
  assert.ok(!has(claudeRow({ live: true, pid: 4242 })));
});

test('трей «Reopen disconnected» не берёт codex без окна с целой связью', () => {
  const live = codexRow({ live: true, pid: 4242, disconnected: false });
  assert.deepStrictEqual(reopenableRows([live], {}), []);
  const cut = { ...live, disconnected: true };
  assert.deepStrictEqual(reopenableRows([cut], {}), [cut]);
});

test('живой codex с окном на чужой машине — none, а не второй процесс', () => {
  const row = codexRow({ live: true, window: { id: 1 } });
  assert.strictEqual(chooseOpenStrategy(row, { reptyr: true, takeover: true }, { canFocus: false }), 'none');
});

// --- неизвестный вендор (ccfzf новее пикера) ---

test('неизвестный вендор: закрытый — resume через ccfzf, живой без окна — none, перехвата нет', () => {
  assert.ok(!ids(codexRow({ vendor: 'gemini', live: true, pid: 5 })).includes('reopen'));
  const closed = codexRow({ vendor: 'gemini', pid: 5 });
  const caps = { reptyr: true, takeover: true };
  const opts = { terminal: { file: 'kitty', args: [] } };
  assert.strictEqual(chooseOpenStrategy(closed, caps, {}), 'resume');
  assert.strictEqual(resumeCommand(closed.cwd, closed.id, 'gemini'), inDir(closed.cwd, `ccfzf --session ${q(closed.id)} --kiosk`));
  const live = codexRow({ vendor: 'gemini', live: true, pid: 5 });
  assert.strictEqual(chooseOpenStrategy(live, caps, {}), 'none');
  assert.strictEqual(buildOpenCommand(live, 'takeover', opts), null);
  assert.strictEqual(buildOpenCommand(live, 'reptyr', opts), null);
});

test('местная строка не-Claude под Windows не продолжается', () => {
  const opts = { os: 'windows', terminal: { file: 'wt.exe', args: [] } };
  for (const vendor of ['codex', 'agy', 'gemini']) {
    assert.strictEqual(buildOpenCommand(codexRow({ vendor, source: 'local' }), 'resume', opts), null, vendor);
  }
});

test('canOpenRemote: живой неизвестный вендор без окна — false', () => {
  const manager = { host: 'win-host' };
  const open = row => canOpenRemote(row, manager, 'mac-host', true);
  assert.strictEqual(open(codexRow({ vendor: 'gemini', live: true, pid: 5 })), false);
  assert.strictEqual(open(codexRow({ vendor: 'gemini', live: true, pid: 5, window: { host: 'win-host' } })), true);
  assert.strictEqual(open(codexRow({ vendor: 'gemini' })), true);
});

// --- меню ---

test('строка с ssh-источника — только с непустым source, кроме local', () => {
  assert.strictEqual(isSshRow({ source: 'remote-host' }), true);
  assert.strictEqual(isSshRow({ source: 'local' }), false);
  assert.strictEqual(isSshRow({ source: '' }), false);
  assert.strictEqual(isSshRow({}), false);
  assert.strictEqual(isSshRow(null), false);
});

const ids = (row, opts) => availableActions(row, {}, opts).map(a => a.id);

test('Open in Codex — у всех ssh-сессий (Claude, живой/закрытый codex, agy) и у проекта с ssh-источника, с подписью', () => {
  const expected = { id: 'codex-new', label: 'Open in Codex' };
  for (const [label, row] of [
    ['Claude', claudeRow()],
    ['закрытый codex', codexRow()],
    ['живой codex', codexRow({ live: true, pid: 4242 })],
    ['agy', claudeRow({ vendor: 'agy', live: true, pid: 42 })],
  ]) {
    assert.deepStrictEqual(availableActions(row, {}).find(a => a.id === 'codex-new'), expected, label);
  }
  const project = { kind: 'project', id: '/home/user/projects/x', cwd: '/home/user/projects/x', source: 'remote-host' };
  assert.ok(ids(project).includes('codex-new'));
});

test('Open in Codex у проекта — от настоящей формы ответа: метку source ставит слияние в Rust', () => {
  const state = { projects: [
    { path: '/home/user/projects/x', name: 'x', sessions: 1, live: 0, mtime: 1, source: 'remote-host' },
    { path: '/home/user/projects/y', name: 'y', sessions: 1, live: 0, mtime: 1, source: 'local' },
  ] };
  const rows = buildProjectList(state, '');
  const byPath = Object.fromEntries(rows.map(r => [r.cwd, r]));
  assert.ok(ids(byPath['/home/user/projects/x']).includes('codex-new'));
  assert.ok(!ids(byPath['/home/user/projects/y']).includes('codex-new'));
});

test('у локальных строк пункта Open in Codex нет ни на одной системе', () => {
  for (const os of [undefined, 'windows', 'macos', 'linux']) {
    assert.ok(!ids(claudeRow({ source: 'local' }), { os }).includes('codex-new'), `сессия Claude, os=${os}`);
    assert.ok(!ids(codexRow({ source: 'local' }), { os }).includes('codex-new'), `сессия codex, os=${os}`);
    const project = { kind: 'project', id: '/p', cwd: '/p', source: 'local' };
    assert.ok(!ids(project, { os }).includes('codex-new'), `проект, os=${os}`);
  }
  // Без каталога звать нечего.
  assert.ok(!ids(claudeRow({ cwd: '' })).includes('codex-new'));
  assert.ok(!ids(codexRow({ cwd: '' })).includes('codex-new'));
});

test('у закрытого codex есть оба пункта — Open in Codex и Continue in Codex', () => {
  const actions = availableActions(codexRow(), {});
  assert.deepStrictEqual(actions.find(a => a.id === 'codex-new'), { id: 'codex-new', label: 'Open in Codex' });
  assert.deepStrictEqual(actions.find(a => a.id === 'codex-continue'), { id: 'codex-continue', label: 'Continue in Codex' });
});

test('у живого codex нет Continue, но есть Open in Codex', () => {
  for (const window of [null, { host: 'here' }]) {
    const got = ids(codexRow({ live: true, pid: 4242, window }));
    assert.ok(!got.includes('codex-continue'), 'у живого codex не должно быть Continue');
    assert.ok(got.includes('codex-new'), 'у живого codex должен быть Open in Codex');
  }
});

test('у codex с pid в меню есть Reopen, но нет reptyr и auto-compact', () => {
  const row = codexRow({ live: true, pid: 4242, disconnected: true, agentUpdated: 1 });
  const got = ids(row);
  assert.ok(!got.includes('attach'), got.join());
  assert.ok(got.includes('reopen'), got.join());
  const compact = availableActions(row, { autoCompact: { enabled: true } }).map(a => a.id);
  assert.ok(!compact.includes('auto-compact'), compact.join());
});

test('runAction разбирает оба новых пункта', () => {
  assert.deepStrictEqual(runActionCalls(codexRow(), 'codex-new'), [['vendorNewHere', 'codex']]);
  assert.deepStrictEqual(runActionCalls(codexRow(), 'codex-continue'), [['openSession']]);
});

// --- Claude не изменился ---

test('Claude: стратегия при всех caps — прежняя', () => {
  const live = claudeRow({ live: true, pid: 4242 });
  assert.deepStrictEqual(ALL_CAPS.map(c => chooseOpenStrategy(live, c, {})), ['resume', 'reptyr', 'takeover', 'reptyr']);
  assert.deepStrictEqual(ALL_CAPS.map(c => chooseOpenStrategy(claudeRow(), c, {})), ['resume', 'resume', 'resume', 'resume']);
  assert.strictEqual(chooseOpenStrategy(claudeRow({ window: {} }), {}, { canFocus: true }), 'focus');
});

test('Claude: argv продолжения — claude --resume, буквально', () => {
  const row = claudeRow();
  assert.deepStrictEqual(buildOpenCommand(row, 'resume', { terminal: { file: 'kitty', args: [] } }), {
    argv: ['kitty', 'ssh', '-t', 'remote-host',
      "exec $SHELL -ic 'cd -- '\\''/home/user/projects/x'\\'' && claude --resume '\\''f8ef5e26-24b7-47f7-822c-812a5c25002a'\\'''"],
    destructive: false,
  });
  assert.strictEqual(resumeCommand('/p', 'id'), "exec $SHELL -ic 'cd -- '\\''/p'\\'' && claude --resume '\\''id'\\'''");
  // Windows-ветка у своей строки — прежний голый argv.
  assert.deepStrictEqual(
    buildOpenCommand(claudeRow({ source: 'local' }), 'resume', { os: 'windows', terminal: { file: 'wt.exe', args: [] } }),
    { argv: ['wt.exe', 'claude', '--resume', 'f8ef5e26-24b7-47f7-822c-812a5c25002a'], destructive: false, cwd: '/home/user/projects/x' },
  );
  // Перехват у Claude собирается, как раньше.
  const takeover = buildOpenCommand(claudeRow({ live: true, pid: 42 }), 'takeover', { terminal: { file: 'kitty', args: [] } });
  assert.strictEqual(takeover.destructive, true);
  assert.ok(takeover.argv[4].includes('claude --resume'), takeover.argv[4]);
});

test('Claude: Enter на живой сессии без окна идёт прежней дорогой', () => {
  const row = claudeRow({ live: true, pid: 42 });
  const manager = { host: 'win-host' };
  assert.strictEqual(chooseEnterAction(row, 'resume', manager, 'win-host', true), 'manager');
  assert.strictEqual(chooseEnterAction(row, 'resume', null, '', false), 'local');
});

test('Claude: меню живой сессии — Open in Codex и Open in Antigravity сразу после действий папки', () => {
  const row = claudeRow({ live: true, pid: 42, agentUpdated: 1, agentSeen: true });
  assert.deepStrictEqual(ids(row), ['show', 'codex-new', 'agy-new', 'unread', 'snooze', 'attach', 'new', 'terminal', 'comment', 'close', 'info']);
  // Своя машина: ровно прежний список, без нового пункта.
  // Своей строке пункт редактора даёт местный путь — это прежнее поведение.
  assert.deepStrictEqual(ids({ ...row, source: 'local' }), ['show', 'editor', 'unread', 'snooze', 'attach', 'new', 'terminal', 'comment', 'info']);
});

test('Claude: метки вендора в строке нет, глиф Claude Desktop на месте', () => {
  assert.strictEqual(Glyph.vendorNameHtml(claudeRow({ entrypoint: 'claude-desktop' })), '');
});

// --- Mark seen / Mark unread (решение Стаса 14.12.2026) ---

test('Mark seen / Mark unread: строка codex получает пункты от времени журнала', () => {
  const markIds = (row) => availableActions(row).map(a => a.id).filter(id => id === 'seen' || id === 'unread');
  const build = ({ agent, seen = {}, unread = {} }) => {
    const sess = { id: 'sid-codex', cwd: '/p', title: 't', mtime: 400, live: false, kind: 'interactive', vendor: 'codex' };
    if (agent) sess.agent = agent;
    return buildSessionList({ seen, unread, sessions: [sess] })[0];
  };
  const agent = (extra) => ({ state: 'review', updated: 500, source: 'codex', ...extra });

  const cases = [
    // [название, вход, agentUpdated, пункты]
    ['новый ход непросмотрен', { agent: agent() }, 500, ['seen']],
    ['взгляд после хода', { agent: agent(), seen: { 'sid-codex': 500 } }, 500, ['unread']],
    ['новый ход после взгляда', { agent: agent({ updated: 501 }), seen: { 'sid-codex': 500 } }, 501, ['seen']],
    ['явное unread новее взгляда', { agent: agent(), seen: { 'sid-codex': 500 }, unread: { 'sid-codex': 600 } }, 500, ['seen']],
    ['updated 0 — пустая сессия', { agent: agent({ updated: 0 }) }, 0, []],
    ['нет agent — только журнал участников', {}, 0, []],
  ];
  for (const [name, input, updated, items] of cases) {
    const row = build(input);
    assert.strictEqual(row.agentUpdated, updated, name + ': agentUpdated');
    assert.deepStrictEqual(markIds(row), items, name + ': пункты');
  }
});

test('Mark seen: запись из хвоста транскрипта Claude по-прежнему без пунктов', () => {
  const row = buildSessionList({ seen: {}, sessions: [{
    id: 'sid-t', cwd: '/p', title: 't', mtime: 400, live: false, kind: 'interactive',
    agent: { state: 'review', updated: 500, source: 'transcript' },
  }] })[0];
  assert.strictEqual(row.agentUpdated, 0);
  assert.deepStrictEqual(availableActions(row).map(a => a.id).filter(id => id === 'seen' || id === 'unread'), []);
});
