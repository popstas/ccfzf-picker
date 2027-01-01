(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OpenStrategy = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // globalThis, а не `root`: тот виден только внешней функции шима, а внутрь
  // factory не передаётся.
  const nameApi = typeof module === 'object' && module.exports
    ? require('./session-name')
    : globalThis.SessionName;
  // Что вендору можно, решает его запись в таблице (vendors.js): она стоит
  // раньше всех и в sessions.html, и в prepare-frontend.js.
  const { vendorOf } = typeof module === 'object' && module.exports
    ? require('./vendors')
    : globalThis.Vendors;

  /** Одинарные кавычки в POSIX-строке: закрыть, экранировать, открыть заново. */
  function q(s) {
    return `'${String(s == null ? '' : s).replace(/'/g, `'\\''`)}'`;
  }

  /**
   * Место команды в аргументах терминала.
   *
   * Обычно команда едет хвостом argv, и это самый безопасный способ: элементы
   * уходят аргументами процесса, кавычить нечего. Но так её берут не все.
   * kitty исполняет хвост argv как есть, Ghostty хочет её после `-e` — этим
   * двоим хватает обычного пути; а iTerm2 в argv команду не принимает вовсе,
   * `open -a iTerm` аргументы до программы не доносит. Единственная дорога к
   * нему — AppleScript, и там команда обязана быть **одной строкой** внутри
   * двойных кавычек.
   *
   * Отсюда подстановка: аргумент, содержащий `{command}`, получает всю
   * команду одной строкой. Приём тот же, что у `{localPath}` в настроенных
   * человеком действиях, — и назван так же, чтобы второй способ не заводить.
   *
   * Подставляемое рассчитано на место внутри **двойных** кавычек: так стоит
   * `{command}` в единственном пресете, который его использует.
   */
  const COMMAND_PLACEHOLDER = '{command}';

  /**
   * Подстановки для терминала, которому нельзя отдать ни одной кавычки.
   *
   * `{command}` выше держится на том, что чужой разборщик поймёт POSIX-кавычки
   * так же, как их понимает sh. iTerm2 их так не понимает: его токенизатор
   * обрабатывает `\` и внутри одинарных кавычек, и идиома `'\''` у него
   * рассыпается (замер 2026-08-15 — см. правило про iTerm2 в CLAUDE.md).
   * Чинится это не подбором экранирования, а тем, что кавычек в строке не
   * остаётся вовсе: терминал получает путь помощника и base64 команды, а
   * разворачивает и кавычит уже настоящий шелл.
   *
   * В алфавите base64 нет ни кавычки, ни пробела, ни обратного слэша, поэтому
   * делить такой токен не на чем — что бы ни лежало в команде.
   */
  const HELPER_PLACEHOLDER = '{helper}';
  const COMMAND_B64_PLACEHOLDER = '{commandBase64}';

  // Метка местного источника — та же строка, что в Rust (`LOCAL_LABEL`).
  const LOCAL_SOURCE = 'local';

  /**
   * Хвост argv до терминала: чем доставить команду до шелла.
   *
   * Две дороги, и они не сводятся друг к другу. Через ssh уезжает одна строка,
   * которую заново разбирает чужой шелл, — правило `q` действует ровно здесь.
   * Местный запуск шелла не поднимает вовсе, поэтому строка отдаётся `sh -c`:
   * сама команда (`exec $SHELL -ic 'cd -- … && …'`) не меняется — она нужна
   * затем же, зачем и на той стороне, чтобы отработал хук `chpwd`.
   *
   * Пустая метка идёт той же местной дорогой, а не ssh с пустым хостом:
   * `ssh -t ''` не работает никогда, и второй адресат для пустой строки
   * взяться неоткуда. Не названо ни source у строки, ни sshHost в конфиге —
   * значит машина одна, эта самая, а список источников вообще не пуст лишь
   * потому, что включён localSource.
   */
  function commandParts(remote, source) {
    const label = String(source || '').trim();
    if (!label || label === LOCAL_SOURCE) return ['/bin/sh', '-c', remote];
    return ['ssh', '-t', label, remote];
  }

  /**
   * Строка — в base64, байтами UTF-8 и одной строкой.
   *
   * `btoa` берёт только знаки до 255, а каталог с кириллицей — обычное дело:
   * кодировать надо байты, а не символы. Переносов быть не должно тем более —
   * перенос разорвал бы токен надвое, и хвост уехал бы отдельным аргументом.
   */
  function toBase64(s) {
    const text = String(s == null ? '' : s);
    if (typeof Buffer === 'function') return Buffer.from(text, 'utf8').toString('base64');
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  /** Элементы argv — в одну строку для `sh -c`. */
  function joinCommand(parts) {
    return parts.map(q).join(' ');
  }

  /**
   * Строка — внутрь двойных кавычек: экранируются обратный слэш и кавычка.
   *
   * Слэш первым, иначе он удвоил бы слэши, добавленные следом за кавычками.
   */
  function quoteForDoubleQuoted(s) {
    return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  /**
   * Чем открывать сессию.
   *
   * Порядок ветвей — по убыванию сохранности: tmux ничего не трогает, reptyr
   * переносит живой процесс, перехват его убивает. tmux проверяется первым и у
   * мёртвой сессии тоже: если панель существует, зайти в неё лучше, чем
   * поднимать процесс заново.
   *
   * `resume` стоит последним и ловит в том числе живую сессию — то есть
   * поднимает второй процесс на том же транскрипте. Раньше на этом месте был
   * перехват, и он оправдывал себя, пока перенос считался рабочим. Проверка
   * 2026-08-05 (см. архив скилла claude-wt) показала, что переносить нечем:
   * держатель pty — sshd, ptrace по нему запрещён. Выбор остался между
   * «убить чужую работу» и «открыть рядом», и владелец проекта выбрал второе.
   * Перехват никуда не делся, но теперь его надо просить явно — `caps.takeover`.
   *
   * Запрет снимается, и на машине с агентами он снят: у `/usr/bin/reptyr` стоят file
   * capabilities `cap_sys_ptrace,cap_dac_read_search=ep` (команда — у
   * `buildAttachCommand`), и `reptyr -T` переносит сироту от sshd без root.
   * Проверено 2026-11-14 стендом: ssh-клиент остановлен SIGSTOP, sshd держит
   * pts, перенос в новый терминал и второй перенос из третьего проходят. Так
   * же в тот день вернули и настоящую сироту после обрыва wifi. Отсюда
   * `caps.reptyr` — включается на машине, где эти права выданы.
   *
   * Только эта функция решает за пикер, а Enter её проходит не всегда: при
   * открытии через менеджер (`chooseEnterAction` → `manager`) выбранная
   * здесь стратегия туда не доезжает, и менеджер зовёт `ccfzf --session <id>`.
   * С ccfzf PR #21 то же решение принимает сам ccfzf: attach для tmux и
   * zellij, `reptyr -T` для сироты, resume для неживой.
   *
   * `focus` стоит выше всех: у сессии, чьё окно уже открыто на этом же экране,
   * любая другая ветка заводит вторую копию рядом с первой. Условий два, и оба
   * обязательны — окно известно оконному трекеру и трекер отвечает на петлевом
   * адресе, то есть окна на той же машине, что и пикер. Проверку адреса делает
   * вызывающий и передаёт готовой (`opts.canFocus`): здесь она была бы вторым
   * разбором url, а разбирать его дважды — верный способ разойтись.
   *
   * Мультиплексоров два, и оба стоят до reptyr по одной причине: присоединение
   * ничего не трогает. Между собой решает не сохранность — она одинаковая, — а
   * то, что tmux-ветка была здесь раньше; менять её поведение эта правка не
   * должна. Одно и то же поле `zellij` обслуживает и строку агента, живущего
   * внутри zellij, и строку самой зелийной сессии: у второй в нём её
   * собственное имя, и разбирать `kind` тут не приходится.
   */
  function chooseOpenStrategy(row, caps, opts) {
    if (!row) return 'resume';
    if (row.window && (opts || {}).canFocus) return 'focus';
    const v = vendorOf(row);
    // Codex и agy (`secondProcess: false`): у живой `none` — окно не здесь
    // или его нет, а продолжение подняло бы второй процесс на той же сессии:
    // `claude-wt agent codex --resume` всегда шлёт промпт. Решение coord
    // 02.12 — ничего не запускать, сказать в статусе. Закрытая продолжается
    // `resume`, а команду ей собирает `resumeCommand` по вендору.
    if (row.live && !v.secondProcess) return 'none';
    // tmux и zellij есть только у Claude: codex и agy обёртка claude-wt
    // открывает своим окном, и полей этих у их строк нет.
    if (v.attach && (row.tmux || row.zellij)) return 'attach';
    // Ни переносить, ни перехватывать нечего без pid: живой сессию мог назвать
    // и эвристический разбор /proc, который процесс так и не нашёл.
    if (row.live && row.pid) {
      if (v.reptyr && (caps || {}).reptyr) return 'reptyr';
      if (v.takeover && (caps || {}).takeover) return 'takeover';
    }
    return 'resume';
  }

  /**
   * Команда, поднимающая агента в каталоге проекта.
   *
   * Через **интерактивный** шелл и с `cd` внутри него — форма взята у ccfzf
   * (`in_dir` там же), и она не про красоту. `ssh host 'cmd'` запускает
   * неинтерактивный шелл, а zsh в этом случае читает только `.zshenv`: хуки и
   * экспорты из `.zshrc` не отрабатывают. Проверено 2026-08-05 на живом хосте:
   *
   *   ssh host "cd '<проект>' && env | grep OTEL"      -> пусто
   *   ssh host '$SHELL -ic "cd -- <проект> && env|…"'   -> project=<имя проекта>
   *
   * То есть агент, поднятый прежней формой, писал телеметрию без имени
   * проекта. `cd` стоит **после** чтения rc намеренно: так отрабатывает хук
   * `chpwd` для выбранного каталога, а rc, который сам куда-то переходит
   * (SSH_STARTDIR и подобное), уже не может увести каталог обратно.
   *
   * Кавычки навешиваются дважды: внутренняя команда собирается через `q`, а
   * потом целиком уходит в `q` ещё раз — её будет разбирать сначала шелл на
   * той стороне ssh, и только потом `$SHELL -ic`. Двойные кавычки вместо этого
   * поставить нельзя: в них `$(…)` из чужого пути выполнилось бы.
   */
  function inDir(cwd, cmd) {
    return `exec $SHELL -ic ${q(`cd -- ${q(cwd)} && ${cmd}`)}`;
  }

  /**
   * Почему каталог не уедет в командной строке терминала — или пустая строка.
   *
   * Одна проверка на всех, кто кладёт путь в эту строку: `resumeCommand`,
   * `newSessionCommand`, `terminalCommand`. Windows Terminal режет свою
   * командную строку по `;` на панели **до** всякого шелла, и `q` тут не
   * спасает. До 22.11.2026 отказ стоял только у новой сессии и терминала, а
   * resume (Enter на сессии из такого каталога) разваливался на панели —
   * случай тот же, вход другой. Текст отказа общий: вызывающие показывают его
   * человеку, а не молчат.
   */
  function pathProblem(cwd) {
    const path = String(cwd == null ? '' : cwd);
    return path.includes(';')
      ? `The path contains ";", there is nothing to open such a directory with: ${path}`
      : '';
  }

  /**
   * Отказ (пустая строка) — на пути с `;`, см. pathProblem.
   *
   * Вендор с `resume: 'ccfzf'` — `ccfzf --session <id> --kiosk`. Как
   * продолжить codex, знает только ccfzf: он находит запись журнала,
   * поднимает `claude-wt agent codex --resume` с флагами прав запуска, а без
   * сохранённых флагов отказывает (решение Стаса 02.12, 4a — иначе codex
   * получил бы права из конфига). Пикер флагов не знает и знать не должен.
   * Через тот же `inDir`: `ccfzf` живёт в `~/bin`, и PATH к нему ставит rc
   * интерактивного шелла.
   */
  function resumeCommand(cwd, id, vendor) {
    if (pathProblem(cwd)) return '';
    if (vendorOf(vendor).resume === 'ccfzf') return inDir(cwd, `ccfzf --session ${q(id)} --kiosk`);
    return inDir(cwd, `claude --resume ${q(id)}`);
  }

  /**
   * Новый агент в каталоге — пункт «Open in …» там, где менеджера нет.
   *
   * Форма — `ccfzf --<id>-new <dir> --kiosk`, та же, что запускает менеджер
   * по просьбе `claude-<id>-new`: имя и права выбирает ccfzf (у codex имя
   * `<dir>-codex`, права из его конфига, решение 3a). Каталог идёт аргументом
   * и ещё раз в `cd` — ccfzf проверяет его сам. Отказ (пустая строка) —
   * пустой путь и путь с `;`, тем же `pathProblem`, что у соседей.
   */
  function vendorNewCommand(vendor, cwd) {
    const path = String(cwd == null ? '' : cwd).replace(/\/+$/, '');
    if (!path || pathProblem(path)) return '';
    return inDir(path, `ccfzf --${vendorOf(vendor).id}-new ${q(path)} --kiosk`);
  }

  /**
   * Просто шелл в каталоге строки — без агента.
   *
   * Через ту же `inDir`, что и все остальные запуски: пункт «Open terminal»
   * ведёт человека туда, где он продолжит руками, и хук `chpwd` там нужен
   * ровно затем же — иначе всё, что он ставит в окружение (`project=` в
   * `OTEL_RESOURCE_ATTRIBUTES`), в этом окне не появится.
   *
   * Хвост `exec $SHELL -i` обязателен: без него шелл, поднятый `-c`, кончится
   * вместе с `cd`, и окно закроется мгновенно. Тот же случай, ради которого у
   * kitty стоит `--hold`, только здесь это делает сама команда — она одна на
   * все терминалы, а флага такого есть не у всех.
   *
   * Отказ (пустая строка) — на пустом пути и на пути с `;`: правило то же, что
   * у `newSessionCommand`, и причина та же — Windows Terminal режет свою
   * командную строку по `;` до всякого шелла, и кавычки ему не указ.
   */
  function terminalCommand(cwd) {
    const path = String(cwd == null ? '' : cwd).replace(/\/+$/, '');
    if (!path || pathProblem(path)) return '';
    return inDir(path, 'exec $SHELL -i');
  }

  /**
   * Поднять в каталоге нового агента, названного по каталогу.
   *
   * Имя ставится сразу, а не оставляется на `/rename`: по заголовку окна
   * оконный трекер привязывает сессию к слоту, и безымянная в его индексе не
   * находится вовсе. Форма взята у ccfzf — там `claude -n $(basename "$dir")`
   * ровно по этой причине.
   *
   * Через inDir, как и resume: `ssh host cmd` даёт неинтерактивный шелл, zsh
   * читает только `.zshenv`, и хук `chpwd` не ставит `project=` в
   * OTEL_RESOURCE_ATTRIBUTES — телеметрия уходит без имени проекта.
   *
   * Путь с `;` — отказ, пустая строка. Для шелла такой путь безопасен, `q`
   * отрабатывает; но команда идёт через Windows Terminal, а тот разбирает свою
   * командную строку **до** всякого шелла и режет её по `;` на панели —
   * кавычки ему не указ. Путь с `;` в Linux легален, а каталоги приезжают из
   * закладок человека, так что случай не выдуманный. Вычистить знак нельзя:
   * получилась бы сессия в чужом каталоге, и молча. Вызывающий на пустую
   * строку показывает отказ — как и при незаданном ssh-хосте.
   *
   * Тёзки различаются суффиксом: имя занятой живой сессии получает `-2`,
   * следующее `-3`. Занятые приходят аргументом — знать, что сейчас живо,
   * может только вызывающий.
   */
  function newSessionName(cwd, taken) {
    const path = String(cwd == null ? '' : cwd).replace(/\/+$/, '');
    if (pathProblem(path)) return '';
    const base = path.split('/').pop() || path;
    return nameApi.uniqueSessionName(base, taken);
  }

  /**
   * Предел первого промпта в байтах UTF-8.
   *
   * Промпт едет в командной строке терминала base64-ом (треть сверху), а у
   * Windows на всю строку 32767 знаков, и в ней же ssh и обёртка `inDir`.
   * 8 КБ оставляют запас вдвое. Тот же предел стоит у менеджера
   * (`PROMPT_MAX_BYTES` в project-helpers.js windows11-manager): там это сито
   * для чужого тела, здесь — отказ, который человек видит до отправки.
   */
  const PROMPT_MAX_BYTES = 8192;

  function utf8Length(s) {
    if (typeof Buffer === 'function') return Buffer.byteLength(s, 'utf8');
    return new TextEncoder().encode(s).length;
  }

  /** Почему промпт не уедет — или пустая строка. Предел называется, промпт не обрезается. */
  function promptProblem(prompt) {
    const bytes = utf8Length(String(prompt == null ? '' : prompt).trim());
    return bytes > PROMPT_MAX_BYTES
      ? `The prompt is ${bytes} bytes, the limit is ${PROMPT_MAX_BYTES}`
      : '';
  }

  /**
   * Образец имени модели — тот же, что у менеджера и у Rust
   * (`valid_model` в `project_hotkeys.rs`): модель встаёт в командную строку, и
   * всё, что не прошло, — отказ, а не обрезок.
   */
  const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

  /** Почему модель не уедет — или пустая строка. Пустая модель — не проблема. */
  function modelProblem(model) {
    const text = String(model == null ? '' : model).trim();
    return !text || MODEL_PATTERN.test(text) ? '' : `Not a model name: ${text}`;
  }

  /**
   * Одна ли это модель: без регистра и хвоста `[1m]`; короткое имя (`opus`)
   * совпадает с полным своей семьи (`claude-opus-5-6`). Копия — `same_model` в
   * `project_hotkeys.rs`, таблица случаев у них общая.
   */
  function sameModel(a, b) {
    const norm = m => String(m == null ? '' : m).trim().toLowerCase().replace(/\[1m\]$/, '');
    const family = (short, full) => !short.includes('-') && full.startsWith('claude-') && full.split('-').includes(short);
    const x = norm(a);
    const y = norm(b);
    return Boolean(x && y) && (x === y || family(x, y) || family(y, x));
  }

  /** Альтернативная модель; совпала с основной (`defaultModel` ответа) — запасная. */
  function altModel(model, backup, defaultModel) {
    return backup && typeof defaultModel === 'string' && sameModel(model, defaultModel) ? backup : model;
  }

  /**
   * Новая сессия; с `prompt` — с первым промптом, с `model` — на этой модели.
   *
   * Промпт — позиционный аргумент claude после `--`, и до него он едет
   * base64-ом, раскодируясь уже внутри `$SHELL -ic` на той стороне. Прямо
   * через `q` его не провезти: `;` Windows Terminal режет на панели до всякого
   * шелла, перевод строки рвёт командную строку, — а в base64 нет ни их, ни
   * кавычек, ни `$`. Та же форма и у менеджера (`PROMPT_TAIL`), чтобы промпт
   * доезжал одинаково по каждому транспорту.
   *
   * Промпт длиннее `PROMPT_MAX_BYTES` — отказ всей команды (пустая строка),
   * как и путь с `;`: сессия с обрезком промпта хуже, чем никакой.
   *
   * Негодная модель — тоже отказ всей команды: молча открыть модель по
   * умолчанию там, где человек просил другую, хуже, чем не открыть. `--model`
   * стоит до хвоста `--`, после которого claude читает позиционный промпт.
   */
  function newSessionCommand(cwd, taken, prompt, model) {
    const path = String(cwd == null ? '' : cwd).replace(/\/+$/, '');
    if (pathProblem(path)) return '';
    if (modelProblem(model)) return '';
    const name = newSessionName(path, taken);
    const text = String(prompt == null ? '' : prompt).trim();
    const picked = String(model == null ? '' : model).trim();
    const head = `claude -n ${q(name)}${picked ? ` --model ${q(picked)}` : ''}`;
    if (!text) return inDir(path, head);
    if (promptProblem(text)) return '';
    const tail = ` -- "$(printf %s ${toBase64(text)} | base64 --decode)"`;
    return inDir(path, `${head}${tail}`);
  }

  /**
   * Снять процесс перехватываемой сессии: команда, которая кончается успехом,
   * только когда процесса больше нет.
   *
   * SIGHUP, а не -9: агент успевает закрыть транскрипт. Ожидание — до 10
   * секунд с проверкой раз в полсекунды; если процесс всё же жив, команда
   * кончается кодом 1, и `&&` не пускает resume — иначе получилось бы два
   * процесса на одном файле.
   *
   * Скрипт едет base64-ом в stdin `sh`, а не строкой. Цикл ожидания без `;`
   * или перевода строки не записать, а Windows Terminal режет свою командную
   * строку по `;` на панели до всякого шелла — до 22.11.2026 перехват
   * склеивался через `; ` и на Windows развалился бы первым. В алфавите
   * base64 нет ни `;`, ни кавычек, ни пробела. Тот же приём, каким
   * `newSessionCommand` везёт промпт, только без двойных кавычек: скрипту
   * незачем быть аргументом, он читается из трубы.
   *
   * `seq` и `base64 --decode` — те же, что уже стоят у первого промпта; GNU-
   * шных `tail --pid` и `timeout` нет на маке.
   *
   * `tries` и `step` (секунды) — для тестов: проверка «процесс пережил HUP»
   * иначе честно ждёт все 10 секунд. Продукт их не передаёт, и при умолчании
   * скрипт знак в знак прежний. Оба уезжают в текст шелла, поэтому берутся
   * только положительными числами, иначе — умолчание.
   */
  function takeoverPrefix(pid, { tries = 20, step = 0.5 } = {}) {
    const n = Number(pid);
    const count = Number.isInteger(tries) && tries > 0 ? tries : 20;
    const pause = Number.isFinite(step) && step > 0 ? step : 0.5;
    const script = [
      `kill -HUP ${n} 2>/dev/null`,
      `for i in $(seq ${count}); do kill -0 ${n} 2>/dev/null || break; sleep ${pause}; done`,
      `if kill -0 ${n} 2>/dev/null; then echo "ccfzf-picker: process ${n} is still alive" >&2; exit 1; fi`,
      '',
    ].join('\n');
    return `printf %s ${toBase64(script)} | base64 --decode | sh`;
  }

  /**
   * Только снять процесс: тот же `takeoverPrefix`, без терминала и resume.
   * На Windows `spawn_detached` идёт без `CREATE_NO_WINDOW`, и `ssh.exe` открыл
   * бы окно с фокусом — прячет его `conhost --headless`.
   */
  function killCommand(row, { sshHost, os } = {}) {
    const argv = commandParts(takeoverPrefix(row.pid), row.source || sshHost).filter(a => a !== '-t');
    return os === 'windows' ? ['conhost.exe', '--headless', ...argv] : argv;
  }

  /**
   * argv для запуска терминала. Ввод-вывод делает вызывающий.
   *
   * `destructive` поднимается только у перехвата: это единственная ветка, где
   * чужой процесс умирает, и подтверждение спрашивается по этому признаку, а
   * не по имени стратегии.
   *
   * У `focus` терминала нет вовсе — окно уже открыто, и поднимает его оконный
   * трекер по http. Поэтому здесь она даёт `null`, как и любая стратегия, для
   * которой команды не нашлось: вызывающий обязан развести эти два случая сам,
   * до сборки команды.
   */
  function buildOpenCommand(row, strategy, opts) {
    const { sshHost, terminal } = opts || {};
    let remote = null;
    let destructive = false;

    if (strategy === 'attach') {
      remote = row.tmux ? `tmux attach -t ${q(row.tmux)}` : `zellij attach ${q(row.zellij)}`;
    } else if (strategy === 'reptyr') {
      // `exec` не для красоты: он делает reptyr единственным процессом своей
      // группы. Без него шелл, запущенный ssh, остаётся рядом в той же группе,
      // и следующий перенос этой сессии откажется работать — плоский reptyr
      // отказывается брать цель, у которой есть соседи по группе процессов.
      // Почему следующий перенос целится в reptyr, а не в сессию, — см.
      // buildAttachCommand и архив скилла claude-wt.
      remote = `exec reptyr -T ${Number(row.pid)}`;
    } else if (strategy === 'resume') {
      remote = resumeCommand(row.cwd, row.id, row.vendor);
    } else if (strategy === 'takeover') {
      destructive = true;
      remote = `${takeoverPrefix(row.pid)} && ${resumeCommand(row.cwd, row.id, row.vendor)}`;
    }

    if (remote === null) return null;
    // Перехват, которого у вендора нет, не собирается, даже навязанный
    // (`openSession` с `reopen` ставит takeover мимо chooseOpenStrategy):
    // `takeoverPrefix` снял бы процесс, который подхватывать нечем.
    const vendor = vendorOf(row);
    if ((strategy === 'takeover' && !vendor.takeover) || (strategy === 'reptyr' && !vendor.reptyr)) return null;
    // Источник — у строки; sshHost остаётся откатом для строк, которым
    // источник не проставлен (старый ответ, тесты соседних функций).
    const source = String((row || {}).source || '') || String(sshHost || '');
    // На Windows у местной строки шелла нет: `/bin/sh` там не существует, а
    // `$SHELL -ic` написан ради интерактивного rc, которого там тоже нет.
    // Команда уходит голым хвостом argv, а каталог ставит запуск процесса
    // (`spawn_detached` с `cwd`) — так не приходится ни собирать `cd`, ни
    // кавычить путь, ни бояться `;`, который Windows Terminal делит на панели.
    //
    // Только `resume`: `attach`, `reptyr` и `takeover` — про POSIX-машину, и
    // на Windows у строки нет ни tmux, ни pid чужого шелла.
    if ((opts || {}).os === 'windows' && source === LOCAL_SOURCE && strategy === 'resume') {
      // Не-Claude на своей машине под Windows продолжать нечем: шины claude-wt
      // и ccfzf-обёртки здесь нет, а голый `claude --resume` поднял бы Claude.
      if (vendor.resume !== 'claude') return null;
      const bare = terminalArgv(terminal, ['claude', '--resume', row.id], opts);
      return bare === null ? null : { argv: bare, destructive: false, cwd: row.cwd };
    }
    // Путь с `;` — отказ resume и takeover целиком (pathProblem). После
    // windows-ветки: там каталог ставит запуск, а не командная строка, и
    // резать нечего. До сборки argv: у takeover команда с пустым хвостом
    // сняла бы процесс SIGHUP-ом, и подхватить сессию было бы нечем.
    // Вызывающий на null спрашивает pathProblem и говорит человеку сам.
    if ((strategy === 'resume' || strategy === 'takeover') && pathProblem(row.cwd)) return null;
    const argv = terminalArgv(terminal, commandParts(remote, source), opts);
    return argv === null ? null : { argv, destructive };
  }

  /**
   * argv терминала для уже собранной команды.
   *
   * Единственное место, где команда встречается с терминалом, — и это не
   * вкусовщина. `newSession` в `sessions.html` собирал argv у себя,
   * `[file, ...args, 'ssh', …]`, то есть про подстановку не знал вовсе: у
   * iTerm2 это давало окно, в которое печатается литеральный `{command}`, а
   * `ssh` с аргументами уезжает osascript в никуда. Поймано живьём
   * 2026-08-15, и починка тут одна — не второе исправление, а отсутствие
   * второй сборки.
   *
   * Дорог три, и терминал выбирает свою сам, содержимым аргументов:
   *   без подстановок  — команда хвостом argv, элементами (kitty, Ghostty, wt);
   *   `{command}`      — одной строкой, для тех, кто хвост argv не берёт;
   *   `{helper}`       — путь помощника и base64, для тех, кому нельзя отдать
   *                      ни одной кавычки (iTerm2).
   *
   * `null` — отказ: помощник назван, а пути его нет. Молчать тут нельзя,
   * пустой токен превратил бы base64 в имя программы, и окно закрылось бы
   * сразу после открытия — ровно тот симптом, из-за которого всё и затевалось.
   */
  function terminalArgv(terminal, parts, opts) {
    const term = terminal || { file: 'open', args: [] };
    const args = (term.args || []).map(a => String(a));
    const has = ph => args.some(a => a.includes(ph));
    // split/join, а не replace: у replace в строке замены свои значения у
    // `$&`, `$'` и прочих, а в команде стоит `exec $SHELL` и одинарные кавычки
    // рядом — подстановка молча съела бы кусок команды.
    const put = (a, ph, value) => a.split(ph).join(value);

    if (has(HELPER_PLACEHOLDER) || has(COMMAND_B64_PLACEHOLDER)) {
      const helper = String((opts || {}).helperPath || '');
      if (!helper) return null;
      const blob = toBase64(joinCommand(parts));
      return [term.file, ...args.map(a => put(
        put(a, HELPER_PLACEHOLDER, helper), COMMAND_B64_PLACEHOLDER, blob,
      ))];
    }
    if (has(COMMAND_PLACEHOLDER)) {
      const one = quoteForDoubleQuoted(joinCommand(parts));
      return [term.file, ...args.map(a => put(a, COMMAND_PLACEHOLDER, one))];
    }
    return [term.file, ...args, ...parts];
  }

  /**
   * Команда, которой человек сам переклеит сессию в свой терминал.
   *
   * Без `sudo`: он бы всё сломал. sudo 1.9.14+ обязательно заводит себе
   * отдельный pty, и сессия уехала бы в него, а не в терминал человека.
   * Работать `reptyr` без root позволяют file capabilities на бинаре, их надо
   * выдать один раз (см. архив скилла claude-wt):
   *
   *     sudo setcap 'cap_sys_ptrace,cap_dac_read_search+ep' /usr/bin/reptyr
   *
   * Обе нужны: первая снимает запрет ptrace на sshd, вторая даёт прочитать
   * его /proc/<pid>/fd, где лежит дескриптор мастера pty.
   *
   * Вставлять надо в терминал **на той машине** и именно в тот, куда сессия
   * должна переехать: reptyr тянет процесс к своему tty.
   *
   * Половина после `||` — про второй и последующие переносы той же сессии.
   * `-T` умеет искать мастер pty ровно в одном месте: у процесса, которого он
   * считает эмулятором терминала (родитель лидера сессии, обычно sshd). Первая
   * же кража **выносит** этот дескриптор оттуда к себе, поэтому второй `-T`
   * приходит на то же место и не находит ничего:
   *
   *     [-] Unable to find the fd for the pty!
   *     Unable to attach to pid 42: No such process
   *
   * («No such process» здесь врёт: сессия жива, это остаточный errno.)
   * Мастер при этом никуда не делся — он у первого reptyr, а тот сессии не
   * родственник, и по родословной его не найти. Зато его можно перенести
   * самого: плоский `reptyr <pid первого reptyr>` уводит проксирующий процесс
   * в новый терминал, а сессия едет следом. Разбор — в архиве скилла claude-wt.
   *
   * `pgrep -x -f` сверяет **всю** командную строку целиком, поэтому шаблон
   * находит именно первый reptyr: у сменившего его плоского аргументы другие.
   * Это же делает команду годной для любого по счёту переноса — она сама
   * выбирает, первый он или нет.
   *
   * Пустая строка вместо команды у сессии без pid: тянуть нечего, а команда с
   * `NaN` внутри выглядела бы рабочей.
   */
  function buildAttachCommand(row) {
    const pid = Number((row || {}).pid);
    if (!Number.isInteger(pid) || pid <= 0) return '';
    const first = `reptyr -T ${pid}`;
    return `${first} || reptyr "$(pgrep -x -f ${q(first)} | head -1)"`;
  }

  // q отдаётся наружу не для красоты: это единственный барьер между путём,
  // который придумал человек, и шеллом на той стороне ssh. Всякий, кому нужно
  // собрать удалённую команду (проектные хоткеи в sessions.html), обязан звать
  // именно её, а не писать replace по месту — второй экземпляр этого правила
  // рано или поздно разойдётся с первым.
  return {
    q, inDir, chooseOpenStrategy, buildOpenCommand, buildAttachCommand, resumeCommand,
    takeoverPrefix, killCommand, newSessionCommand, modelProblem, altModel, newSessionName, terminalCommand, vendorNewCommand, terminalArgv, toBase64, pathProblem,
    promptProblem, PROMPT_MAX_BYTES,
    commandParts, LOCAL_SOURCE,
    HELPER_PLACEHOLDER, COMMAND_B64_PLACEHOLDER,
  };
});
