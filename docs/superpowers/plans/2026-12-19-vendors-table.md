# Таблица вендоров — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** различия Claude / Codex / Antigravity читаются из одной таблицы `frontend-src/vendors.js`, пары функций codex/agy во фронтенде и Rust сведены к одной с аргументом `vendor`.

**Architecture:** таблица данных с флагами (подход A спеки). Каждое место, где сейчас решает вендор, читает один флаг записи `vendorOf(row)`; пункты «Open in …» строятся из `launchers()`. Rust держит список допустимых вендоров в существующей `manager_http::ROUTES`.

**Tech Stack:** ванильный JS (UMD-шимы, `node --test`), Rust / Tauri 2.

**Spec:** `docs/superpowers/specs/2026-12-19-vendors-table-design.md` — читать целиком до Task 1.

## Global Constraints

- Ветка `refactor/vendors-table`; коммит в конце каждой задачи; push после Task 7.
- Тесты: `npm test` (не `node --test test/`); один файл — `node --test test/<file>.test.js`; Rust — `cd src-tauri && cargo test` (нужен `git submodule update --init`, иначе крейт не собирается).
- До правки открыть правила подсистемы: `docs/rules/opening-sessions.md` (правила про codex/agy, строки ~622-679), `docs/rules/list-rows.md` (~620-642).
- Язык: всё, что видит человек, — английский; комментарии, doc-комментарии, имена тестов и сообщения `assert` — русские.
- Провод не меняется: топики `/claude-codex-new`, `/claude-agy-new`, пути `/claude-wt/codex-new`, `/claude-wt/agy-new`, тело `{cwd, cursor?, noAutoplace?}`.
- Байт в байт прежние: id пунктов `codex-new`, `agy-new`, `codex-continue`, `agy-continue`; подписи `Open in Codex`, `Open in Antigravity`, `Continue in Codex`, `Continue in Antigravity`, `Codex window not found: …`, `Antigravity window not found: …`, `The manager cannot open Codex yet — update windows11-manager: …`, `Mark Codex and Antigravity sessions with`, `Word (codex, agy)`.
- Поведение claude/codex/agy не меняется; новое поведение — только у неизвестного вендора.
- `;` в удалённых командах не появляется; имена машин в репозиторий не попадают.
- Существующие тесты переписываются под новые имена с прежними ожиданиями, а не удаляются.

## Review Focus

1. Живая строка неизвестного вендора без `pid` в `--state` — опрос не отбрасывается (`validateState` без претензий). Тест — Task 1.
2. Сырой `vendor: " codex "` (state-shape читает до `trim`) — запись codex. Тест — Task 1.
3. `vendor: "constructor"` / `"__proto__"` / `"<img src=x>"` — запись по умолчанию, а не прототип и не HTML: id не из `/^[a-z][a-z0-9-]*$/` превращается в `other`. Тест — Task 1.
4. Живой codex с окном на другой машине (`window` есть, `canFocus` нет) — по-прежнему `none`, не `resume`. Тест — Task 2.
5. Местная строка codex/agy под Windows — `buildOpenCommand` по-прежнему `null`, неизвестный вендор там же — тоже `null`. Тест — Task 2.

---

### Task 1: `vendors.js` и порядок загрузки

**Files:**
- Create: `frontend-src/vendors.js`
- Create: `test/vendors.test.js`
- Modify: `sessions.html:1151` (тег до `state-shape.js`), `settings.html` (тег до `settings-form.js`), `scripts/prepare-frontend.js:16` (до `state-shape.js`)

