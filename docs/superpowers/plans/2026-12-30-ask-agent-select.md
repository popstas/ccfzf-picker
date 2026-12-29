# Выбор агента в окне ask: план

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline). Шаги - чекбоксы.

**Goal:** задачу из окна ask можно отдать не только Claude, но и Codex или Antigravity.

**Architecture:** окно ask шлёт `session-open` с новым действием `terminal-agent-prompt`; менеджер выводит команду из шаблона «Open in Codex / Antigravity» и добавляет имя и промпт base64-ом; `ccfzf` кладёт промпт в файл и зовёт `claude-wt agent <v> --name --prompt-file`. Пути Claude не меняются.

**Tech Stack:** bash и Node (ccfzf), Node и vitest (windows11-manager), vanilla JS, Node `--test`, Rust/Tauri (пикер).

**Spec:** `docs/superpowers/specs/2026-12-30-ask-agent-select-design.md`

Три репо, в каждом ветка `feat/ask-agent-select`. Порядок выкатки (делает head): ccfzf → менеджер → пикер.

## Global Constraints

- Тела просьб и argv для Claude байт в байт прежние; `terminal-prompt` не менять.
- Всё видимое человеку - по-английски; строка отказа - `Model choice is for Claude only`.
- При каждом открытии окна ask - Claude; агент в черновик и `ui.json` не пишется.
- Codex / agy: нет кнопки `answer`, `background` всегда `false`, `model` и `effort` не передаются.
- Предел промпта - 8192 байта (`PROMPT_MAX_BYTES`), как у Claude.
- В удалённых командах нет `;`. `vendor/ccfzf` не бампать. Пункты `^K` «Open in …» не менять.

## Review Focus

1. Задача начинается с `-` (список) или состоит из одного слова (`review`) - codex получает её промптом (задача 1).
2. Выбрали codex, потом Claude при пресете с `answer` - `answer` у Claude снова нажат (задача 4).
3. Ctrl+Shift+Enter у codex без настроенной модели Ctrl+Enter - строка отказа, сессии нет (задача 4).
4. Смена проекта в открытом окне держит выбранного агента, новое открытие - Claude (задача 4).
5. Имя с `;` или `-` в начале из чужого тела - 400, окна нет (задача 3).

---

### Task 1: ccfzf - промпт из файла доходит первым сообщением

**Files:** `cli/lib/commands/agent.mjs` (`runCodex`); тест `tests/cli/msg-codex-agent.test.mjs`.

Проверено на codex 0.180: позиционный промпт `- fix the list` → `error: unexpected argument`, `review` → разбор как подкоманды; после `--` оба принимаются промптом. agy берёт `-i <значение>` флагом Go, ему правка не нужна.

- [ ] Падающий тест: `agent --prompt-file` с содержимым `- fix the list` и `review` - argv codex кончается на `'--', <текст>`; без `--prompt-file` argv прежний (`FIRST_PROMPT` без `--`).
- [ ] В `runCodex`: `'--'` перед промптом, только когда он из файла (`start.prompt !== null`).
- [ ] `node --test tests/cli/msg-codex-agent.test.mjs tests/cli/msg-codex.test.mjs tests/cli/session-spawn-codex.test.mjs` - зелёные. Старые проверки, ждущие argv без `--`, поправить.
- [ ] Commit `fix(agent): промпт codex из файла передаётся после --`.

### Task 2: ccfzf - `--name` и `--prompt-b64` у `--codex-new` / `--agy-new`

**Files:** `ccfzf` (шапка, `usage`, разбор флагов, ветки `agy_new` / `codex_new`); тесты `tests/test_codex_session_open.py`, `tests/test_agy_session_open.py`; `README.md`, `docs/claude-wt.md`.

**Produces:** `ccfzf --codex-new|--agy-new <dir> [--name N] [--prompt-b64 B]`.

