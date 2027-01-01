const { test } = require('node:test');
const assert = require('node:assert');
const {
  q, chooseOpenStrategy, buildOpenCommand, buildAttachCommand, resumeCommand, newSessionCommand, modelProblem,
  newSessionName, terminalCommand, commandParts, LOCAL_SOURCE, pathProblem, takeoverPrefix, killCommand,
} = require('../frontend-src/open-strategy');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ATTACH_42 = `reptyr -T 42 || reptyr "$(pgrep -x -f 'reptyr -T 42' | head -1)"`;

test('команда переклейки собирается только при настоящем pid', () => {
  assert.strictEqual(buildAttachCommand({ pid: 42 }), ATTACH_42);
  assert.strictEqual(buildAttachCommand({ pid: '42' }), ATTACH_42);
  // Без sudo намеренно: он заводит собственный pty, и сессия уехала бы в него.
  assert.ok(!buildAttachCommand({ pid: 42 }).includes('sudo'));
  // Нечисловой pid дал бы `reptyr -T NaN` — команду, которая выглядит
  // рабочей и не работает. Пустая строка честнее: пункт меню просто не
  // появится.
  assert.strictEqual(buildAttachCommand({ pid: 'ой' }), '');
  assert.strictEqual(buildAttachCommand({ pid: 0 }), '');
  assert.strictEqual(buildAttachCommand({ pid: -1 }), '');
  assert.strictEqual(buildAttachCommand({}), '');
  assert.strictEqual(buildAttachCommand(null), '');
});

test('второй перенос целится в первый reptyr, а не в сессию', () => {
  // Проверено на живом хосте 2026-08-05: повторный `-T` по сессии падает с
  // «Unable to find the fd for the pty!», потому что мастер pty уже унесён из
  // sshd первым reptyr. Запасная половина команды тянет самого reptyr.
  const cmd = buildAttachCommand({ pid: 42 });
  const [first, second] = cmd.split(' || ');
  assert.strictEqual(first, 'reptyr -T 42');
  assert.ok(second.startsWith('reptyr "$('), second);
  // Запасная половина не должна быть повторением первой: `-T` там встречается
  // ровно один раз и только внутри шаблона поиска, а сам вызов идёт по pid.
  assert.ok(!/^reptyr\s+-T/.test(second), second);
  assert.strictEqual(second.match(/-T/g).length, 1, second);
  // Шаблон поиска — вся командная строка целиком (-x -f). Без -x подстрока
  // «reptyr -T 42» нашлась бы и в самой этой команде, и в чужих обёртках.
  assert.ok(second.includes("pgrep -x -f 'reptyr -T 42'"), second);
  // Несколько совпадений оборвали бы вызов лишними аргументами.
  assert.ok(second.includes('head -1'), second);
});

test('q закрывает кавычку, а не пропускает её дальше', () => {
  assert.strictEqual(q('/home/user/x'), "'/home/user/x'");
  assert.strictEqual(q("/home/user/it's"), "'/home/user/it'\\''s'");
  assert.strictEqual(q(''), "''");
  assert.strictEqual(q(null), "''");
  assert.strictEqual(q(undefined), "''");
  // Точка с запятой и подстановка внутри кавычек — обычные знаки: ровно ради
  // этого q и стоит перед каждым путём, уезжающим в удалённую команду.
  assert.strictEqual(q('a; rm -rf /'), "'a; rm -rf /'");
  assert.strictEqual(q('$(id)'), "'$(id)'");
});

const OPTS = {
  sshHost: 'user@example-host',
  terminal: { file: 'open', args: ['-na', 'kitty', '--args'] },
};

function row(extra) {
  return Object.assign({
    id: 'aaaa-bbbb', cwd: '/home/user/projects/x',
    live: false, pid: 0, tty: '', tmux: null,
  }, extra || {});
}

test('сессия в tmux открывается присоединением', () => {
  assert.strictEqual(chooseOpenStrategy(row({ live: true, tmux: 'work:2.0' }), { reptyr: true }), 'attach');
});

test('tmux выигрывает у reptyr даже у мёртвой сессии', () => {
  assert.strictEqual(chooseOpenStrategy(row({ live: false, tmux: 'work:2.0' }), { reptyr: true }), 'attach');
});

test('живая сессия вне tmux переносится через reptyr, когда он есть', () => {
  assert.strictEqual(chooseOpenStrategy(row({ live: true, pid: 42 }), { reptyr: true }), 'reptyr');
});

test('без reptyr живая сессия открывается рядом, а не убивается', () => {
  assert.strictEqual(chooseOpenStrategy(row({ live: true, pid: 42 }), { reptyr: false }), 'resume');
  assert.strictEqual(chooseOpenStrategy(row({ live: true, pid: 42 }), {}), 'resume');
});

test('перехват выбирается, только когда его просят явно', () => {
  assert.strictEqual(
    chooseOpenStrategy(row({ live: true, pid: 42 }), { reptyr: false, takeover: true }), 'takeover');
  // reptyr сохраннее перехвата, поэтому выигрывает, когда доступны оба.
  assert.strictEqual(
    chooseOpenStrategy(row({ live: true, pid: 42 }), { reptyr: true, takeover: true }), 'reptyr');
  // Просить перехват у мёртвой сессии бессмысленно: убивать в ней нечего.
  assert.strictEqual(chooseOpenStrategy(row({ live: false }), { takeover: true }), 'resume');
});