**Interfaces:**
- Produces (глобал `Vendors`, в node — `require('./vendors')`):
  - тип записи `Vendor = { id: string, name: string, resume: 'claude'|'ccfzf', attach: boolean, takeover: boolean, reptyr: boolean, secondProcess: boolean, autoCompact: boolean, strictState: boolean, continueItem: boolean, mark: boolean, launch: boolean }`;
  - `VENDORS: Vendor[]` — замороженные записи в порядке claude, codex, agy; значения — таблица спеки;
  - `vendorOf(rowOrVendor: object|string|null|undefined): Vendor` — строка берётся как есть, объект — его поле `vendor`; `String(...).trim()`; `''` → claude; известный id → его запись (поиск через `Map`); иначе запись по умолчанию;
  - `launchers(): Vendor[]` — `VENDORS.filter(v => v.launch)`;
  - `marked(): Vendor[]` — `VENDORS.filter(v => v.mark)`.
- Запись по умолчанию: `id` = значение, если оно проходит `/^[a-z][a-z0-9-]*$/`, иначе `'other'`; `name` = тот же `id`; `resume: 'ccfzf'`, `continueItem: true`, `mark: true`, остальные флаги `false`. Собирается на лету, в `VENDORS` не попадает.

- [ ] **Step 1: Тест `test/vendors.test.js`**

```js
test('у каждой записи заполнены все поля, «нет» — явное значение', () => {
  const KEYS = ['id','name','resume','attach','takeover','reptyr','secondProcess','autoCompact','strictState','continueItem','mark','launch'];
  for (const v of VENDORS) for (const k of KEYS) assert.ok(Object.hasOwn(v, k) && v[k] !== undefined, `${v.id}.${k}`);
  assert.deepStrictEqual(VENDORS.map(v => v.id), ['claude', 'codex', 'agy']);
});
test('vendorOf: пусто и отсутствие — claude, пробелы обрезаются', () => {
  assert.strictEqual(vendorOf({}).id, 'claude');
  assert.strictEqual(vendorOf({ vendor: '' }).id, 'claude');
  assert.strictEqual(vendorOf(null).id, 'claude');
  assert.strictEqual(vendorOf({ vendor: ' codex ' }).id, 'codex');
  assert.strictEqual(vendorOf('agy').name, 'Antigravity');
});
test('неизвестный вендор — запись без возможностей Claude, продолжение через ccfzf', () => {
  const v = vendorOf({ vendor: 'gemini' });
  assert.strictEqual(v.id, 'gemini');
  assert.strictEqual(v.resume, 'ccfzf');
  for (const k of ['attach','takeover','reptyr','secondProcess','autoCompact','strictState','launch']) assert.strictEqual(v[k], false, k);
  assert.strictEqual(v.continueItem, true);
  assert.strictEqual(v.mark, true);
});
test('чужая строка не находит прототип и не несёт HTML', () => {
  for (const raw of ['constructor', '__proto__', '<img src=x>', 'Codex']) {
    const v = vendorOf({ vendor: raw });
    assert.strictEqual(v.resume, 'ccfzf', raw);
    assert.match(v.id, /^[a-z][a-z0-9-]*$/, raw);
  }
  assert.strictEqual(vendorOf({ vendor: '<img src=x>' }).id, 'other');
});
test('launchers и marked — codex и agy по порядку', () => {
  assert.deepStrictEqual(launchers().map(v => v.id), ['codex', 'agy']);
  assert.deepStrictEqual(marked().map(v => v.id), ['codex', 'agy']);
});
test('каждому launch-вендору есть строка ROUTES, и каждая -new строка — launch-вендора', () => {
  // ROUTES читать регуляркой из src-tauri/src/manager_http.rs так же, как ourRoutes() в test/manager-routes.test.js
  // ожидание: множество {"/claude-<id>-new" для launchers()} === множество топиков ROUTES, оканчивающихся на "-new";
  // путь каждой такой пары — "/claude-wt/<id>-new".
});
test('validateState не отбрасывает живую строку неизвестного вендора без pid', () => {
  const state = { generated: 1, projects: [], snapshots: [], sessions: [{ id: 'a', cwd: '/p', title: 't', mtime: 1, live: true, kind: 'session', vendor: 'gemini' }] };
  assert.deepStrictEqual(validateState(state), []);   // validateState — экспорт state-shape.js
});
```