Значения: `--name` непустое и не с `-`; `--prompt-b64` по `^[A-Za-z0-9+/]+={0,2}$`; оба только вместе с `--*-new`, иначе код 2 (`ccfzf: --name and --prompt-b64 go only with --codex-new or --agy-new`). Промпт декодируется в `mktemp "$HOME/.ccfzf/prompts/new-XXXXXX"` (там же, где промпты `session spawn`). Команда: `$CLAUDE_WT_CMD agent <v> [--name %q] [--prompt-file %q]`. У agy `--name` идёт и в `CCFZF_AGY_NAME`, и в заголовок окна.

- [ ] Падающие тесты (по обоим агентам): с флагами argv заглушки - `['agent', v, '--name', 'fix-login', '--prompt-file', F]`, содержимое `F` - исходный многострочный текст с кавычками и кириллицей; без флагов argv прежний; кривые значения и флаги без `--*-new` - код 2, заглушка не звана.
- [ ] Реализация, доки.
- [ ] `.venv/bin/python -m pytest tests/test_codex_session_open.py tests/test_agy_session_open.py` - зелёные.
- [ ] Commit `feat(ccfzf): имя и первый промпт у --codex-new и --agy-new`.

### Task 3: windows11-manager - действие `terminal-agent-prompt`

**Files:** `src/claude-wt/project-helpers.js`, `src/claude-wt/project.js`, `src/commands/claude-commands.js`; тесты рядом и `src/log-redact.test.js`; `docs/rules/codex-sessions.md`, `src/claude-wt/AGENTS.md`.

**Interfaces:**
- Consumes: `ccfzf --<v>-new <cwd> --name N --prompt-b64 B` (задача 2).
- Produces: `session-open {action:'terminal-agent-prompt', cwd, name|nameText+nameHead, prompt, agent:'codex'|'agy', terminal?, cursor?, noAutoplace?}` → `{action:'<agent>-new'}`.
- `agentPromptLaunch(cfg, id)`: `agentLaunch(cfg, id)`, где после `ccfzf --<v>-new '{cwd}'` стоит ` --name '{name}' --prompt-b64 {promptB64}`; такой команды нет (свой `launchCodex` другой формы) - `null`.
- Имя проверяет готовый `sessionNameProblem` (белый список, `session-name-helpers.js`) - итоговое, в том числе посчитанное из `nameText` или по каталогу.
- `openAgentInDir(id, {cwd, terminal, cursor, name, promptB64})`: с `promptB64` берёт `agentPromptLaunch`, без него всё прежнее. `null` от `agentPromptLaunch` - отказ с причиной, окна нет.
- Пикер для codex/agy заменяет в имени знаки вне этого списка на `-` (basename каталога `My Project` менеджер иначе отклонит).

Паритет с `terminal-prompt`: имя или `nameText`/`nameHead` (`suggestSessionName`), пустое имя - по каталогу (`sessionNameFor`, `reuseOpen: false`), `cursor`, `noAutoplace`, `terminal`, промпт через `promptFromRequest`. `guardOpen` не ставить (у `terminal-prompt` его нет: две задачи в один каталог законны). `model`, `effort`, `background` не читаются.

- [ ] Падающие тесты: команда зовёт `openAgentInDir` с base64 и именем; `nameText` даёт посчитанное имя; без `cwd`/`prompt`, чужой `agent` (`claude`, `zzz`), кривое имя - 400 и окна нет; `agentPromptLaunch` из живого вида шаблона (ssh, `--kiosk`); `openAgentInDir` подставляет имя с `'` экранированным; `redactBody` укорачивает `prompt` этого действия.
- [ ] Реализация, доки.
- [ ] `npm test` - зелёный (пропуск `bell-lua` известный).
- [ ] Commit `feat(claude-wt): задача новому codex и agy - terminal-agent-prompt`.

### Task 4: пикер - сборка промпта и окно ask

**Files:** `frontend-src/vendors.js`, `picker-ask.js`, `action-icons.js`, `features.js`; `sessions.html`; `web/phone.css`; тесты `test/vendors.test.js`, `picker-ask.test.js`, `ask-page.test.js`.