test('живая сессия без pid перехватить нечего — идёт resume', () => {
  assert.strictEqual(chooseOpenStrategy(row({ live: true, pid: 0 }), { reptyr: true }), 'resume');
});

test('мёртвая сессия просто возобновляется', () => {
  assert.strictEqual(chooseOpenStrategy(row(), { reptyr: true }), 'resume');
  assert.strictEqual(chooseOpenStrategy(row(), {}), 'resume');
});

const WINDOW = { title: 'ccfzf-picker', desktop: 2, lastSeen: 1000 };

test('открытое окно выигрывает у всех остальных веток', () => {
  // Иначе у сессии с уже открытым терминалом любая ветка заводит вторую копию
  // рядом с первой — ровно то, ради чего трекер и опрашивается.
  const live = row({ live: true, pid: 42, window: WINDOW });
  assert.strictEqual(chooseOpenStrategy(live, { reptyr: true }, { canFocus: true }), 'focus');
  assert.strictEqual(chooseOpenStrategy(live, { takeover: true }, { canFocus: true }), 'focus');
  assert.strictEqual(
    chooseOpenStrategy(row({ tmux: 'work:2.0', window: WINDOW }), {}, { canFocus: true }), 'focus');
});

test('без разрешения фокусировать окно ничего не меняется', () => {
  // canFocus приходит false на маке: окна там на другой машине, и подъём окна
  // отнял бы у Enter открытие терминала, не дав взамен ничего видимого.
  const live = row({ live: true, pid: 42, window: WINDOW });
  assert.strictEqual(chooseOpenStrategy(live, { reptyr: true }, { canFocus: false }), 'reptyr');
  assert.strictEqual(chooseOpenStrategy(live, { reptyr: true }, {}), 'reptyr');
  assert.strictEqual(chooseOpenStrategy(live, { reptyr: true }), 'reptyr');
});

test('без окна разрешение фокусировать ничего не даёт', () => {
  assert.strictEqual(
    chooseOpenStrategy(row({ live: true, pid: 42, window: null }), {}, { canFocus: true }), 'resume');
});

test('у фокуса нет команды терминала', () => {
  // Окно уже открыто, поднимает его трекер по http. Вызывающий обязан развести
  // фокус и остальные ветки до сборки команды — здесь ему возвращается null,
  // и запуск терминала с пустым argv так не случится.
  assert.strictEqual(buildOpenCommand(row({ window: WINDOW }), 'focus', OPTS), null);
});

test('команда attach ведёт в панель tmux', () => {
  const cmd = buildOpenCommand(row({ tmux: 'work:2.0' }), 'attach', OPTS);
  assert.strictEqual(cmd.destructive, false);
  assert.deepStrictEqual(cmd.argv, [
    'open', '-na', 'kitty', '--args',
    'ssh', '-t', 'user@example-host',
    "tmux attach -t 'work:2.0'",
  ]);
});

test('команда reptyr забирает процесс по pid', () => {
  const cmd = buildOpenCommand(row({ live: true, pid: 42 }), 'reptyr', OPTS);
  assert.strictEqual(cmd.destructive, false);
  // exec обязателен: иначе рядом остаётся шелл ssh в той же группе процессов,
  // и следующий перенос этой сессии упрётся в «shares process group».
  assert.strictEqual(cmd.argv[cmd.argv.length - 1], 'exec reptyr -T 42');
});

test('команда resume заходит в каталог сессии через интерактивный шелл', () => {
  const cmd = buildOpenCommand(row(), 'resume', OPTS);
  assert.strictEqual(cmd.destructive, false);
  const remote = cmd.argv[cmd.argv.length - 1];
  // `ssh host cmd` — неинтерактивный шелл, а zsh читает тогда только .zshenv:
  // без -i не отработает ни хук chpwd, ни экспорты из .zshrc, и агент пишет
  // телеметрию без project=. Проверено на живом хосте 2026-08-05.
  assert.ok(remote.startsWith('exec $SHELL -ic '), remote);
  // cd — внутри интерактивного шелла, после чтения rc: иначе rc, который сам
  // куда-то переходит, уводит каталог обратно.
  assert.ok(remote.includes("cd -- '\\''/home/user/projects/x'\\''"), remote);
  assert.ok(remote.includes("claude --resume '\\''aaaa-bbbb'\\''"), remote);
});

test('двойные кавычки в команде запуска не появляются', () => {
  // Внутри двойных кавычек $(…) из чужого пути выполнилось бы шеллом на той
  // стороне. Единственная защита — одинарные, навешенные дважды.
  const cmd = buildOpenCommand(row({ cwd: '/home/user/$(id)' }), 'resume', OPTS);
  const remote = cmd.argv[cmd.argv.length - 1];
  assert.ok(!remote.includes('"'), remote);
  assert.ok(remote.includes('$(id)'), remote);
});

test('перехват помечен необратимым и убивает мягко', () => {
  const cmd = buildOpenCommand(row({ live: true, pid: 42 }), 'takeover', OPTS);
  assert.strictEqual(cmd.destructive, true);
  const remote = cmd.argv[cmd.argv.length - 1];
  assert.ok(remote.startsWith(takeoverPrefix(42) + ' && '), remote);
  const script = Buffer.from(remote.match(/printf %s (\S+) \|/)[1], 'base64').toString('utf8');
  assert.ok(script.startsWith('kill -HUP 42'), script);
  assert.ok(!script.includes('-9'), script);
  // Хвост перехвата — та же команда запуска, что и у resume, а не своя копия.
  assert.ok(remote.endsWith(resumeCommand('/home/user/projects/x', 'aaaa-bbbb')), remote);
});