Последний тест упадёт до Task 2 — его сделать зелёным там (state-shape).

- [ ] **Step 2:** `node --test test/vendors.test.js` — FAIL: `Cannot find module '../frontend-src/vendors'`.
- [ ] **Step 3:** Написать `frontend-src/vendors.js` (UMD-шим как у `session-list.js:1-4`, `root.Vendors`, без зависимостей). Добавить тег/строку в `sessions.html`, `settings.html`, `scripts/prepare-frontend.js` — перед `state-shape.js` (в `settings.html` — перед первым скриптом, который будет его читать: `settings-form.js`).
- [ ] **Step 4:** `node --test test/vendors.test.js` — PASS всё, кроме теста `validateState`; `node --test test/frontend-load.test.js` — PASS.
- [ ] **Step 5:** Commit `feat(vendors): таблица вендоров claude/codex/agy`.

### Task 2: Открытие — state-shape, open-strategy, open-transport

**Files:**
- Modify: `frontend-src/state-shape.js:55`, `frontend-src/open-strategy.js:157-176, 232-261, 449-478, 588`, `frontend-src/open-transport.js:108`
- Test: `test/codex-sessions.test.js`, `test/agy-sessions.test.js`, `test/agy-open.test.js`, `test/vendors.test.js`

**Interfaces:**
- Consumes: `vendorOf` (Task 1). Подключение — тот же шим, что у `listApi` в `open-strategy.js:10-13`.
- Produces: `vendorNewCommand(vendor: string, cwd: string): string` в `open-strategy.js` (экспорт вместо `codexNewCommand`, `agyNewCommand`) → `inDir(path, \`ccfzf --${vendorOf(vendor).id}-new ${q(path)} --kiosk\`)`, отказ `''` — как у прежних (пустой путь, `pathProblem`, хвостовые `/` срезаются). `resumeCommand(cwd, id, vendor)` — сигнатура прежняя, решает `vendorOf(vendor).resume`.

- [ ] **Step 1: Тесты.** В `codex-sessions.test.js` и `agy-open.test.js` заменить `codexNewCommand(x)` → `vendorNewCommand('codex', x)`, `agyNewCommand(x)` → `vendorNewCommand('agy', x)` с прежними ожиданиями. Импорты `isCodexRow`/`isAgyRow`/`isExternalVendorRow` в этих файлах заменить на `vendorOf` из `../frontend-src/vendors` (`isCodexRow(r)` → `vendorOf(r).id === 'codex'`, `isExternalVendorRow(r)` → `vendorOf(r).id !== 'claude'`). Добавить в `codex-sessions.test.js`:

```js
test('живой codex с окном на чужой машине — none, а не второй процесс', () => {
  assert.strictEqual(chooseOpenStrategy({ vendor: 'codex', live: true, window: { id: 1 }, id: 'a', cwd: '/p' }, { reptyr: true, takeover: true }, { canFocus: false }), 'none');
});
test('неизвестный вендор: закрытый — resume через ccfzf, живой без окна — none, перехвата нет', () => {
  const closed = { vendor: 'gemini', live: false, id: 'a', cwd: '/p', pid: 5 };
  assert.strictEqual(chooseOpenStrategy(closed, { reptyr: true, takeover: true }, {}), 'resume');
  assert.strictEqual(resumeCommand('/p', 'a', 'gemini'), inDir('/p', `ccfzf --session ${q('a')} --kiosk`));
  assert.strictEqual(chooseOpenStrategy({ ...closed, live: true }, { reptyr: true, takeover: true }, {}), 'none');
});
test('местная строка не-Claude под Windows не продолжается', () => {
  // по образцу существующего windows-теста codex в этом файле: buildOpenCommand(row, ...{ os: 'windows' }, source local)
  // для vendor 'codex', 'agy' и 'gemini' — null.
});
test('canOpenRemote: живой неизвестный вендор без окна — false', () => {
  // по образцу существующего теста canOpenRemote для codex в этом файле.
});
```

