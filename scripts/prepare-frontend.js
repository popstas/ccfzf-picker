// Tauri собирает статику из frontend/. Копирование, а не сборщик: файлы уже
// готовы к загрузке тегом <script>, и бандлер здесь ничего бы не улучшил.
// Пути считаются от самого скрипта, а не от текущего каталога: его зовут и
// из корня репозитория, и из сборки Tauri (src-tauri/), и из хука — а
// относительные пути молча собрали бы frontend/ не там, где его ищет Tauri.
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'frontend');

const FILES = [
  // Палитра обеих страниц. Не скрипт, но копируется тем же списком: забудь
  // его здесь — и окна поедут без единого цвета, молча.
  'frontend-src/theme.css',
  // Разметка markdown окон View и переписки.
  'frontend-src/md.css',
  // Перед state-shape: тот берёт Vendors из globalThis на загрузке.
  'frontend-src/vendors.js',
  'frontend-src/state-shape.js',
  'frontend-src/state-patch.js',
  'frontend-src/session-agent.js',
  'frontend-src/session-list.js',
  // Перед session-windows: тот берёт StaleItems из globalThis на загрузке.
  'frontend-src/stale-items.js',
  'frontend-src/session-windows.js',
  // После session-windows: берёт SessionWindows из globalThis на загрузке.
  'frontend-src/cache-warn.js',
  'frontend-src/open-transport.js',
  'frontend-src/session-groups.js',
  'frontend-src/status-groups.js',
  // Перед ui-state и config-shape: оба берут PickerAsk из globalThis на загрузке.
  'frontend-src/picker-ask.js',
  'frontend-src/ui-state.js',
  // Перед session-glyph и task-status: оба берут TurnColors из globalThis.
  'frontend-src/turn-colors.js',
  'frontend-src/session-glyph.js',
  // После session-windows и session-glyph: берёт оба из globalThis на загрузке.
  'frontend-src/taskbar-hide.js',
  'frontend-src/session-info.js',
  'frontend-src/path-map.js',
  'frontend-src/action-hotkey.js',
  // После action-hotkey и vendors: берёт их из globalThis на загрузке.
  'frontend-src/features.js',
  'frontend-src/key-reference.js',
  'frontend-src/session-actions.js',
  'frontend-src/config-shape.js',
  'frontend-src/picker-filter.js',
  'frontend-src/transcript-search.js',
  'frontend-src/picker-snapshots.js',
  'frontend-src/picker-mode.js',
  'frontend-src/picker-answers.js',
  // После picker-answers: берёт его из globalThis на загрузке.
  'frontend-src/picker-messages.js',
  // После picker-answers: берёт PickerAnswers из globalThis на загрузке.
  'frontend-src/deck.js',
  'frontend-src/answers-log.js',
  'frontend-src/task-status.js',
  'frontend-src/task-summary.js',
  'frontend-src/project-list.js',
  'frontend-src/zellij-list.js',
  'frontend-src/picker-list-sync.js',
  'frontend-src/open-strategy.js',
  'frontend-src/session-name.js',
  'frontend-src/session-tree.js',
  // После session-tree: берёт SessionTree.linkNodes из globalThis на загрузке.
  'frontend-src/session-snooze.js',
  'frontend-src/session-auto-extend.js',
  'frontend-src/claude-usage.js',
  'frontend-src/picker-selection.js',
  'frontend-src/terminal-presets.js',
  'frontend-src/settings-form.js',
  'frontend-src/action-icons.js',
  'frontend-src/picker-sections.js',
  'frontend-src/project-dim.js',
  'frontend-src/picker-panels.js',
  // Только view.html; после picker-answers: тот даёт ему markdown.
  'frontend-src/view-page.js',
  // Окно переписки и конверты списка; после picker-answers по той же причине.
  'frontend-src/chat-page.js',
  // Конверты списка; после chat-page.
  'frontend-src/session-letters.js',
  'frontend-src/session-steps.js',
];

fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'sessions.html'), path.join(OUT, 'index.html'));
fs.copyFileSync(path.join(ROOT, 'settings.html'), path.join(OUT, 'settings.html'));
fs.copyFileSync(path.join(ROOT, 'view.html'), path.join(OUT, 'view.html'));
fs.copyFileSync(path.join(ROOT, 'chat.html'), path.join(OUT, 'chat.html'));
fs.copyFileSync(path.join(ROOT, 'login.html'), path.join(OUT, 'login.html'));
for (const src of FILES) {
  fs.copyFileSync(path.join(ROOT, src), path.join(OUT, path.basename(src)));
}
console.log(`prepared ${FILES.length + 5} files`);
