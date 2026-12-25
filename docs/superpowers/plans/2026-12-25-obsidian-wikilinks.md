# Ссылки Obsidian в тексте хода: план

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `[[Имя]]` в тексте хода сессии из вольта открывает заметку в Obsidian.

**Architecture:** Rust отдаёт странице хвосты путей вольтов, `path-map.js` по каталогу строки называет вольт, `picker-answers.js` рисует `.md-link[data-note]`, клик зовёт команду Rust `open_note`.

**Tech Stack:** JS без зависимостей (`node --test`), Rust, Tauri 2.

**Spec:** `docs/superpowers/specs/2026-12-25-obsidian-wikilinks-design.md`

## Global Constraints

- Новых зависимостей и настроек нет.
- Сообщения человеку — по-английски, комментарии и доки разработчика — по-русски.
- Имён машин и людей в репо нет; в примерах — `/home/user`.
- Сначала экранирование, потом разбор: в атрибуты — только через `esc`.

## Review Focus

- bash `[[ -f a ]]` в сессии вольта, в тексте и в коде — не ссылка (Task 2).
- Имя с `&`, кавычкой и точкой (`R&D "x" 24.12 - head`) — атрибут цел, имя полное (Task 2).
- `**[[a]]**` и `[[a_b_c]]` — выделение снаружи работает, имя не ломается (Task 2).
- Каталог `obsidian/home2` и сессия без `cwd` — не вольт (Task 1).
- Выделенный текст: простой клик не открывает, Shift+клик открывает, как у путей (Task 2).

---

### Task 1: вольт строки и открытие заметки

**Files:** `src-tauri/src/local_path.rs`, `src-tauri/src/main.rs`, `frontend-src/path-map.js`, `test/path-map.test.js`

**Interfaces — produces:**
- команда `obsidian_vaults() -> Vec<String>`: хвосты `<родитель>/<вольт>` через `/`, например `obsidian/home`
- команда `open_note(vault: String, note: String) -> Result<(), String>`, `async` со `spawn_blocking`, как `open_local_path`
- `vaultOf(row, tails: string[]) -> string` — имя вольта или `''`

- [ ] **Step 1: тесты**

```js
test('vaultOf: сессия внутри вольта', () => {
  const tails = ['obsidian/home', 'obsidian/work'];
  assert.strictEqual(vaultOf({ cwd: '/home/user/obsidian/home' }, tails), 'home');
  assert.strictEqual(vaultOf({ cwd: '/home/user/obsidian/work/Notes/x' }, tails), 'work');
  assert.strictEqual(vaultOf({ cwd: 'x:\\p\\obsidian\\home', source: 'local' }, tails), 'home');
  for (const row of [undefined, {}, { cwd: '' }, { cwd: '/home/user/obsidian/home2' }, { cwd: '/home/user/js/x' }]) {
    assert.strictEqual(vaultOf(row, tails), '');
  }
  assert.strictEqual(vaultOf({ cwd: '/home/user/obsidian/home' }, []), '');
});
```

```rust
assert_eq!(vault_tails(&[r"Y:\p\obsidian\home".into(), "/Users/user/obsidian/work/".into()]), ["obsidian/home", "obsidian/work"]);
assert_eq!(note_uri("home", "a b/я&#Итог"), "obsidian://open?vault=home&file=a%20b%2F%D1%8F%26%23%D0%98%D1%82%D0%BE%D0%B3&paneType=tab");
```

- [ ] **Step 2:** `npm test` и `cargo test` — новые тесты падают.
- [ ] **Step 3: реализация.** Кодирование процентами вынести из `obsidian_uri` в общую функцию. `open_note`: вольта нет среди `vaults()` — `not an Obsidian vault: <vault>`; дальше `open_http_url(note_uri)` и `raise(<имя до первого #>, vault)`.
- [ ] **Step 4:** оба прогона зелёные. Коммит `feat(answers): открыть заметку вольта по имени`.

### Task 2: ссылка в тексте хода и клик

**Files:** `frontend-src/picker-answers.js`, `sessions.html`, `test/picker-answers.test.js`, `test/answers-page.test.js`, доки

**Interfaces — consumes:** всё из Task 1. **Produces:** `markdown(text, pathOf, sessionOf, vault)`, параметр `vault` у `render`; пустой `vault` — вывод прежний.

- [ ] **Step 1: тесты разметки**

```js
test('ссылки Obsidian: только в сессии вольта', () => {
  const md = (s, vault = 'home') => A.markdown(s, pathOf, sessionOf, vault);
  const link = (note, label) => `<span class="md-link" data-note="${note}" data-vault="home" title="${note}">${label}</span>`;
  assert.strictEqual(md('см. [[Стек - head]].'), `<p>см. ${link('Стек - head', 'Стек - head')}.</p>`);
  assert.ok(md('[[a|b]]').includes(link('a', 'b')));
  assert.ok(md('[[a#Итог]]').includes(link('a#Итог', 'a#Итог')));
  assert.ok(md('**[[a]]**').includes(`<strong>${link('a', 'a')}</strong>`));
  assert.ok(md('[[a_b_c]]').includes(link('a_b_c', 'a_b_c')));
  assert.ok(md('`[[a|b]]`').includes(link('a', '<code>b</code>')));
  assert.ok(md('| x |\n|---|\n| [[a\\|b]] |').includes(link('a', 'b')));
  assert.ok(md('[[R&D "x" 24.12 - head]]').includes('data-note="R&amp;D &quot;x&quot; 24.12 - head"'));
  for (const s of ['[[ -f a ]]', '`[[ -f a ]]`', '[[]]', '[[#Итог]]', '```\n[[a]]\n```']) assert.ok(!md(s).includes('data-note'), s);
  assert.strictEqual(md('[[a]]', ''), '<p>[[a]]</p>');
});
```

- [ ] **Step 2: тест страницы** рядом с тестом `open_local_path`: клик и Shift+клик по `md-link` с `{ note: 'a', vault: 'home' }` зовут `['open_note', { vault: 'home', note: 'a' }]`; при выделенном тексте — только Shift+клик; отказ уходит в `showNotice`.
- [ ] **Step 3:** прогон — падают.
- [ ] **Step 4: реализация.** В `inline` вики-ссылки разбирать сразу после кода; код-ссылку — там же, где код-путь, раньше него. В `sessions.html`: `obsidian_vaults` забирать там же, где `editor_info`, при ошибке — пустой список; `vault` считать из строки кадра; `[data-note]` добавить в `answersMouseDown`, `answersClick` и в CSS-правила `.ans-msg .md-link[data-path]`.
- [ ] **Step 5: доки.** `README.md` и `README_ru.md` парой, `docs/interface.md` (раздел о путях), `docs/rules/answers-mode.md`: правило о `[[…]]` рядом с «Пути к файлам».
- [ ] **Step 6:** `npm test` и `cargo test` зелёные. Коммит `feat(answers): ссылки Obsidian в тексте хода`. Пуш, PR.

### Task 3: выкатка на Windows и мак

- [ ] Выкатить ветку `BRANCH=feat/obsidian-wikilinks` скриптами `deploy-win.sh` и `deploy-mac.sh`.
- [ ] Проверить на живом пикере: ссылка видна в сессии вольта и не видна в сессии другого проекта; клик открывает заметку вперёд; `[[Имя#Заголовок]]` попадает на заголовок; что видно при клике по несуществующей заметке (новый файл появиться не должен).
- [ ] Мерж, цели обратно на `master`.