- [ ] **Step 2:** `node --test test/codex-sessions.test.js test/agy-open.test.js test/agy-sessions.test.js` — FAIL (`vendorNewCommand is not a function`, неизвестный вендор открывается как Claude).
- [ ] **Step 3: Код.**
  - `state-shape.js:55`: `const externalVendor = Boolean(s) && !vendorOf(s).strictState;` (подключить `vendors` тем же шимом; `state-shape` грузится после `vendors.js` с Task 1).
  - `chooseOpenStrategy` — после `focus`:
    ```js
    const v = vendorOf(row);
    if (row.live && !v.secondProcess) return 'none';
    if (v.attach && (row.tmux || row.zellij)) return 'attach';
    if (row.live && row.pid) {
      if (v.reptyr && (caps || {}).reptyr) return 'reptyr';
      if (v.takeover && (caps || {}).takeover) return 'takeover';
    }
    return 'resume';
    ```
    Комментарий над ранним возвратом переписать под флаги, сохранив «почему».
  - `resumeCommand`: `if (vendorOf(vendor).resume === 'ccfzf') return inDir(cwd, \`ccfzf --session ${q(id)} --kiosk\`);`
  - `buildOpenCommand`: хвост takeover — `resumeCommand(row.cwd, row.id, row.vendor)`; отказ навязанного (`:461`) — `if ((strategy === 'takeover' && !v.takeover) || (strategy === 'reptyr' && !v.reptyr)) return null;`; windows-ветка (`:476`) — `if (vendorOf(row).resume !== 'claude') return null;`.
  - `open-transport.js:108`: `if (row.live && !row.window && !vendorOf(row).secondProcess) return false;`.
- [ ] **Step 4:** `npm test` — PASS (включая тест `validateState` из Task 1).
- [ ] **Step 5:** Commit `refactor(open): стратегия и команды открытия по таблице вендоров`.

### Task 3: Меню `^K`

**Files:**
- Modify: `frontend-src/session-actions.js:26-60, 205-213, 265-282, 314-317, 335-338, 395-397`
- Test: `test/session-actions.test.js`

**Interfaces:**
- Consumes: `vendorOf`, `launchers` (Task 1).
- Produces: `launcherActions(row): Array<{id, label}>` (внутренняя) — `[]`, если нет `cwd` или `!transportApi.isSshRow(row)`; иначе `launchers().map(v => ({ id: \`${v.id}-new\`, label: \`Open in ${v.name}\` }))`.

- [ ] **Step 1: Тесты** в `session-actions.test.js`: существующие ожидания `codex-new`/`agy-new`/`codex-continue`/`agy-continue`, `reopen`, `attach`, `auto-compact` не менять. Добавить:

```js
test('неизвестный вендор: Continue есть, перехвата, reptyr и автокомпакта нет', () => {
  // закрытая ssh-строка { vendor: 'gemini', id, cwd, source: <ssh>, live: false } — есть { id: 'gemini-continue', label: 'Continue in gemini' };
  // живая с pid и disconnected: true — нет 'reopen', нет 'attach'; при cfg.autoCompact.enabled — нет 'auto-compact'.
});
test('Open in Codex/Antigravity стоят у ssh-строки любого вендора, порядок прежний', () => {
  // строки Claude, codex, gemini с cwd: id пунктов в порядке ['codex-new', 'agy-new'] сразу после действий папки.
});
```