test('у takeover в команде нет ни ";", ни перевода строки', () => {
  // Windows Terminal режет свою командную строку по `;` на панели до всякого
  // шелла — до этой правки перехват склеивался через `; ` и на Windows
  // разваливался. Цикл ожидания без `;` не записать, поэтому он едет base64-ом.
  const cmd = buildOpenCommand(row({ live: true, pid: 42 }), 'takeover', OPTS);
  for (const a of cmd.argv) {
    assert.ok(!a.includes(';'), a);
    assert.ok(!/[\r\n]/.test(a), a);
  }
  assert.ok(!takeoverPrefix(42).includes(';'));
});

// Цель — внук через фоновый `&`: он переходит к init, и тот его хоронит. Прямой
// ребёнок node после SIGHUP остался бы зомби (execSync держит цикл событий),
// а `kill -0` по зомби отвечает «жив».
function orphan(script) {
  return Number(childProcess.execSync(`sh -c '${script} >/dev/null 2>&1 & echo $!'`).toString().trim());
}

// Скрипт перехвата, разобранный обратно из base64.
function takeoverScript(prefix) {
  return Buffer.from(prefix.match(/printf %s (\S+) \|/)[1], 'base64').toString('utf8');
}

test('продукт ждёт процесс 10 секунд, проверяя раз в полсекунды', () => {
  // Тесты ниже гоняют цикл короче, и сторожем умолчания служит этот: продукт
  // параметров не передаёт, и короче ожидание стать не должно молча.
  const script = takeoverScript(takeoverPrefix(42));
  assert.ok(script.includes('for i in $(seq 20); do kill -0 42 2>/dev/null || break; sleep 0.5; done'), script);
  // Мусор в параметрах — умолчание, а не кусок шелла.
  assert.strictEqual(takeoverPrefix(42, { tries: '2; reboot', step: 'x' }), takeoverPrefix(42));
});

test('takeoverPrefix снимает процесс и пропускает хвост', () => {
  const pid = orphan('exec sleep 60');
  // Шаг мельче продуктового: первая проверка `kill -0` идёт сразу за HUP, и,
  // не успей процесс умереть, цикл уснул бы на полсекунды. Запас по времени
  // тот же — 10 секунд.
  const prefix = takeoverPrefix(pid, { tries: 200, step: 0.05 });
  const out = childProcess.execSync(`sh -c '${prefix} && echo resumed'`).toString();
  assert.strictEqual(out.trim(), 'resumed');
  assert.throws(() => process.kill(pid, 0));
});

test('takeoverPrefix не пускает хвост, пока процесс жив', { timeout: 20000 }, () => {
  // SIGHUP проигнорирован, и после exec игнор остаётся — процесс переживает
  // перехват, а второй процесс на том же транскрипте хуже, чем никакой.
  // Цикл короткий: проверяется проверка после ожидания, а не его длина —
  // длину сторожит тест умолчания выше. С продуктовым циклом тест ждал 10 с.
  const pid = orphan('trap \"\" HUP; exec sleep 60');
  try {
    const prefix = takeoverPrefix(pid, { tries: 2, step: 0.1 });
    const r = childProcess.spawnSync('sh', ['-c', `${prefix} && echo resumed`]);
    assert.notStrictEqual(r.status, 0);
    assert.ok(!r.stdout.toString().includes('resumed'));
    assert.match(r.stderr.toString(), new RegExp(`process ${pid} is still alive`));
  } finally {
    try { process.kill(pid, 'SIGKILL'); } catch (_) { /* уже нет */ }
  }
});

test('кавычки в пути не разрывают команду', () => {
  const cmd = buildOpenCommand(row({ cwd: "/home/user/it's" }), 'resume', OPTS);
  // Путь проходит через q дважды, поэтому и лесенка кавычек двойная: первый q
  // даёт it'\''s, второй экранирует в нём и кавычки, и ничего не делает с
  // бэкслешем — отсюда \'\'' в середине. String.raw, чтобы написанное здесь
  // совпадало с тем, что уедет в ssh, знак в знак.
  assert.ok(cmd.argv[cmd.argv.length - 1].includes(String.raw`it'\''\'\'''\''s`),
    cmd.argv[cmd.argv.length - 1]);
});

test('незнакомая стратегия не даёт команды', () => {
  assert.strictEqual(buildOpenCommand(row(), 'нет такой', OPTS), null);
});

// ── commandParts: одно место, где команда встречается с транспортом ─────────

test('местная команда идёт без ssh, но через интерактивный шелл', () => {
  // Строка команды та же: `exec $SHELL -ic` нужна ровно затем же, зачем и на
  // удалённой машине — поднять интерактивный шелл, чтобы отработал хук chpwd и
  // телеметрия получила имя проекта. Меняется только транспорт.
  const parts = commandParts("exec $SHELL -ic 'cd -- /a && claude'", LOCAL_SOURCE);
  assert.deepStrictEqual(parts, ['/bin/sh', '-c', "exec $SHELL -ic 'cd -- /a && claude'"]);
});

test('удалённая команда по-прежнему уезжает одной строкой в ssh', () => {
  const parts = commandParts('claude --resume x', 'remote-host');
  assert.deepStrictEqual(parts, ['ssh', '-t', 'remote-host', 'claude --resume x']);
});

