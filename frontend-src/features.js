/**
 * Каталог фич для журнала использования (`usage.jsonl`) и отчёта по нему.
 * В журнал уходят только id отсюда: имён действий, типов и сессий там нет.
 * Новая фича — запись сюда (`docs/rules/usage-log.md`).
 */
// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Features = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const hotkeyApi = typeof module === 'object' && module.exports
    ? require('./action-hotkey')
    : globalThis.ActionHotkey;
  const vendorsApi = typeof module === 'object' && module.exports
    ? require('./vendors')
    : globalThis.Vendors;

  /** Встроенная клавиша без действия строки — id фичи, которую она зовёт. */
  const KEY_FEATURES = {
    KeyK: 'menu.open', KeyP: 'mode.projects', KeyL: 'mode.local', KeyH: 'mode.history',
    KeyR: 'list.answers-key', KeyF: 'status.wide', KeyG: 'status.pin', KeyJ: 'status.cards', Comma: 'status.settings',
  };

  /** Набранный префикс поиска (`PickerMode.parseQuery`) → фича. */
  const MODE_FEATURES = {
    local: 'mode.local', remote: 'mode.remote', history: 'mode.history', projects: 'mode.projects',
    snapshots: 'mode.snapshots', answers: 'mode.answers', transcripts: 'search.transcripts',
  };

  /** id кнопки статуслайна → фича. */
  const STATUS_BUTTONS = {
    'sort-control': 'status.sort', 'tree-button': 'status.tree', 'wide-button': 'status.wide',
    'pin-button': 'status.pin', 'child-rows-button': 'status.child-rows', 'bell-button': 'status.bell',
    'settings-button': 'status.settings', 'keys-button': 'status.keys', 'cards-button': 'status.cards',
    'chat-button': 'chat.open', 'search-button': 'status.search',
  };

  /** Галки `TOGGLE_CHECKS` страницы: ключ и подпись. */
  const TOGGLES = {
    showId: 'id', showModel: 'model', showHotkey: 'hotkeys', showPrompt: 'prompt', showAnswer: 'answer',
    showPaths: 'project', showComment: 'comment', showTask: 'task', showTaskTitle: 'task title',
    showLetters: 'letters', showLastLetter: 'last letter', showSteps: 'steps', showStepText: 'step text',
    showEvent: 'events', showCost: 'cost', showContext: 'context', showCache: 'cache', showPrompts: 'prompts', showAge: 'last turn age',
    showWindow: 'window', showWindowHost: 'window host', showTodo: 'todo', onlyWindow: 'only windowed',
    showAll: 'show all', showDesktop: 'claude desktop', hideStale: 'hide dimmed',
    hideDimmedWindows: 'hide dimmed windows', dimStale: 'dim stale', dimProject: 'dim project',
    showTerminalIcon: 'terminal icon',
  };

  /** Булевы ключи `config.yaml`, о которых говорит отчёт. Прочее из конфига не печатается. */
  const CONFIG_FLAGS = [
    'localSource', 'onlyLive', 'hideOnBlur', 'listPersistent', 'listReopen', 'listZoneOpen', 'backgroundRefresh', 'editorSshRemote',
    'answersPersistent', 'answersReopen', 'answersZoneOpen', 'answersIncludeSeen', 'answersDimAnswered', 'answersAllowCommands', 'answersTaskSummary', 'taskStatusShow', 'taskStatusAuto', 'stepTypeColors',
    'autoCompact.enabled', 'autoCompact.extend', 'autoCompact.extendParents', 'autoCompact.extendAll', 'statusline.sortControl', 'statusline.menuHint',
    'scrim.narrow', 'scrim.wide',
  ];

  const toggleFeature = key => (TOGGLES[key]
    ? `toggle.${key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`)}`
    : '');

  /** `rare` — редкое по природе: месяц без вызова ещё не значит «не нужно». */
  const f = (id, name, rare) => ({ id, name, ...(rare && { rare: true }) });

  const FEATURES = [
    // Действия строки: клавиша и пункт `^K` — одна фича.
    ...hotkeyApi.BUILTIN_SHORTCUTS.filter(s => s.action).map(s => f(s.action, s.label)),
    ...vendorsApi.launchers().map(v => f(`${v.id}-new`, `Open in ${v.name}`)),
    ...vendorsApi.launchers().filter(v => v.continueItem).map(v => f(`${v.id}-continue`, `Continue in ${v.name}`)),
    f('show', 'Show (menu)'), f('answer', 'Answer (menu)'), f('autopilot', 'Autopilot on/off', true), f('pr', 'Open PR'), f('plan', 'Open plan'), f('spec', 'Open spec'),
    f('unsnooze', 'Unsnooze'), f('reopen', 'Reopen session', true), f('attach', 'Copy reptyr command', true),
    f('resume', 'Resume in terminal'), f('auto-compact', 'Auto-compact switch'),
    f('auto-extend', 'Auto extend'), f('auto-extend-stop', 'Stop auto extend'),
    f('close', 'Close session'), f('close-window', 'Close window', true),
    f('type', 'Project type'), f('tile', 'Tile windows'), f('cascade', 'Cascade windows'),
    f('open-remote', 'Open on the tracker machine'), f('restore', 'Restore snapshot', true),
    f('custom-action', 'Configured folder action'),

    f('menu.open', 'Session menu (^K, right click)'),
    f('mode.local', 'Local sessions (/l)'), f('mode.remote', 'Remote sessions (/r)'),
    f('mode.history', 'History (/h)'), f('mode.projects', 'Projects (/p)'),
    f('mode.snapshots', 'Snapshots (/s)', true), f('mode.answers', 'Answers typed as /a'),
    f('search.transcripts', 'Transcript search (*)'),

    f('list.open', 'Open a session (Enter, click)'), f('list.no-autoplace', 'Open without autoplacement'),
    f('list.open-project', 'Open a project row'), f('list.project-prompt', 'New session with a prompt (/p)'),
    f('list.tab-project', 'Tab: name the project'), f('list.fold', 'Fold a section or group'),
    f('list.drag', 'Drag sections'), f('list.child-dot', 'Child dot click'),
    f('list.waiting-line', 'Waiting sessions line'), f('list.click-answer', 'Answer by a click on a row'),
    f('list.answers-key', 'Answers from the list (^R)'), f('list.focus-search', '/ show or return to search'),
    f('list.move-block', 'Move between blocks (wide view)'), f('window.resize', 'Resize with Alt+arrows'),

    f('status.sort', 'Sort'), f('status.tree', 'Tree view'), f('status.wide', 'Wide view'),
    f('status.search', 'Search button'), f('status.pin', 'Pin window'), f('status.child-rows', 'Child rows'), f('status.bell', 'Bell'), f('status.cards', 'Card view'),
    f('status.settings', 'Settings', true), f('status.keys', 'Keyboard shortcuts', true),
    ...Object.entries(TOGGLES).filter(([key]) => key !== 'showTerminalIcon')
      .map(([key, label]) => f(toggleFeature(key), `Checkbox: ${label}`)),

    f('ask.send', 'Ask: start'), f('ask.send-model', 'Ask: start on the other model (Ctrl+Enter)'),
    f('ask.send-strong', 'Ask: start on the strong model (Ctrl+Shift+Enter)'),
    f('ask.modifier', 'Ask: modifier'), f('ask.preset', 'Ask: toggle preset'), f('ask.agent', 'Ask: agent'),
    f('ask.project', 'Ask: change project'), f('ask.command', 'Ask: / skill suggestion'),
    f('ask.mention', 'Ask: @ session mention'), f('ask.login', 'Ask: @ Telegram login'), f('ask.task', 'Ask: @ vault task'), f('ask.zoom', 'Ask: text size'),

    f('answers.mark', 'Answer: mark a choice (Shift)'),
    f('answers.send', 'Answer: send a choice'), f('answers.stay', 'Answer: send and stay'), f('answers.reply', 'Answer: free reply'),
    f('answers.own', 'Answer: own answer to a question'), f('answers.comment', 'Answer: comment on text'),
    f('answers.comment-edit', 'Answer: edit a comment'), f('answers.comment-delete', 'Answer: delete a comment'),
    f('answers.clarify', 'Answer: ask for details (?)'), f('answers.clarify-text', 'Answer: ask about selected text (?)'), f('answers.snooze', 'Answer: snooze'),
    f('answers.status', 'Answer: task status'), f('answers.false-call', 'Answer: false call'),
    f('answers.seen', 'Answer: mark seen (q)'), f('answers.next', 'Answer: next or previous session'),
    f('answers.page', 'Answer: page through history'), f('answers.end', 'Answer: close session (w)'),
    f('answers.open', 'Answer: go to the window (e)'), f('answers.dismiss', 'Answer: close (Esc)'),
    f('answers.zoom', 'Answer: text size'), f('answers.refresh', 'Answer: refresh'),
    f('answers.allow', 'Answer: allow a command'), f('answers.copy', 'Answer: copy code'),
    f('answers.compact', 'Answer: compact and send a prompt'),
    f('answers.compact-before-run', 'Answer: compact before running a plan'),
    f('answers.message-mark', 'Answer: mark a message'), f('answers.message-send', 'Answer: send a message'),
    f('answers.message-edit', 'Answer: edit a message'), f('answers.message-rewrite', 'Answer: rewrite a message'),
    f('answers.message-undo', 'Answer: undo a message change', true), f('answers.message-check', 'Answer: look for a sent message', true),
    f('answers.message-retry', 'Answer: ask Telegram about an addressee again', true),
    f('answers.link', 'Answer: open a link'), f('answers.summary', 'Answer: open a PR from the task summary'), f('answers.command', 'Answer: / skill suggestion'),
    f('answers.mention', 'Answer: @ session mention'), f('answers.login', 'Answer: @ Telegram login'), f('answers.task', 'Answer: @ vault task'),
    f('answers.deck', 'Answer: action from the deck'),
    f('answers.child-dot', 'Answer: child dot click'), f('answers.name', 'Answer: show in the list'),

    f('view.open', 'View: open a file'), f('view.zoom', 'View: zoom'),
    f('chat.open', 'Messages: open the window'), f('letters.open', 'Messages: open from the list'), f('chat.related', 'Messages: all or unrelated only'),
    f('chat.search', 'Messages: search'), f('chat.focus', 'Messages: go to the window'),
    f('login.sign-in', 'Sign-in request: Sign in', true), f('login.deny', 'Sign-in request: Deny', true),

    // Трей: `tray.<id пункта>` пишет Rust (`usage::tray`).
    f('tray.click', 'Tray: left click'), f('tray.middle-click', 'Tray: middle click'),
    f('tray.show', 'Tray: Show'), f('tray.show-projects', 'Tray: Projects'), f('tray.show-remote', 'Tray: Remote'),
    f('tray.show-history', 'Tray: History'), f('tray.show-snapshots', 'Tray: Snapshots', true),
    f('tray.tile', 'Tray: Tile windows'),
    f('tray.reopen-disconnected', 'Tray: Reopen disconnected sessions', true),
    f('tray.global-extend', 'Tray: Global Auto extend', true),
    f('tray.settings', 'Tray: Settings', true), f('tray.quit', 'Tray: Quit', true),

    f('hotkey.picker', 'Hotkey: sessions'), f('hotkey.projects', 'Hotkey: projects'),
    f('hotkey.history', 'Hotkey: history'), f('hotkey.answers', 'Hotkey: answers'),
    f('hotkey.tile', 'Hotkey: tile'), f('hotkey.group-layout', 'Hotkey: group layout'),
    f('hotkey.project', 'Hotkey: project'), f('hotkey.project-model', 'Hotkey: project on another model (Shift)'),
    f('hotkey.project-ask', 'Hotkey: task window (Win)'),
  ];

  const KNOWN = new Set(FEATURES.map(x => x.id));

  /**
   * Действие строки → фича. Пустая строка — не писать: `snooze` и `auto-extend`
   * считаются по выбранному сроку, `raise` есть только на телефоне.
   */
  function featureOf(actionId, configured = []) {
    if (configured.some(a => a.id === actionId)) return 'custom-action';
    if (String(actionId).startsWith('type:')) return 'type';
    return actionId !== 'snooze' && actionId !== 'auto-extend' && KNOWN.has(actionId) ? actionId : '';
  }

  const FOLD_KINDS = ['section', 'snapshot-day', 'sublist-group', 'tail', 'child-strip'];

  /** Что делает Enter или клик на строке (`choose` страницы). */
  function rowFeature(row, { noAutoplace, prompt } = {}) {
    if (FOLD_KINDS.includes(row.kind)) return 'list.fold';
    if (row.kind === 'snapshot' || (row.kind === 'snapshot-session' && !row.open)) return 'restore';
    if (row.kind === 'project' && prompt) return 'list.project-prompt';
    if (noAutoplace) return 'list.no-autoplace';
    return row.kind === 'project' ? 'list.open-project' : 'list.open';
  }

  /** Итог клавиши или клика в Answer (`applyAnswers`) → фича. */
  function answersFeature(out, stay = false) {
    if (out.older !== undefined || out.go === 'page') return 'answers.page';
    if (out.falseCall) return 'answers.false-call';
    if (out.send && stay) return 'answers.stay';
    if (out.send) return out.send.picks?.length ? 'answers.send' : 'answers.reply';
    if (out.end) return 'answers.end';
    if (out.status) return 'answers.status';
    if (out.write) return 'answers.own';
    if (out.seen) return 'answers.seen';
    if (out.mark) return 'answers.mark';
    const go = { next: 'answers.next', prev: 'answers.next', back: 'answers.dismiss', open: 'answers.open' };
    return go[out.go] || '';
  }

  return {
    FEATURES, KEY_FEATURES, MODE_FEATURES, STATUS_BUTTONS, TOGGLES, CONFIG_FLAGS,
    toggleFeature, featureOf, rowFeature, answersFeature,
  };
});