- [ ] **Step 2:** `node --test test/session-actions.test.js` — FAIL на новых тестах.
- [ ] **Step 3: Код.** `codexNewAction`/`agyNewAction` → `launcherActions`, обе ветки (проект и сессия) — `forProject.push(...launcherActions(row))` / `actions.push(...launcherActions(row))`. Два `-continue` → один: `const v = vendorOf(row); if (row && v.continueItem && !row.live && row.id && row.cwd && !winLocal) actions.push({ id: \`${v.id}-continue\`, label: \`Continue in ${v.name}\` });`. `reopen` — `vendorOf(row).takeover` вместо `!isExternalVendorRow`; `attach` — `vendorOf(row).reptyr`; `auto-compact` — `vendorOf(row).autoCompact`. Doc-комментарии двух удалённых функций слить в один над `launcherActions` с прежними датами решений.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit `refactor(menu): пункты вендоров из таблицы`.

### Task 4: Отображение — метка, поиск, настройки

**Files:**
- Modify: `frontend-src/session-glyph.js:1122-1150`, `frontend-src/picker-filter.js:107`, `frontend-src/settings-form.js:125-129, 297`
- Test: `test/row-contract.test.js`, `test/agy-sessions.test.js`, `test/action-icons.test.js`, существующий тест `settings-form` (найти `grep -l vendorMark test/`)

**Interfaces:**
- Consumes: `vendorOf`, `marked` (Task 1).

- [ ] **Step 1: Тесты.** Существующие ожидания (`codex` / `Codex session`, `agy` / `Antigravity session`, поиск по `codex`, `agy`, `antigravity`, подписи настроек) не трогать. Добавить в `row-contract.test.js`:

```js
test('неизвестный вендор помечен словом даже в виде icon, знака у него нет', () => {
  const html = vendorNameHtml({ vendor: 'gemini' }, 'icon', 'dark');
  assert.match(html, /class="vname"/);
  assert.match(html, />gemini</);
  assert.doesNotMatch(html, /<img/);
});
test('поиск находит неизвестного вендора по его слову', () => { /* по образцу теста поиска codex в этом файле */ });
```

- [ ] **Step 2:** `node --test test/row-contract.test.js` — FAIL.
- [ ] **Step 3: Код.**
  - `vendorNameHtml`: `const v = vendorOf(session); if (!v.mark) return '';` слово — `v.id`, подсказка — `` `${v.name} session` ``; `src = iconsApi.imagesFor(theme)[\`${v.id}-new\`]`; вид `text` или нет `src` → текстовый span. Слово и подсказку — через `escapeHtml` (уже есть в файле).
  - `picker-filter.js:107`: девятый член стога — `${(v => v.mark ? \`${v.id} ${v.name.toLowerCase()}\` : '')(vendorOf(s))}` (вынести в локальную функцию `vendorWords(s)` рядом).
  - `settings-form.js`: подпись варианта — `` `Word (${marked().map(v => v.id).join(', ')})` ``; подпись поля — `` `Mark ${joinNames(marked().map(v => v.name))} sessions with` ``, где `joinNames(['A','B']) === 'A and B'`, `joinNames(['A','B','C']) === 'A, B and C'`. Подключить `vendors` тем же шимом, что `action-hotkey` в `settings-form.js:9`.
- [ ] **Step 4:** `npm test` — PASS.
- [ ] **Step 5:** Commit `refactor(row): метка, поиск и подписи настроек из таблицы вендоров`.

### Task 5: Rust — одна команда `vendor_new_mqtt`

**Files:**
- Modify: `src-tauri/src/manager_http.rs:20-27, 214-222, 414-415`, `src-tauri/src/mqtt.rs:61-70, 528-556, 799-802, 1316-1340`, `src-tauri/src/main.rs:2125-2206, 4218, 4649-4650`, `src-tauri/src/auto_compact.rs:194-198, 578-585`

