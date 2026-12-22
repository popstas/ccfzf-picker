# Кликабельные пути в тексте хода: план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** путь к файлу удалённой машины в тексте хода открывается кликом в просмотрщике, Shift+кликом — в Obsidian.

**Architecture:** `path-map.js` решает, путь ли это, и переводит его на эту машину. `picker-answers.js` получает эту функцию параметром и рисует `.md-link[data-path]`. Клик зовёт новую команду Rust `open_local_path`, вся логика открытия — в новом `src-tauri/src/local_path.rs`.

**Tech Stack:** JS без зависимостей (`node --test`), Rust, Tauri 2.

**Spec:** `docs/superpowers/specs/2026-12-22-local-paths-design.md`

## Global Constraints

- Начинать после мержа `feat/transcript-search`: `git fetch && git rebase origin/master`.
- Новых зависимостей и настроек нет.
- Сообщения человеку — по-английски, комментарии и доки разработчика — по-русски.
- Файл никогда не открывается программой по умолчанию.
- Имён машин и людей в репо нет (`test/no-private-data.test.js`); в примерах — `/home/user`.

## Review Focus

- Команда в коде (`node scripts/a.mjs`, `~/bin/x --all /srv`) — не ссылка (Task 1).
- Путь с пробелами и кириллицей в коде — ссылка целиком (Task 1).
- `**~/tmp/a.png**`, `(~/tmp/a.png).`, `«~/tmp/a.png»` — ссылка без обрамления (Task 2).
- `` [`docs/a.md`](https://example.com) `` — открывается адрес ссылки, а не путь из подписи (Task 2).
- Shift+клик при тексте, в котором уже стоит курсор, — открывает Obsidian, а не тянет выделение (Task 3).

---

### Task 1: распознать путь в тексте

**Files:**
- Modify: `frontend-src/path-map.js`
- Test: `test/path-map.test.js`

**Interfaces:**
- Consumes: `mapPath(cwd, pathMap)`, `mapRowDoc(row, doc, pathMap)` из того же файла.
- Produces: `mapTextPath(raw: string, row: object|undefined, pathMap: object) -> string|null` — путь на этой машине.

- [ ] **Step 1: тесты**

```js
test('mapTextPath: абсолютные и относительные пути из текста агента', () => {
  const map = { remote: '/home/user', local: 'x:' };
  const row = { cwd: '/home/user/projects/x', source: 'host' };
  const t = raw => mapTextPath(raw, row, map);
  assert.strictEqual(t('~/tmp/a.png'), 'x:\\tmp\\a.png');
  assert.strictEqual(t('/home/user/tmp/'), 'x:\\tmp');
  assert.strictEqual(t('~/tmp/Отчёт - разбор.md'), 'x:\\tmp\\Отчёт - разбор.md');
  assert.strictEqual(t('docs/rules/a.md:12'), 'x:\\projects\\x\\docs\\rules\\a.md');
  assert.strictEqual(t('./docs/a.md:12-20'), 'x:\\projects\\x\\docs\\a.md');
  assert.strictEqual(t('src/a.js:12:3'), 'x:\\projects\\x\\src\\a.js');
  assert.strictEqual(t('Notes/2026/Нет лидов - разбор.md'), 'x:\\projects\\x\\Notes\\2026\\Нет лидов - разбор.md');
});

test('mapTextPath: не пути', () => {
  const map = { remote: '/home/user', local: 'x:' };
  const row = { cwd: '/home/user/projects/x', source: 'host' };
  for (const raw of ['', '~', 'tasks.md', '/tmp/a.png', '/home/example/a.md', 'docs/rules', 'a/b',
    '~/tmp/*.png', '~/{a,b}.md', 'docs/a?.md', '../x/a.md', '~/a/../../b.md', 'https://e.com/a.md',
    'node scripts/a.mjs', '~/bin/x --all /srv', '~/bin/x ~/a.md', '24/7.5', '~/a\nb.md']) {
    assert.strictEqual(mapTextPath(raw, row, map), null, raw);
  }
});

test('mapTextPath: без строки и без pathMap', () => {
  const map = { remote: '/home/user', local: 'x:' };
  assert.strictEqual(mapTextPath('~/a.md', undefined, map), 'x:\\a.md');
  assert.strictEqual(mapTextPath('docs/a.md', undefined, map), null);
  assert.strictEqual(mapTextPath('~/a.md', { cwd: '/home/user', source: 'host' }, {}), null);
  // Местная строка: путь уже здешний, `~` раскрыть нечем.
  const local = { cwd: '/Users/user/x', source: 'local' };
  assert.strictEqual(mapTextPath('docs/a.md', local, map), '/Users/user/x/docs/a.md');
  assert.strictEqual(mapTextPath('/Users/user/a.md', local, map), '/Users/user/a.md');
  assert.strictEqual(mapTextPath('~/a.md', local, map), null);
});
```

- [ ] **Step 2:** `npm test` — FAIL, `mapTextPath is not a function`.
- [ ] **Step 3: реализовать `mapTextPath`** и добавить в экспорт. Порядок: снять хвост `:\d+(?:-\d+)?(?::\d+)?$`; отказать на `[<>|*?"{}]`, управляющих символах, `://`, сегменте `..` и на аргументах команды (`/\s(?:-\S|~?\/)/`); `~/` заменить на `pathMap.remote` (у местной строки — отказ); начинается с `/` — абсолютный; иначе нужны каталог, первый сегмент без пробела и расширение `/\.[A-Za-z]\w{0,7}$/`. Перевод — готовым `mapRowDoc`, без строки — `mapPath`. У `~` комментарий `shortcut: ~ = pathMap.remote, пока домашний каталог не приходит из ccfzf`.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** `git commit -m "feat(answers): распознавание путей в тексте агента"`

### Task 2: разметка ссылки

**Files:**
- Modify: `frontend-src/picker-answers.js` (`linkHtml`, `inline`, `table`, `markdown`, `render`)
- Test: `test/picker-answers.test.js`

**Interfaces:**
- Produces: `markdown(text, pathOf?)` и `render(state, nowMs, { …, pathOf })`, где `pathOf(raw: string) -> string|null` получает **неэкранированный** текст. Без `pathOf` вывод прежний до байта: старые тесты не меняются.
- Разметка: `<span class="md-link" data-path="P" title="P">подпись</span>`, `P` — экранированный результат `pathOf`; путь в коде — `<code>…</code>` внутри этого `span`.

- [ ] **Step 1: тесты**

```js
const pathOf = raw => (/^(~|docs)\/[^*]+$/.test(raw) ? `x:\\${raw.replace(/^~\//, '')}` : null);
const link = (p, label) => `<span class="md-link" data-path="${p}" title="${p}">${label}</span>`;

test('путь в коде, голый и целью ссылки', () => {
  const md = s => PickerAnswers.markdown(s, pathOf);
  assert.strictEqual(md('см. `~/a.md`'), `<p>см. ${link('x:\\a.md', '<code>~/a.md</code>')}</p>`);
  assert.strictEqual(md('[план](docs/a.md)'), `<p>${link('x:\\docs/a.md', 'план')}</p>`);
  assert.strictEqual(md('(~/a_b_c.png).'), `<p>(${link('x:\\a_b_c.png', '~/a_b_c.png')}).</p>`);
  assert.strictEqual(md('«~/a.png»'), `<p>«${link('x:\\a.png', '~/a.png')}»</p>`);
  assert.strictEqual(md('**~/a.png**'), `<p><strong>${link('x:\\a.png', '~/a.png')}</strong></p>`);
  assert.strictEqual(md('`~/a&b.md`'), `<p>${link('x:\\a&amp;b.md', '<code>~/a&amp;b.md</code>')}</p>`);
});

test('что путём не становится', () => {
  const md = s => PickerAnswers.markdown(s, pathOf);
  assert.ok(!md('~/x/*.png').includes('data-path'));
  assert.ok(!md('docs/a.md без кавычек').includes('data-path'));
  assert.ok(!md('```\n~/a.md\n```').includes('data-path'));
  assert.ok(!PickerAnswers.markdown('`~/a.md`').includes('data-path'));
  const web = md('[`docs/a.md`](https://example.com)');
  assert.ok(web.includes('data-url="https://example.com"') && !web.includes('data-path'), web);
});

test('путь в таблице кликается, в тексте вопроса — нет', () => {
  assert.ok(PickerAnswers.markdown('| a |\n|---|\n| `~/a.md` |', pathOf).includes('data-path'));
});
```

Плюс тест `render`: кадр `choices` с `~/a.md` в `message`, `q.text` и `o.text` и `pathOf` даёт ровно один `data-path=`; кадр `review` — тоже один.

- [ ] **Step 2:** `npm test` — FAIL.
- [ ] **Step 3: реализовать.** `pathOf` идёт параметром `markdown → table/inline → linkHtml`. Перед `pathOf` текст раскодировать обратно `esc` (пять сущностей, `&amp;` последней). Голый путь ищется после голых URL и до жирного: начало `~/` или `/` не после буквы, цифры и `_ . / ~ : -`; символы — как у URL, но без `«»“”`; хвост режет `splitUrlTail`, затем закрывающие `*` и `_`; `pathOf` вернул `null` — текст как был. Подпись внутри `[…](…)` своей ссылки не несёт.
- [ ] **Step 4:** `npm test` — PASS, прежние тесты без правок.
- [ ] **Step 5:** `git commit -m "feat(answers): пути в тексте хода размечаются ссылкой"`

### Task 3: команда и клик

**Files:**
- Create: `src-tauri/src/local_path.rs`
- Modify: `src-tauri/src/main.rs` (`mod`, команда, `generate_handler!`), `sessions.html` (`renderAnswers`, `answersMouseDown`, `answersClick`, CSS `.md-link`)
- Modify: `README.md`, `README_ru.md`, `docs/interface.md`, `docs/rules/answers-mode.md`
- Test: `test/answers-page.test.js`, тесты внутри `local_path.rs`

**Interfaces:**
- Consumes: `PathMap.mapTextPath`, `render(…, { pathOf })`; в Rust — `spawn_detached_argv`, `open_http_url` (на Windows это `ShellExecuteW`, на mac — `open`), `editor::Os`.
- Produces: команда `open_local_path(path: String, app: String) -> Result<(), String>`, `app` — `"preview"` или `"obsidian"`.

- [ ] **Step 1: тесты Rust** в `local_path.rs`:

```rust
#[test]
fn превью_никогда_не_зовёт_программу_по_умолчанию() {
    let peek = Some(r"Y:\P\Peek.exe".to_string());
    assert_eq!(preview_argv(r"x:\a b.png", false, Os::Windows, peek.clone()), [r"Y:\P\Peek.exe", r"x:\a b.png"]);
    assert_eq!(preview_argv(r"x:\dir", true, Os::Windows, peek), ["explorer.exe", r"x:\dir"]);
    assert_eq!(preview_argv(r"x:\dir\a.bat", false, Os::Windows, None), ["explorer.exe", r"x:\dir"]);
    assert_eq!(preview_argv("/V/a.command", false, Os::Mac, None), ["qlmanage", "-p", "/V/a.command"]);
    assert_eq!(preview_argv("/V/X.app", true, Os::Mac, None), ["open", "-R", "/V/X.app"]);
    assert_eq!(preview_argv("/d/a.sh", false, Os::Other, None), ["xdg-open", "/d"]);
}

#[test]
fn вольт_узнаётся_по_двум_последним_каталогам() {
    let v = vec![r"Y:\p\obsidian\home".to_string(), "/Users/user/obsidian/work".to_string()];
    assert_eq!(vault_file(r"x:\p\obsidian\home\N\a.md", &v).as_deref(), Some(r"Y:\p\obsidian\home\N\a.md"));
    assert_eq!(vault_file("/Volumes/r/obsidian/work/a.md", &v).as_deref(), Some("/Users/user/obsidian/work/a.md"));
    assert_eq!(vault_file(r"x:\p\obsidian\home2\a.md", &v), None);
    assert_eq!(vault_file(r"x:\tmp\a.md", &v), None);
}

#[test]
fn список_вольтов_и_адрес() {
    assert_eq!(vault_paths(r#"{"vaults":{"x":{"path":"Y:\\p\\home","ts":1}}}"#), [r"Y:\p\home"]);
    assert!(vault_paths("не json").is_empty());
    assert_eq!(obsidian_uri(r"Y:\a b\я&.md"), "obsidian://open?path=Y%3A%5Ca%20b%5C%D1%8F%26.md&paneType=tab");
}

#[test]
fn путь_со_страницы_обязан_быть_абсолютным() {
    for ok in [r"x:\a", "/a"] { assert!(check_path(ok).is_ok(), "{ok}"); }
    for bad in ["", "a.md", "-p", "x:", "/a\n", "https://e.com"] { assert!(check_path(bad).is_err(), "{bad}"); }
}
```

- [ ] **Step 2:** `cd src-tauri && cargo test local_path` — FAIL, функций нет.
- [ ] **Step 3: реализовать** в `local_path.rs`:
  - `check_path(&str) -> Result<(), String>`;
  - `preview_argv(path: &str, is_dir: bool, os: Os, peek: Option<String>) -> Vec<String>`;
  - `vault_paths(json: &str) -> Vec<String>`, `vault_file(path: &str, vaults: &[String]) -> Option<String>`, `obsidian_uri(path: &str) -> String` (как есть только `A-Za-z0-9-_.~`);
  - `peek_exe() -> Option<String>`: `PowerToys\WinUI3Apps\PowerToys.Peek.UI.exe` под `%ProgramFiles%`, затем под `%LOCALAPPDATA%`;
  - `open(path, app) -> Result<(), String>`: нет файла — `not found: <путь>`; `obsidian` для папки — `not a file: <путь>`; вне вольта — `not in an Obsidian vault: <путь>`; копия не появилась за 3 с (шаг 300 мс) — `not synced yet: <путь>`; незнакомый `app` — ошибка. `obsidian.json`: `%APPDATA%\obsidian\`, `~/Library/Application Support/obsidian/`, `~/.config/obsidian/`.

  `Os` — из `editor.rs`. Команда `open_local_path` — `async` со `spawn_blocking`, как `open_url`: сетевой диск может не отвечать секундами.
- [ ] **Step 4:** `cargo test` — PASS, предупреждений нет.
- [ ] **Step 5: тесты страницы** в `test/answers-page.test.js`: клик по `md-link` с `{ path: 'x:\\a.md' }` зовёт `['open_local_path', { path: 'x:\\a.md', app: 'preview' }]`, с `shiftKey: true` — `app: 'obsidian'`; двойной клик, выделение и открытый черновик не зовут ничего; отказ уходит в `showNotice`; `answersMouseDown` с Shift по `.md-link[data-path]` зовёт `preventDefault`, без Shift — нет. CSS-тест: правило цвета и курсора действует и на `[data-path]`.
- [ ] **Step 6:** `npm test` — FAIL.
- [ ] **Step 7: реализовать** в `sessions.html`. `pathOf` для `render`: строка `answersRow(frame.id)` берётся один раз на отрисовку, дальше `raw => window.PathMap.mapTextPath(raw, row, CONFIG.pathMap)`.
- [ ] **Step 8:** `npm test && (cd src-tauri && cargo test)` — PASS.
- [ ] **Step 9: доки.** `README.md` и `README_ru.md` парой, `docs/interface.md` — клик и Shift+клик по пути; `docs/rules/answers-mode.md` — абзац про ссылки: `data-path`, почему не программа по умолчанию, почему `preventDefault` на Shift. Фразу «относительные пути … не кликаются» исправить.
- [ ] **Step 10:** `git commit -m "feat(answers): клик по пути открывает просмотрщик, Shift+клик - Obsidian"`

### Проверка вживую

После выкатки ветки на обе машины, на настоящем ответе агента:

1. Windows: клик по `.png`, по `.md` с пробелами и кириллицей в имени, по папке; Shift+клик по заметке вольта и по файлу вне вольта; клик по несуществующему файлу.
2. mac: клик по `.png` (Quick Look выходит на передний план), Shift+клик по заметке.