test('пустая метка источника идёт местной дорогой, а не ssh с пустым хостом', () => {
  // Пустая строка — не ssh-адрес: `ssh -t ''` не работает никогда, и второй
  // адресат для пустой строки взяться неоткуда.
  const parts = commandParts('claude --resume x', '');
  assert.deepStrictEqual(parts, ['/bin/sh', '-c', 'claude --resume x']);
});

test('buildOpenCommand берёт источник у строки, а не у конфига', () => {
  // CONFIG.sshHost перестал быть адресом чего бы то ни было: местная сессия
  // открылась бы на удалённой машине, где её нет вовсе.
  const row = { id: 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76', cwd: '/a', source: LOCAL_SOURCE };
  const out = buildOpenCommand(row, 'resume', {
    sshHost: 'remote-host', terminal: { file: 'kitty', args: ['--hold'] },
  });
  assert.ok(!out.argv.includes('ssh'), `ssh в местной команде: ${JSON.stringify(out.argv)}`);
  assert.deepStrictEqual(out.argv.slice(0, 3), ['kitty', '--hold', '/bin/sh']);
});

test('строка без источника открывается по sshHost — как до этой правки', () => {
  const row = { id: 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76', cwd: '/a' };
  const out = buildOpenCommand(row, 'resume', {
    sshHost: 'remote-host', terminal: { file: 'kitty', args: [] },
  });
  assert.deepStrictEqual(out.argv.slice(0, 4), ['kitty', 'ssh', '-t', 'remote-host']);
});

test('строка без источника и без sshHost — местный запуск, а не ssh с пустым хостом', () => {
  // Тот самый обход: localSource включён, sshHost пуст, у строки source не
  // проставлен (просьба проектного хоткея). До правки это давало
  // ['ssh', '-t', '', remote] — гарантированно неработающую команду,
  // о которой пикер никогда не узнаёт.
  const row = { id: 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76', cwd: '/a' };
  const out = buildOpenCommand(row, 'resume', {
    sshHost: '', terminal: { file: 'kitty', args: [] },
  });
  assert.ok(!out.argv.includes('ssh'), `ssh при пустом sshHost и localSource: ${JSON.stringify(out.argv)}`);
});

// ── terminalArgv: одно место, где команда встречается с терминалом ──────────
//
// Мина, ради которой это заведено, уже сработала: `newSession` в
// `sessions.html` собирал argv руками — `[file, ...args, 'ssh', …]`, — то есть
// про подстановку не знал вовсе. У iTerm2 это значило окно, в которое
// печатается литеральный `{command}`, а `ssh` с аргументами уезжает osascript
// в никуда. Живьём поймано 2026-08-15. Второй сборки argv быть не должно.

const { terminalArgv, toBase64 } = require('../frontend-src/open-strategy');
const PARTS = ['ssh', '-t', 'host-a', "exec $SHELL -ic 'cd -- x'"];

test('терминал без подстановки получает команду хвостом argv', () => {
  assert.deepStrictEqual(terminalArgv({ file: 'kitty', args: ['--hold'] }, PARTS, {}),
    ['kitty', '--hold', ...PARTS]);
});

test('терминалу с {command} команда приезжает одной строкой', () => {
  const argv = terminalArgv({ file: 'x', args: ['-e', 'run "{command}"'] }, PARTS, {});
  assert.strictEqual(argv.length, 3);
  assert.ok(!argv[2].includes('{command}'), argv[2]);
  assert.ok(argv[2].includes('ssh'), argv[2]);
});

test('терминалу с помощником не достаётся ни одной кавычки', () => {
  // Ради этого помощник и заведён: токенизатор iTerm2 обрабатывает `\` внутри
  // одинарных кавычек, поэтому команду ему отдавать нельзя вовсе. Отдаётся
  // путь помощника и base64 — а в алфавите base64 нет ни кавычки, ни слэша
  // наружу, ни пробела, так что делить тут нечего и портить нечего.
  const term = { file: 'osascript', args: ['-e', 'run command "{helper} {commandBase64}"'] };
  const argv = terminalArgv(term, PARTS, { helperPath: '/home/user/.config/x/open.sh' });
  const script = argv[2];
  assert.ok(!script.includes('{helper}') && !script.includes('{commandBase64}'), script);
  // Внутри кавычек AppleScript — ровно два токена, и оба безопасны.
  const inside = script.slice(script.indexOf('"') + 1, script.lastIndexOf('"'));
  assert.deepStrictEqual(inside.split(' ').length, 2, inside);
  const [path, blob] = inside.split(' ');
  assert.strictEqual(path, '/home/user/.config/x/open.sh');
  assert.match(blob, /^[A-Za-z0-9+/]+={0,2}$/, blob);
});

test('base64 разворачивается обратно в ту же команду', () => {
  // Круг замыкается на той стороне: помощник декодирует и отдаёт шеллу.
  const term = { file: 'osascript', args: ['{helper} {commandBase64}'] };
  const blob = terminalArgv(term, PARTS, { helperPath: '/h' })[1].split(' ')[1];
  assert.strictEqual(Buffer.from(blob, 'base64').toString('utf8'),
    PARTS.map(p => `'${p.replace(/'/g, "'\\''")}'`).join(' '));
});

test('не-ASCII в пути переживает base64', () => {
  // Каталог с кириллицей — обычное дело, а btoa на таком падает: кодировать
  // надо байты UTF-8, а не символы.
  const term = { file: 'x', args: ['{helper} {commandBase64}'] };
  const parts = ['ssh', '-t', 'h', 'cd -- /home/user/проекты/тест'];
  const blob = terminalArgv(term, parts, { helperPath: '/h' })[1].split(' ')[1];
  assert.ok(Buffer.from(blob, 'base64').toString('utf8').includes('проекты/тест'));
});

test('без пути помощника команда не собирается', () => {
  // Молча уехать нельзя: пустой путь дал бы токен-пустышку, iTerm2 запустил бы
  // base64 как программу, и окно закрылось бы — тот самый симптом, с которого
  // всё началось.
  const term = { file: 'x', args: ['{helper} {commandBase64}'] };
  assert.strictEqual(terminalArgv(term, PARTS, {}), null);
  assert.strictEqual(terminalArgv(term, PARTS, { helperPath: '' }), null);
});

test('toBase64 не тащит переносов строк', () => {
  // Перенос внутри токена разорвал бы его на два, и второй уехал бы отдельным
  // аргументом. У длинной команды это не гипотеза: base64 в утилитах переносит
  // по 76 знаков.
  const blob = toBase64('x'.repeat(400));
  assert.ok(!blob.includes('\n'), blob);
});

test('новая сессия называется по каталогу проекта', () => {
  // Имя не для красоты: по нему оконный трекер находит сессию в заголовке
  // окна, не дожидаясь /rename. Форма взята у ccfzf.
  assert.strictEqual(
    newSessionCommand('/home/user/projects/ccfzf'),
    `exec $SHELL -ic 'cd -- '\\''/home/user/projects/ccfzf'\\'' && claude -n '\\''ccfzf'\\'''`,
  );
});

test('имя новой сессии берётся у последнего сегмента пути', () => {
  const withSlash = newSessionCommand('/home/user/projects/ccfzf/');
  assert.match(withSlash, /claude -n '\\''ccfzf'\\''/);
});

test('кавычка в имени каталога не разваливает команду', () => {
  // Единственный барьер между придуманным человеком путём и чужим шеллом — q.
  const cmd = newSessionCommand("/home/user/pro'ject");
  assert.match(cmd, /claude -n /);
});

test('точка с запятой в пути — отказ, а не команда', () => {
  // Проверка гоняется на пути, в котором `;` действительно есть: для шелла он
  // безопасен (q отработала), но Windows Terminal режет по нему свою
  // командную строку на панели ещё до всякого шелла. Вызывающий на пустую
  // строку показывает отказ — молча открыть сессию в чужом каталоге хуже.
  assert.strictEqual(newSessionCommand('/home/user/a;b'), '');
  assert.strictEqual(newSessionCommand('/home/user/a;b/'), '');
  assert.strictEqual(newSessionCommand(';'), '');
  // Соседний путь по-прежнему собирается, и `;` в готовой команде не заводится.
  const ok = newSessionCommand('/home/user/projects/ccfzf');
  assert.ok(ok && !ok.includes(';'), ok);
});

test('resume: точка с запятой в пути — отказ, как и у новой сессии', () => {
  // Тот же Windows Terminal, тот же разрез на панели до всякого шелла: вход
  // другой (Enter на сессии из такого каталога), случай тот же.
  assert.strictEqual(resumeCommand('/home/user/a;b', 'aaaa-bbbb'), '');
  assert.strictEqual(resumeCommand(';', 'aaaa-bbbb'), '');
  const ok = resumeCommand('/home/user/projects/x', 'aaaa-bbbb');
  assert.ok(ok && !ok.includes(';'), ok);
});

test('открытие сессии из каталога с `;` не собирает команду — ни resume, ни takeover', () => {
  // null, а не команда с пустым хвостом: у resume это был бы пустой запуск,
  // а у takeover хуже — процесс получил бы SIGHUP, и подхватить сессию было
  // бы нечем.
  const opts = { sshHost: 'build-host', terminal: { file: 'kitty', args: [] } };
  const r = row({ cwd: '/home/user/a;b', live: true, pid: 4242 });
  assert.strictEqual(buildOpenCommand(r, 'resume', opts), null);
  assert.strictEqual(buildOpenCommand(r, 'takeover', opts), null);
});

test('местная строка на Windows с `;` в пути открывается: каталог ставит запуск, не командная строка', () => {
  // Отказ — про путь внутри командной строки терминала. У местной строки на
  // Windows каталога там нет вовсе (`spawn_detached` с `cwd`), и резать нечего.
  const r = { kind: 'interactive', id: 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76',
              cwd: '<drive>:\\projects\\a;b', source: 'local' };
  const got = buildOpenCommand(r, 'resume', { terminal: { file: 'wt.exe', args: [] }, os: 'windows' });
  assert.deepStrictEqual(got.argv, ['wt.exe', 'claude', '--resume', r.id]);
  assert.strictEqual(got.cwd, r.cwd);
});

test('pathProblem называет отказ по `;` одной строкой на всех вызывающих', () => {
  assert.match(pathProblem('/home/user/a;b'), /The path contains ";"/);
  assert.match(pathProblem('/home/user/a;b'), /\/home\/user\/a;b/);
  assert.strictEqual(pathProblem('/home/user/projects/x'), '');
  assert.strictEqual(pathProblem(''), '');
});

test('Enter на сессии из каталога с `;` говорит человеку, а не молчит', () => {
  // openSession живёт в sessions.html и из тестов не исполняется; сверяется,
  // что ветка пустой команды спрашивает pathProblem — иначе buildOpenCommand
  // отказал бы, а человек увидел бы Enter, не сделавший ничего.
  const html = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const body = html.slice(html.indexOf('async function openSession('));
  const branch = body.slice(body.indexOf('if (!cmd) {'), body.indexOf('if (cmd.destructive &&'));
  assert.match(branch, /OpenStrategy\.pathProblem\(row\.cwd\)/, branch);
});

test('свободное имя остаётся без суффикса', () => {
  const cmd = newSessionCommand('/home/user/projects/api', ['другая']);
  assert.match(cmd, /claude -n '\\''api'\\''/);
});

test('модель встаёт после имени, каждая кавычка дважды — как у имени', () => {
  assert.match(newSessionCommand('/p/api', [], '', 'sonnet'), /claude -n '\\''api'\\'' --model '\\''sonnet'\\''/);
  const cmd = newSessionCommand('/p/api', [], '', 'claude-sonnet-5-5');
  assert.ok(!cmd.includes(';'), cmd);
});

test('без модели команда прежняя, слово в слово', () => {
  assert.strictEqual(newSessionCommand('/p/api', [], '', ''), newSessionCommand('/p/api', []));
  assert.strictEqual(newSessionCommand('/p/api', [], '', '  '), newSessionCommand('/p/api', []));
});

test('модель идёт перед хвостом промпта и вместе с ним', () => {
  const cmd = newSessionCommand('/p/api', [], 'hi', 'sonnet');
  assert.match(cmd, /--model '\\''sonnet'\\'' -- "\$\(printf %s /, cmd);
});

test('негодная модель — отказ всей команды, а не сессия на модели по умолчанию', () => {
  for (const bad of ['sonnet; rm', '$(x)', "a'b", '--resume', 'a b', 'sonnet[1m]']) {
    assert.strictEqual(newSessionCommand('/p/api', [], '', bad), '', bad);
    assert.notStrictEqual(modelProblem(bad), '', bad);
  }
  assert.strictEqual(modelProblem('sonnet'), '');
  assert.strictEqual(modelProblem(''), '');
});

test('без списка занятых поведение прежнее', () => {
  // Аргумент необязателен: вызов без него не должен ломаться — так зовут из
  // тестов соседних функций и из старого кода.
  assert.match(newSessionCommand('/home/user/projects/api'), /claude -n '\\''api'\\''/);
});

test('newSessionName отдаёт то же имя, что попадает в команду', () => {
  // Имя нужно вызывающему отдельно: он помнит выданные имена, чтобы два ^N
  // подряд не дали тёзок. Разойтись этим двум нельзя.
  const taken = ['api'];
  const name = newSessionName('/home/user/projects/api', taken);
  assert.strictEqual(name, 'api-2');
  assert.ok(newSessionCommand('/home/user/projects/api', taken).includes(`-n '\\''${name}'\\'''`));
});

test('путь с точкой с запятой отказывает и по имени тоже', () => {
  // Отказ остаётся первым: Windows Terminal порежет такую команду на панели
  // ещё до шелла, и никакое имя этого не спасает.
  assert.strictEqual(newSessionCommand('/home/user/a;b', ['a;b']), '');
  assert.strictEqual(newSessionName('/home/user/a;b', []), '');
});

test('строка внутри zellij открывается присоединением, а не вторым процессом', () => {
  const row = { id: 'a', live: true, pid: 42, zellij: 'obsidian-agent-base' };
  assert.strictEqual(chooseOpenStrategy(row, { reptyr: true }, {}), 'attach');
  const cmd = buildOpenCommand(row, 'attach', { sshHost: 'user@example-host', terminal: { file: 'wt', args: [] } });
  assert.ok(cmd.argv.includes("zellij attach 'obsidian-agent-base'"), cmd.argv);
  assert.strictEqual(cmd.destructive, false);
});

test('при обоих мультиплексорах выигрывает tmux', () => {
  // Порядок веток — по убыванию сохранности, и между двумя одинаково
  // сохранными решает то, что было раньше: менять привычное поведение
  // tmux-строк эта правка не должна.
  const row = { id: 'a', live: true, tmux: 'main:0.1', zellij: 'home' };
  const cmd = buildOpenCommand(row, 'attach', { sshHost: 'user@example-host', terminal: { file: 'wt', args: [] } });
  assert.ok(cmd.argv.includes("tmux attach -t 'main:0.1'"), cmd.argv);
});

test('строка зелийной сессии присоединяется своим же именем', () => {
  // У строки kind: 'zellij' нет ни pid, ни живой сессии — только имя, и его
  // хватает: поле одно и то же, ветка одна и та же.
  const row = { id: 'zellij:home', kind: 'zellij', zellij: 'home' };
  assert.strictEqual(chooseOpenStrategy(row, {}, {}), 'attach');
  const cmd = buildOpenCommand(row, 'attach', { sshHost: 'user@example-host', terminal: { file: 'wt', args: [] } });
  assert.ok(cmd.argv.includes("zellij attach 'home'"), cmd.argv);
});

test('терминал в каталоге открывается тем же интерактивным шеллом', () => {
  // Через `inDir`, как и запуск агента: без него не отработает хук `chpwd`,
  // ставящий `project=` в OTEL_RESOURCE_ATTRIBUTES, и окно окажется в
  // каталоге, но без окружения, которое человек в нём ждёт.
  assert.strictEqual(
    terminalCommand('/home/user/projects/ccfzf'),
    `exec $SHELL -ic 'cd -- '\\''/home/user/projects/ccfzf'\\'' && exec $SHELL -i'`,
  );
  // Хвостовая косая пути не меняет: каталог тот же самый.
  assert.strictEqual(
    terminalCommand('/home/user/projects/ccfzf/'),
    terminalCommand('/home/user/projects/ccfzf'),
  );
});

test('шелл в каталоге переживает конец команды, а не закрывается с ней', () => {
  // `exec $SHELL -i` в хвосте — то же, ради чего у kitty стоит `--hold`:
  // без него шелл, поднятый `-c`, кончится вместе с `cd`, и окно закроется
  // мгновенно. Флага такого есть не у всех терминалов, поэтому платит команда.
  assert.match(terminalCommand('/p'), /&& exec \$SHELL -i'$/);
});

test('терминал без каталога и с `;` в пути — отказ, а не команда', () => {
  // Тот же барьер, что у новой сессии: Windows Terminal режет свою командную
  // строку по `;` до всякого шелла, и кавычки ему не указ. Пустой путь — не
  // ошибка вызывающего, а строка без каталога: пункта у неё быть не должно, но
  // молчаливой команды в никуда — тем более.
  assert.strictEqual(terminalCommand('/home/user/pro;ject'), '');
  assert.strictEqual(terminalCommand(''), '');
  assert.strictEqual(terminalCommand(null), '');
});

test('страница не собирает argv терминала мимо terminalArgv', () => {
  // Мина сработавшая: `newSession` складывал argv у себя,
  // `[CONFIG.terminal.file, ...CONFIG.terminal.args, 'ssh', …]`, и про
  // подстановку не знал вовсе — у iTerm2 это давало окно с литеральным
  // `{command}`, а ssh уезжал osascript в никуда. Ловится текстом страницы:
  // поведением это не поймать, argv тут собирается верным для kitty и молча
  // неверным для того единственного терминала, который подстановкой живёт.
  const fs = require('node:fs');
  const path = require('node:path');
  const page = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const byHand = page.match(/terminal\.file,\s*\.\.\.[A-Za-z_$][\w$]*\.terminal\.args/g) || [];
  assert.deepStrictEqual(byHand, [], 'argv терминала снова собирается на месте');
  // И обратное: каждая дорога открытия обязана звать общую сборку.
  // Счёт вызовов по всему файлу не годится: дорога, собравшая argv руками,
  // осталась бы незамеченной, пока terminalArgv зовёт хоть одна соседняя.
  // «Open in Codex» без менеджера идёт через openTerminalHere (своей сборки
  // argv у него нет), поэтому отдельно не перечислен.
  for (const name of ['newSession', 'openTerminalHere']) {
    const fn = page.match(new RegExp(`\\n {2}async function ${name}\\([\\s\\S]*?\\n {2}\\}\\n`));
    assert.ok(fn, `${name} не найдена в sessions.html — тест сторожит не то`);
    assert.ok(fn[0].includes('OpenStrategy.terminalArgv('), `${name} собирает argv терминала мимо terminalArgv`);
  }
});

test('страница не собирает ssh-хвост мимо commandParts', () => {
  // Поведением такое не поймать: argv тут собирается верным для удалённых
  // строк и молча неверным для местных — то есть ровно та же мина, что
  // взорвалась на `newSession` и iTerm2.
  const fs = require('node:fs');
  const path = require('node:path');
  const page = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
  const hits = page.match(/'ssh',\s*'-t'/g) || [];
  assert.deepStrictEqual(hits, [], 'ssh-хвост собран на странице, а не в commandParts');
});

// ── Windows: у местной строки шелла нет ────────────────────────────────────

test('местная строка на Windows открывается без шелла', () => {
  // `/bin/sh` там нет вовсе, а `$SHELL -ic` существует ради интерактивного
  // rc, которого там тоже нет. Каталог ставит не команда, а сам запуск.
  const r = { kind: 'interactive', id: 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76',
              cwd: '<drive>:\\projects\\some-project', source: 'local' };
  const got = buildOpenCommand(r, 'resume', {
    terminal: { file: 'wt.exe', args: [] }, os: 'windows',
  });
  assert.deepStrictEqual(got.argv, ['wt.exe', 'claude', '--resume', r.id]);
  assert.strictEqual(got.cwd, '<drive>:\\projects\\some-project');
  assert.ok(!JSON.stringify(got.argv).includes('/bin/sh'));
  assert.ok(!JSON.stringify(got.argv).includes('$SHELL'));
});

test('местная строка на маке и Linux открывается как раньше', () => {
  const r = { kind: 'interactive', id: 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76',
              cwd: '/home/user/x', source: 'local' };
  const got = buildOpenCommand(r, 'resume', {
    terminal: { file: 'kitty', args: [] }, os: 'macos',
  });
  assert.strictEqual(got.cwd, undefined);
  assert.ok(JSON.stringify(got.argv).includes('/bin/sh'));
});

test('строка с чужой машины на Windows по-прежнему едет через ssh', () => {
  const r = { kind: 'interactive', id: 'b5a54ce3-a022-4c9a-aa91-e306d75bdc76',
              cwd: '/home/user/x', source: 'build-host' };
  const got = buildOpenCommand(r, 'resume', {
    terminal: { file: 'wt.exe', args: [] }, os: 'windows',
  });
  assert.ok(got.argv.includes('ssh'), got.argv.join(' '));
  assert.strictEqual(got.cwd, undefined);
});

// ─── Новая сессия с первым промптом (`/p <проект> <промпт>`) ─────────────
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const { promptProblem, PROMPT_MAX_BYTES } = require('../frontend-src/open-strategy');

// Всё, на чём ломается командная строка: обе кавычки, `;` (панели Windows
// Terminal), `$` и подстановки, перевод строки, кириллица.
const NASTY = `fix "it" now; don't $HOME \`id\` $(echo x)\nвторая строка — ёж`;

test('промпт уезжает base64-ом: ни `;`, ни перевода строки в команде', () => {
  const cmd = newSessionCommand('/home/user/projects/api', [], NASTY);
  assert.ok(!cmd.includes(';'), cmd);
  assert.ok(!cmd.includes('\n'), cmd);
  assert.ok(!cmd.includes('ёж'), cmd);
  assert.match(cmd, /claude -n '\\''api'\\'' -- "\$\(printf %s [A-Za-z0-9+/=]+ \| base64 --decode\)"/);
});

test('без промпта команда прежняя, слово в слово', () => {
  assert.strictEqual(
    newSessionCommand('/home/user/projects/api', [], ''),
    newSessionCommand('/home/user/projects/api', []),
  );
  assert.strictEqual(
    newSessionCommand('/home/user/projects/api', [], '   '),
    newSessionCommand('/home/user/projects/api', []),
  );
});

test('предел промпта назван, а не обрезан молча', () => {
  assert.strictEqual(promptProblem('hi'), '');
  assert.strictEqual(promptProblem('ж'.repeat(PROMPT_MAX_BYTES / 2)), '');
  const problem = promptProblem('ж'.repeat(PROMPT_MAX_BYTES / 2 + 1));
  assert.match(problem, new RegExp(String(PROMPT_MAX_BYTES)));
  // Длинный промпт — отказ всей команды, а не сессия с обрезком.
  assert.strictEqual(newSessionCommand('/p/api', [], 'x'.repeat(PROMPT_MAX_BYTES + 1)), '');
});

test('промпт доезжает до claude целиком: оба шелла настоящие, claude подставной',
  { skip: process.platform === 'win32' }, (t) => {
    // Местная дорога: `/bin/sh -c <команда>` (commandParts без ssh), внутри —
    // `$SHELL -ic`. На ssh-дороге первый шелл — чужой, но разбирает он ту же
    // строку тем же POSIX-правилом.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picker-prompt-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    const out = path.join(dir, 'argv');
    fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nfor a; do printf '%s\\0' "$a"; done > "$OUT"\n`);
    fs.chmodSync(path.join(bin, 'claude'), 0o755);
    const cwd = path.join(dir, "про'ект");
    fs.mkdirSync(cwd);
    const [file, ...args] = commandParts(newSessionCommand(cwd, [], NASTY), LOCAL_SOURCE);
    const res = spawnSync(file, args, {
      env: { PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh', OUT: out, HOME: dir },
      encoding: 'utf8',
    });
    assert.strictEqual(res.status, 0, res.stderr);
    const argv = fs.readFileSync(out, 'utf8').split('\0').slice(0, -1);
    assert.deepStrictEqual(argv, ['-n', "про'ект", '--', NASTY]);
  });

test('команда с промптом проходит подстановку `{command}` (iTerm2)', () => {
  // iTerm2 берёт команду одной строкой внутри двойных кавычек AppleScript, и
  // команда с промптом обязана пройти эту подстановку, как проходит обычная.
  // `{helper}` берёт команду целиком base64-ом и знаков не разбирает вовсе.
  const remote = newSessionCommand('/p/api', [], NASTY);
  const parts = commandParts(remote, 'host');
  const viaCommand = terminalArgv({ file: 'osascript', args: ['-e', 'write text "{command}"'] }, parts);
  assert.ok(viaCommand && viaCommand.join(' ').includes('base64 --decode'), String(viaCommand));
});

test('altModel: запасная вместо альтернативной, совпавшей с основной', () => {
  // Таблица общая с Rust (`project_hotkeys.rs`).
  for (const c of require('./fixtures/alt-model.json')) {
    assert.strictEqual(require('../frontend-src/open-strategy.js').altModel(c.alt, c.backup, c.default), c.want, JSON.stringify(c));
  }
  // Ответа ещё не было или в нём не строка.
  for (const d of [undefined, null, 7]) {
    assert.strictEqual(require('../frontend-src/open-strategy.js').altModel('opus', 'sonnet', d), 'opus', String(d));
  }
});

test('killCommand — только SIGHUP: без терминала и resume', () => {
  const row = { id: 'a', pid: 4242, source: 'remote-host' };
  const [file, host, remote, ...rest] = killCommand(row);
  assert.deepStrictEqual([file, host, rest], ['ssh', 'remote-host', []]);
  assert.strictEqual(remote, takeoverPrefix(4242));
  assert.deepStrictEqual(killCommand({ pid: 1 }, { sshHost: 'h' }).slice(0, 2), ['ssh', 'h']);
  assert.deepStrictEqual(killCommand({ pid: 1, source: 'local' }).slice(0, 2), ['/bin/sh', '-c']);
});

// Сторож: Enter на `lost` поднимает старое окно, как у всякой строки с окном.
// Без права поднять окно codex и agy не получают `none`: процесса нет, и
// продолжение второго не поднимет.
test('Enter на lost: focus, а без подъёма окна — resume', () => {
  for (const vendor of [undefined, 'codex', 'agy']) {
    const lost = row({ vendor, live: true, pid: 0, lost: true, window: { host: 'w' } });
    assert.strictEqual(chooseOpenStrategy(lost, { takeover: true }, { canFocus: true }), 'focus', vendor);
    assert.strictEqual(chooseOpenStrategy(lost, { takeover: true }, { canFocus: false }), 'resume', vendor);
  }
});