**Interfaces:**
- Produces:
  - `manager_http::vendor_new_topic(vendor: &str) -> Option<&'static str>` — топик из `ROUTES`, равный `"/claude-{vendor}-new"`, иначе `None`.
  - `mqtt::vendor_new_payload(cwd: &str, place: Placement) -> String` — бывший `codex_new_payload`, тело то же.
  - `mqtt::vendor_new(broker: &Broker, base: &str, vendor: &str, cwd: &str, place: Placement) -> Result<(), String>`.
  - `manager_http::vendor_new(endpoint: &str, vendor: &str, cwd: &str, place: Placement) -> Result<(), String>`.
  - Обе при `vendor_new_topic(vendor) == None` — `Err(format!("unknown vendor: {vendor}"))` до запроса.
  - Tauri-команда `vendor_new_mqtt(app, vendor: String, cwd: String, base: Option<String>, http: Option<String>, no_autoplace: Option<bool>, poller)` — тело бывшей `codex_new_mqtt`, ошибки задачи `vendor_new_mqtt task failed: {e}`. Из JS: `invoke('vendor_new_mqtt', { vendor, cwd, base, http, noAutoplace })`.
- `ROUTES` не меняется.

- [ ] **Step 1: Тесты.**
  - `mqtt.rs`: тела `codex_new_body_is_cwd_and_placement` и `agy_new_body_...` → один тест на `vendor_new_payload` с прежними литералами тела; новый тест топиков литералами: `vendor_new_topic("codex") == Some("/claude-codex-new")`, `vendor_new_topic("agy") == Some("/claude-agy-new")`, `vendor_new_topic("gemini") == None`, `vendor_new_topic("focus") == None`.
  - `manager_http.rs:414-415`: `vendor_new("bad", "codex", "cwd", placement)` и `vendor_new("bad", "agy", ...)` с прежними путями; плюс `vendor_new("bad", "gemini", "cwd", placement) == Err("unknown vendor: gemini")`.
  - `main.rs:4649-4650`: две строки → `"async fn vendor_new_mqtt("`.
  - `auto_compact.rs` `codex_ne_kandidat`: добавить `{"vendor": "gemini"}` и `{"vendor": " codex "}` — пусто; `{"vendor": "claude"}` и `{"vendor": ""}` с прочими условиями — не пусто (по образцу соседних тестов-кандидатов).
- [ ] **Step 2:** `cd src-tauri && cargo test` — FAIL (нет функций).
- [ ] **Step 3: Код.** Функции по Interfaces; константы `CODEX_NEW_TOPIC`/`AGY_NEW_TOPIC` и пары `codex_*`/`agy_*` удалить; `invoke_handler` — `vendor_new_mqtt` вместо двух. `auto_compact.rs:198`: кандидат только если `vendor` (после `trim`, отсутствие = `""`) пустой или `"claude"`; комментарий — «автокомпакт только у Claude: `/compact` — команда Claude Code».
- [ ] **Step 4:** `cd src-tauri && cargo test` — PASS, без предупреждений сборки.
- [ ] **Step 5:** Commit `refactor(rust): vendor_new_mqtt вместо пары codex/agy`.

### Task 6: `sessions.html` и уборка предикатов

**Files:**
- Modify: `sessions.html:4661-4669, 5612-5685, 5933-5946`, `frontend-src/session-list.js:128-149, 714`
- Test: `test/hide-before-request.test.js:95-103`, `test/no-autoplace.test.js:70-80`, `test/agy-sessions.test.js:103`

**Interfaces:**
- Consumes: `vendorNewCommand` (Task 2), `launchers`, `vendorOf` (Task 1), команда `vendor_new_mqtt` (Task 5).
- Produces: `async function vendorNewHere(row, vendor, opts = {})` в `sessions.html` — тело бывшей `codexNewHere`; терминал — `openTerminalHere(row, cwd => window.OpenStrategy.vendorNewCommand(vendor, cwd))`; `invoke('vendor_new_mqtt', { vendor, cwd: dir, base, http, noAutoplace })`; ошибка 404/unsupported — `` `The manager cannot open ${window.Vendors.vendorOf(vendor).name} yet — update windows11-manager: ${e}` ``.

