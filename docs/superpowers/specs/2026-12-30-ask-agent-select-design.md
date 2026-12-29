# Выбор агента в окне ask - дизайн

Утверждён 30.12.2026.

- Кнопка с значком агента справа в ряду кнопок, перед `?`; по клику список Claude / Codex / Antigravity. При каждом открытии окна - Claude, в черновик не пишется.
- Codex / agy:
  - команды кнопок: codex - `$create-task` и т. д., agy - `/...` как есть;
  - кнопки `answer` нет, настройка background не действует: скрытый старт этим агентам недоступен;
  - модель и effort пресета не передаются (берётся конфиг агента), подписи моделей в колонке скрыты;
  - Ctrl+Enter и Ctrl+Shift+Enter - отказ строкой «выбор модели только для Claude».
- ccfzf: `--codex-new|--agy-new <dir> [--name N] [--prompt-b64 B]` → `claude-wt agent <v> --name --prompt-file`.
- windows11-manager: новое действие `session-open` `terminal-agent-prompt` {cwd, name, prompt, agent}, команда выводится из `launchCodex` / `launchAgy`. Старый менеджер откажет вслух, а не откроет Claude.
- ccfzf-picker: кнопка и список, сборка промпта по агенту, `agent` в `new_session` (Rust и web), README и docs.

Отвергнуто: открывать пустого агента и класть текст в буфер (только пикер, ~40 строк) - вставлять руками; поле `agent` в `terminal-prompt` - старый менеджер молча откроет Claude.

Оценка: ~200 строк в трёх репозиториях.