**Interfaces:**
- Поле вендора `skillSign`: claude `/`, codex `$`, agy `/`, незнакомый `/`; `Vendors.askAgents()` = Claude и `launchers()`.
- `buildPrompt(text, modifiers, on, {prompt, background, sign = '/'})`: при `sign: '$'` знак меняется у команд модификаторов и у команд шаблона пресета в начале строки; набранное человеком не трогается. `alone` считается по прежним `/`-именам.
- Страница: `askAgent` (`'claude'`), `askAgentModifiers()` = `askModifiers()` без `answer` у не-Claude; `presetOn` и `toggle` по-прежнему по `askModifiers()`.
- `invoke('new_session', {cwd, name, http, noAutoplace, prompt, background:false, openAnswer:false, agent})`; у Claude ключа `agent` нет и набор прежний.
- Кнопка `[data-agent-menu]` (значок агента, `title="Agent: <name>"`) перед `?`; список `#ask-agents` в потоке под рядом кнопок (окно низкое: всплывающий блок обрезался бы), высота учтена в `fitAsk`. Значки - `ActionIcons.imagesFor(theme)['<id>-new']`, для Claude добавить свой знак-звёздочку.

Поведение: агент сбрасывается на Claude в `closeAsk` и после удачной отправки; смена проекта его держит. Смена агента стирает строку ошибки. Ctrl+Enter и Ctrl+Shift+Enter у codex/agy - `Model choice is for Claude only`. Esc закрывает открытый список. Подсказка `?` без строк Ctrl+Enter, колонка пресетов без моделей. Имя `-head` узнаётся и по `$head-session`. Запись журнала `ask.agent`.

- [ ] Падающие тесты: `buildPrompt` с `sign:'$'` (`$create-task`, `$head-session autopilot autoclose`, `$session-close autoclose`, шаблон `router`; текст с `/x` цел); страница - пункты Review Focus 2-4, тело `new_session` для codex и agy, тело Claude прежнее.
- [ ] Реализация.
- [ ] `npm test` - зелёный.
- [ ] Commit `feat(ask): выбор агента Claude / Codex / Antigravity`.

### Task 5: пикер - отправка `agent` из Rust и телефона

**Files:** `src-tauri/src/requests.rs`, `manager_http.rs`, `main.rs`; `web/commands.js`; тесты там же и `test/web-server.test.js`.

**Interfaces:**
- `requests::open_agent_prompt_payload(cwd, name, prompt, agent, place)` → `{action:"terminal-agent-prompt", cwd, name, prompt, agent, cursor?, noAutoplace?}`.
- `manager_http::open_agent_prompt(endpoint, cwd, name, prompt, agent, place)` на `/claude-wt/session-open`.
- `new_session(…, agent: Option<String>)`: нет, `""`, `claude` - прежняя дорога; `codex`, `agy` - новая, без промпта - отказ; прочее - отказ. web - то же.

- [ ] Падающие тесты: тело Rust и web для codex (без `model`, `effort`, `background`, даже если пришли), чужой `agent` - отказ до менеджера, тела Claude прежние.
- [ ] Реализация.
- [ ] `npm test`; `bash ~/.claude/skills/rust-popstas-pc/scripts/rust-pc.sh test` и `clippy` из `src-tauri` - зелёные.
- [ ] Commit `feat(ask): agent в new_session`.

### Task 6: доки, снимок окна, PR

**Files:** `README.md`, `README_ru.md`, `docs/interface.md`, `docs/rules/opening-sessions.md`, `docs/rules/index.md` (счёт правил); факты - `claude-wt kb add` в свой worktree.

- [ ] Доки: кнопка, список, что у codex/agy другое, нужны новые ccfzf и менеджер. `docs/settings.md` - настроек не добавляется, не трогать.
- [ ] Страницу окна ask снять в браузере 900×640 с подставным мостом; снимок в `~/tmp/claude/`.
- [ ] Полные прогоны трёх репо, пуш, три PR.