- [ ] **Step 1: Тесты.** В обоих тестах-харнессах `BRANCHES` пары `codexNewHere`/`agyNewHere` → одна запись `['vendorNewHere', 'vendor_new_mqtt', "'codex'"]`; харнесс научить необязательному третьему элементу — строке лишних аргументов, вставляемой сразу после `row` в `${name}(row, …)`. Проверить, что запрос несёт `vendor: 'codex'`. `agy-sessions.test.js:103`: искать в `SESSIONS_HTML` `vendorOf(row).name` и `window not found`.
- [ ] **Step 2:** `npm test` — FAIL (нет `vendorNewHere`).
- [ ] **Step 3: Код.**
  - `vendorNewHere` вместо двух функций, doc-комментарий один.
  - Разбор пунктов (`:5933-5946`): `const launcher = window.Vendors.launchers().find(v => id === \`${v.id}-new\`); if (launcher) { vendorNewHere(row, launcher.id); return; }` и `if (id === \`${window.Vendors.vendorOf(row).id}-continue\`) { openSession(row); return; }`.
  - Статус `none` (`:4665`): `const who = window.Vendors.vendorOf(row).name;`.
  - `session-list.js`: удалить `isCodexRow`, `isAgyRow`, `isExternalVendorRow` и их экспорт; перед этим `grep -rn "isCodexRow\|isAgyRow\|isExternalVendorRow" frontend-src sessions.html settings.html test` — пусто, кроме удаляемых строк. Комментарий у поля `vendor` (`:471-475`): читатель — `vendorOf` в `vendors.js`.
- [ ] **Step 4:** `npm test` и `cd src-tauri && cargo test` — PASS; `grep -rn "codex_new_mqtt\|agy_new_mqtt\|codexNewHere\|agyNewHere\|codexNewCommand\|agyNewCommand" frontend-src sessions.html src-tauri/src test` — пусто.
- [ ] **Step 5:** Commit `refactor(page): vendorNewHere и разбор пунктов по таблице вендоров`.

### Task 7: Правила и указатель

**Files:**
- Modify: `docs/rules/opening-sessions.md:622-679`, `docs/rules/list-rows.md:620-642`, `AGENTS.md` (строка указателя `opening-sessions.md`)

- [ ] **Step 1:** Правила про codex и «Open in Codex/Antigravity» переписать под таблицу: ссылки на `frontend-src/vendors.js`, флаги (`resume`, `secondProcess`, `takeover`, `reptyr`, `autoCompact`, `continueItem`, `launch`), `vendorNewCommand`, `vendorNewHere`, `vendor_new_mqtt`, `ROUTES` как список допустимых вендоров Rust; провод и даты решений сохранить. Добавить правило «Неизвестный вендор — запись по умолчанию»: что получает (продолжение через ccfzf, метка словом, `other` при кривом значении), чего нет (перехват, reptyr, автокомпакт, «Open in», Windows-продолжение), почему (ccfzf новее пикера не должен превращать чужую сессию в Claude), сторож — `test/vendors.test.js`. Отдельным абзацем — что ещё трогает четвёртый вендор (спека, раздел «Что добавление четвёртого вендора всё ещё трогает»).
- [ ] **Step 2:** `list-rows.md` — метка вендора: `vendorNameHtml` по флагу `mark`, неизвестный — словом.
- [ ] **Step 3:** `AGENTS.md`: счёт `opening-sessions.md` 21 → 22, в «О чём» добавить «таблица вендоров».
- [ ] **Step 4:** `npm test` — PASS (`no-private-data` в том числе).
- [ ] **Step 5:** Commit `docs(rules): таблица вендоров и неизвестный вендор`; `git push -u origin refactor/vendors-table`.

Выкатка на машины и PR — по слову head/coord, не в этом плане.
