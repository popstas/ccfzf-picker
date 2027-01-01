const { test } = require('node:test');
const assert = require('node:assert');
const {
  escapeHtml, statusDotHtml, formatAge, ageHtml, stateText, shortSessionId, stateHtml,
  sessionIdHtml, sessionName, hotkeyHtml, contextLevel, usageHtml, costHtml, formatTokens,
  shortPath, rowTitle, titleAttr, windowHostHtml, windowHtml,
  prNumber, prBadgeHtml, wordSet, hidesProject, projectLine, todoHtml, docsBadgeHtml,
  PROMPT_LEVELS, promptLevel, promptsHtml, commentHtml,
  todoText, projectCountHtml, projectCountText, projectColumnWidths,
  cacheRemainingSec, cacheLevel, cacheText,
  subagentModelShort, visibleSubagents, subagentRowHtml, subagentMoreHtml,
} = require('../frontend-src/session-glyph');

test('shortPath collapses the agent home directory, and survives a missing path', () => {
  // The list shows it too, not just the tooltip, so the rule lives in one place.
  assert.strictEqual(shortPath('/home/user/projects/x'), '~/projects/x');
  assert.strictEqual(shortPath('/home/someone'), '~');
  assert.strictEqual(shortPath('/opt/home/x'), '/opt/home/x');
  assert.strictEqual(shortPath(undefined), '');
});

test('escapeHtml neutralizes a hostile window title that tries to break out of an attribute and inject markup', () => {
  const hostile = 'Report" onmouseover="alert(1)"><script>alert(2)</script> & <img src=x onerror=alert(3)>';
  const out = escapeHtml(hostile);
  assert.strictEqual(
    out,
    'Report&quot; onmouseover=&quot;alert(1)&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt; &amp; &lt;img src=x onerror=alert(3)&gt;'
  );
  assert.ok(!out.includes('<script>'), 'must not leave an openable script tag');
  assert.ok(!out.includes('">'), 'must not leave a closed, escapable attribute');
});

test('escapeHtml leaves single quotes and other safe characters unchanged', () => {
  assert.strictEqual(escapeHtml("it's fine"), "it's fine");
});

test('escapeHtml coerces non-string input to a string first', () => {
  assert.strictEqual(escapeHtml(123), '123');
});

test('statusDotHtml paints each agent state its own colour class', () => {
  for (const state of ['active', 'question', 'idle']) {
    assert.strictEqual(
      statusDotHtml({ live: true, agentState: state }),
      `<div class="dot ${state}"></div>`
    );
  }
});

test('statusDotHtml paints "waiting for your input" as needing review, not as idle', () => {
  // The hook records the event; what it means is decided here. That
  // notification arrives a minute after the agent stopped, so the work is
  // finished and unread — the same thing a stop means.
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'idle', agentEvent: 'attention' }),
    '<div class="dot review"></div>'
  );
});

test('statusDotHtml greys out a waiting session once its window was focused', () => {
  // Focus is the only honest "I looked at it" signal there is — the same one
  // Windows itself uses to drop the taskbar highlight.
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'idle', agentEvent: 'attention', agentSeen: true }),
    '<div class="dot idle"></div>'
  );
});

test('statusDotHtml keeps a waiting session orange while it is unseen', () => {
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'idle', agentEvent: 'attention', agentSeen: false }),
    '<div class="dot review"></div>'
  );
});

test('statusDotHtml lets being seen mute a pending question', () => {
  // Looking at the window does not answer the question — the agent stays
  // blocked — but a list that keeps calling after you have been there stops
  // meaning anything, so focus wins here too.
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'question', agentEvent: 'attention', agentSeen: true }),
    '<div class="dot idle"></div>'
  );
});

test('statusDotHtml keeps an unseen question yellow', () => {
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'question', agentEvent: 'attention', agentSeen: false }),
    '<div class="dot question"></div>'
  );
});

test('statusDotHtml leaves idle grey when it did not come from a notification', () => {
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'idle', agentEvent: 'tool-done' }),
    '<div class="dot idle"></div>'
  );
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'idle' }),
    '<div class="dot idle"></div>'
  );
});

test('statusDotHtml falls back to idle for a live session with no agent state', () => {
  // The hook may not be installed, or may not have fired yet. Green would
  // claim the agent is working right now, which is exactly what is unknown.
  assert.strictEqual(
    statusDotHtml({ live: true }),
    '<div class="dot idle"></div>'
  );
});

test('statusDotHtml ignores an agent state it does not know', () => {
  // The state file is written by another process on another machine; an
  // unknown string must not become a CSS class of its own.
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'exploded' }),
    '<div class="dot idle"></div>'
  );
});

test('statusDotHtml marks a remembered-but-closed session closed', () => {
  assert.strictEqual(
    statusDotHtml({ live: false }),
    '<div class="dot closed"></div>'
  );
});

test('statusDotHtml keeps a closed session closed even when a state lingers', () => {
  // The window is gone; the last state the agent wrote before it went says
  // nothing about now.
  assert.strictEqual(
    statusDotHtml({ live: false, agentState: 'active' }),
    '<div class="dot closed"></div>'
  );
});

test('statusDotHtml treats a missing open flag as closed rather than open', () => {
  // Defaulting the other way would paint a dead slot green, which is the one
  // thing the dot exists to tell apart.
  assert.strictEqual(statusDotHtml({}), '<div class="dot closed"></div>');
});

test('statusDotHtml survives a missing session object', () => {
  assert.strictEqual(statusDotHtml(undefined), '<div class="dot closed"></div>');
});

test('statusDotHtml ignores the geometry fields the row no longer draws', () => {
  const session = {
    live: true,
    agentState: 'active',
    bounds: { x: 100, y: 50, width: 200, height: 100 },
    monitorBounds: { x: 0, y: 0, width: 1000, height: 500 },
  };
  assert.strictEqual(statusDotHtml(session), '<div class="dot active"></div>');
});

const NOW = 1785600000;

test('formatAge steps through seconds, minutes, hours and days', () => {
  assert.strictEqual(formatAge(NOW, NOW), '0s');
  assert.strictEqual(formatAge(NOW - 31, NOW), '31s');
  assert.strictEqual(formatAge(NOW - 59, NOW), '59s');
  assert.strictEqual(formatAge(NOW - 60, NOW), '1m');
  assert.strictEqual(formatAge(NOW - 59 * 60, NOW), '59m');
  assert.strictEqual(formatAge(NOW - 3600, NOW), '1h');
  assert.strictEqual(formatAge(NOW - 23 * 3600, NOW), '23h');
  assert.strictEqual(formatAge(NOW - 86400, NOW), '1d');
  assert.strictEqual(formatAge(NOW - 3 * 86400, NOW), '3d');
});

test('formatAge keeps the minutes past an hour', () => {
  // Час без минут отвечал «больше часа» на вопрос «сколько уже идёт ход»: и
  // 1h01m, и 1h59m читались одинаково. Ход длиной в час — обычное дело у
  // цикла /do и у ветки субагентов, то есть разрешение теряется ровно там,
  // где на колонку и смотрят.
  assert.strictEqual(formatAge(NOW - 3600 - 5 * 60, NOW), '1h 5m');
  assert.strictEqual(formatAge(NOW - 3600 - 59 * 60, NOW), '1h 59m');
  assert.strictEqual(formatAge(NOW - 23 * 3600 - 40 * 60, NOW), '23h 40m');
});

test('formatAge drops the minutes when there are none', () => {
  // `1h 0m` — три лишних знака про ничто, а колонка узкая.
  assert.strictEqual(formatAge(NOW - 3600, NOW), '1h');
  assert.strictEqual(formatAge(NOW - 2 * 3600 - 30, NOW), '2h');
});

test('formatAge returns nothing for a session that never reported activity', () => {
  assert.strictEqual(formatAge(null, NOW), '');
  assert.strictEqual(formatAge(0, NOW), '');
  assert.strictEqual(formatAge(undefined, NOW), '');
});

test('formatAge clamps a timestamp from the future to zero', () => {
  // Clocks on the two machines need not agree, and a negative age would
  // render as "-2m".
  assert.strictEqual(formatAge(NOW + 120, NOW), '0s');
});

test('rowTitle shortens the agent home directory to a tilde', () => {
  // It is the same for every session and eats a third of the line.
  assert.strictEqual(
    rowTitle({ cwd: '/home/user/projects/python/telegram-assistant' }),
    '~/projects/python/telegram-assistant'
  );
  // The user name is not hard-coded: agents live on other machines too.
  assert.strictEqual(rowTitle({ cwd: '/home/someone/x' }), '~/x');
  // Anything that is not a home directory is left alone.
  assert.strictEqual(rowTitle({ cwd: '/opt/home/x' }), '/opt/home/x');
});

test('rowTitle puts the user prompt above the agent summary', () => {
  assert.strictEqual(
    rowTitle({
      cwd: '/home/user',
      agentPrompt: 'добавь тесты',
      agentDescription: 'Готово.',
    }),
    '~\n\nдобавь тесты\nГотово.'
  );
});

test('rowTitle separates the path from what the agent last said with a blank line', () => {
  assert.strictEqual(
    rowTitle({ cwd: '/home/user', agentDescription: 'Закоммитил — ea527f0', agentMessage: 'Claude needs your permission' }),
    '~\n\nЗакоммитил — ea527f0\nClaude needs your permission'
  );
});

test('rowTitle shows the description a working session came with', () => {
  // Свежей сводки у неё нет: ход ещё идёт. Подставить последнюю — дело
  // sessionDescription (session-agent.js) на сборке строки; здесь строка только
  // показывается, сырые summary / lastSummary подсказка не склеивает, чтобы не
  // разойтись с той склейкой.
  assert.strictEqual(
    rowTitle({ cwd: '/home/user', agentSummary: '', agentDescription: 'Оба сделано.' }),
    '~\n\nОба сделано.'
  );
});

test('rowTitle drops the idle notification', () => {
  // 'waiting for your input' rides on every rested session and pushes out the
  // thing the tooltip is opened for. What it used to disambiguate — yellow dot
  // versus grey — the status says on its own now.
  assert.strictEqual(
    rowTitle({ cwd: '/home/user', agentMessage: 'Claude is waiting for your input' }),
    '~'
  );
});

test('rowTitle drops whichever part is missing', () => {
  assert.strictEqual(rowTitle({ cwd: '/home/user' }), '~');
  assert.strictEqual(rowTitle({ agentMessage: 'Claude needs your permission' }), 'Claude needs your permission');
  // Без пути пустая строка впереди не нужна — отбивать не от чего.
  assert.strictEqual(rowTitle({ agentDescription: 'Оба сделано.' }), 'Оба сделано.');
  assert.strictEqual(rowTitle({}), '');
  assert.strictEqual(rowTitle(undefined), '');
});

test('titleAttr omits the attribute entirely when there is nothing to say', () => {
  // An empty title= paints a blank tooltip box on hover, which is worse than
  // no tooltip at all.
  assert.strictEqual(titleAttr({}), '');
  assert.strictEqual(titleAttr(undefined), '');
});

test('titleAttr escapes a message that would break out of the attribute', () => {
  const out = titleAttr({ agentMessage: 'say "hi" <script>alert(1)</script>' });
  assert.strictEqual(
    out,
    ' title="say &quot;hi&quot; &lt;script&gt;alert(1)&lt;/script&gt;"'
  );
  assert.ok(!out.includes('<script>'), 'must not leave an openable script tag');
});

test('ageHtml always emits the element so the column cannot jump', () => {
  assert.strictEqual(ageHtml({ lastActivity: NOW - 7200 }, NOW), '<div class="age">2h</div>');
  assert.strictEqual(ageHtml({}, NOW), '<div class="age"></div>');
  assert.strictEqual(ageHtml(undefined, NOW), '<div class="age"></div>');
});

test('ageHtml shows the running turn, not the seconds since the last tool call', () => {
  // Работающая сессия дёргает хук десятки раз в минуту, поэтому lastActivity у
  // неё всегда «now» — вопрос «сколько уже крутится команда» отвечает turnAt.
  const working = { agentState: 'active', agentTurnAt: NOW - 570, lastActivity: NOW - 4 };
  assert.strictEqual(ageHtml(working, NOW), '<div class="age">9m</div>');
  // Ход кончился — колонка снова про активность: отметка хода остаётся стоять
  // на прошлом промпте, и показывать её у отдохнувшей сессии значило бы врать.
  assert.strictEqual(
    ageHtml({ agentState: 'review', agentTurnAt: NOW - 570, lastActivity: NOW - 7200 }, NOW),
    '<div class="age">2h</div>'
  );
  // Сессия старше правки в хуке: поля нет, колонка прежняя.
  assert.strictEqual(
    ageHtml({ agentState: 'active', lastActivity: NOW - 300 }, NOW),
    '<div class="age">5m</div>'
  );
});

test('contextLevel brightens at fifteen, warns at twenty and turns hot at thirty', () => {
  // Границы включающие: ровно 20 — это уже предупреждение, а не последняя
  // спокойная строка.
  assert.strictEqual(contextLevel(14), '');
  assert.strictEqual(contextLevel(15), 'bright');
  assert.strictEqual(contextLevel(19), 'bright');
  assert.strictEqual(contextLevel(20), 'warn');
  assert.strictEqual(contextLevel(29), 'warn');
  assert.strictEqual(contextLevel(30), 'hot');
});

test('contextLevel берёт пороги из конфига, ноль выключает ступень', () => {
  const levels = { bright: 0, warn: 50, hot: 70 };
  assert.strictEqual(contextLevel(20, levels), '');
  assert.strictEqual(contextLevel(55, levels), 'warn');
  assert.strictEqual(contextLevel(70, levels), 'hot');
  // Нуля у красного нет: «от нуля процентов» покрасило бы весь список.
  assert.strictEqual(contextLevel(0, { bright: 0, warn: 0, hot: 0 }), '');
});

test('usageHtml красит контекст по порогам из опций', () => {
  assert.ok(usageHtml({ agentContextPct: 17, agentCostUsd: 1 }).includes('class="ctx bright"'));
  assert.ok(usageHtml({ agentContextPct: 20, agentCostUsd: 1 },
    { contextLevels: { bright: 25, warn: 30, hot: 40 } }).includes('<span class="ctx">20%</span>'));
});

test('usageHtml держит в колонке только контекст: стоимость ушла в угол', () => {
  assert.strictEqual(
    usageHtml({ agentContextPct: 13, agentCostUsd: 2 }),
    '<div class="usage"><span class="ctx">13%</span></div>'
  );
  assert.ok(usageHtml({ agentContextPct: 47, agentCostUsd: 2 }).includes('class="ctx hot"'));
});

test('usageHtml печатает ноль, а не прячет его', () => {
  // Раньше ноль значил «данных нет» и колонка у такой сессии пустовала. На
  // глаз это читалось как поломка отрисовки: у соседей цифры есть, тут пусто.
  // Различить «ноль» и «неизвестно» всё равно нечем, и «0%» честнее пустоты.
  assert.strictEqual(usageHtml({ agentContextPct: 0, agentCostUsd: 2 }),
    '<div class="usage"><span class="ctx">0k</span></div>');
  assert.strictEqual(usageHtml({}), '<div class="usage"><span class="ctx">0k</span></div>');
  assert.strictEqual(usageHtml(undefined), '<div class="usage"><span class="ctx">0k</span></div>');
  // Тот же ноль — у стоимости в углу.
  assert.strictEqual(costHtml({}), '<span class="cost">$0</span>');
  assert.strictEqual(costHtml(undefined), '<span class="cost">$0</span>');
});

test('выключенный чекбокс по-прежнему убирает свою величину', () => {
  const noCost = usageHtml({ agentCostUsd: 0, agentContextPct: 0 }, { showCost: false });
  assert.doesNotMatch(noCost, /\$/);
  assert.match(noCost, /0k/);
  assert.strictEqual(costHtml({ agentCostUsd: 2 }, false), '');
  assert.strictEqual(usageHtml({}, { showContext: false, showCache: false }), '');
});

test('costHtml: своя стоимость целиком, как её отдал статуслайн', () => {
  assert.strictEqual(costHtml({ agentCostUsd: 3 }), '<span class="cost">$3</span>');
  // Нечисло — ноль, а не «$undefined»: поле пишет чужой репозиторий.
  assert.strictEqual(costHtml({ agentCostUsd: 'x' }), '<span class="cost">$0</span>');
});

// ── Таймер кеша промпта ────────────────────────────────────────────────────
//
// Кеш живёт час от последнего ответа ассистента. Запас в 5 секунд — как у
// виджета cache-timer в ccstatusline: вызов, ушедший в последнюю секунду,
// кеш уже не застанет.

test('cacheRemainingSec считает остаток от метки ответа', () => {
  assert.strictEqual(cacheRemainingSec({ agentCacheAt: 1000 }, 1600), 3600 - 5 - 600);
});

test('cacheRemainingSec молчит у работающей сессии: кеш освежает каждый вызов', () => {
  assert.strictEqual(cacheRemainingSec({ agentCacheAt: 1000, agentState: 'active' }, 1600), null);
});

test('cacheRemainingSec идёт и пока сессия ждёт человека', () => {
  // Вопрос и разрешение — ровно то время, когда кеш остывает незаметно.
  assert.strictEqual(cacheRemainingSec({ agentCacheAt: 1000, agentState: 'question' }, 1600), 2995);
  assert.strictEqual(cacheRemainingSec({ agentCacheAt: 1000, agentState: 'review' }, 1600), 2995);
});

test('cacheRemainingSec молчит без метки и у истёкшего кеша', () => {
  assert.strictEqual(cacheRemainingSec({}, 1600), null);
  assert.strictEqual(cacheRemainingSec(undefined, 1600), null);
  assert.strictEqual(cacheRemainingSec({ agentCacheAt: 1000 }, 1000 + 3595), null);
});

test('cacheRemainingSec не поднимается выше часа, если часы машин разошлись', () => {
  // Метка приезжает с машины агента, `now` — с машины пикера.
  assert.strictEqual(cacheRemainingSec({ agentCacheAt: 1120 }, 1000), 3595);
});

test('cacheLevel: серый, жёлтый меньше 30 минут, красный меньше 15', () => {
  assert.strictEqual(cacheLevel(1801), '');
  assert.strictEqual(cacheLevel(1800), '');
  assert.strictEqual(cacheLevel(1799), 'warn');
  assert.strictEqual(cacheLevel(900), 'warn');
  assert.strictEqual(cacheLevel(899), 'hot');
});

test('cacheText: целые минуты вверх, последняя минута — 1m, а не 0m', () => {
  assert.strictEqual(cacheText(3595), '60m');
  // Больше 59 минут — уже 60: свежий кеш читается «полным часом» (Стас).
  assert.strictEqual(cacheText(59 * 60 + 1), '60m');
  assert.strictEqual(cacheText(59 * 60), '59m');
  assert.strictEqual(cacheText(30), '1m');
});

test('usageHtml ставит таймер кеша первым, перед контекстом', () => {
  assert.strictEqual(
    usageHtml({ agentContextPct: 13, agentCostUsd: 2, agentCacheAt: 1000 }, {}, 3000),
    '<div class="usage"><span class="cache warn">27m</span>'
      + ' · <span class="ctx">13%</span></div>'
  );
  // Во время хода таймера нет — остаётся один контекст без лишнего разделителя.
  assert.strictEqual(
    usageHtml({ agentState: 'active', agentContextPct: 13, agentCacheAt: 1000 }, {}, 3000),
    '<div class="usage"><span class="ctx">13%</span></div>'
  );
});

test('usageHtml без метки кеша рисует то же, что и раньше', () => {
  assert.strictEqual(usageHtml({ agentContextPct: 13, agentCostUsd: 2 }, {}, 3000),
    '<div class="usage"><span class="ctx">13%</span></div>');
});

test('выключенный таймер кеша убирает свою величину, все три — колонку', () => {
  const html = usageHtml({ agentCacheAt: 1000 }, { showCache: false }, 1600);
  assert.doesNotMatch(html, /class="cache/);
  assert.strictEqual(
    usageHtml({ agentCacheAt: 1000 }, { showContext: false, showCache: false }, 1600), '');
  // Одна галка таймера держит колонку сама.
  assert.strictEqual(
    usageHtml({ agentCacheAt: 1000 }, { showContext: false }, 1600),
    '<div class="usage"><span class="cache">50m</span></div>');
});

test('stateText shows the state and the event that produced it', () => {
  // Neither half is enough on its own: review comes from both stop and fail,
  // and attention arrives for both a question and an idle notice.
  assert.strictEqual(
    stateText({ live: true, agentState: 'idle', agentEvent: 'attention' }),
    'idle · attention'
  );
  assert.strictEqual(
    stateText({ live: true, agentState: 'review', agentEvent: 'stop' }),
    'review · stop'
  );
});

test('stateText drops the event when it just repeats the state', () => {
  assert.strictEqual(stateText({ live: true, agentState: 'active', agentEvent: 'active' }), 'active');
  assert.strictEqual(stateText({ live: true, agentState: 'active' }), 'active');
});

test('stateText says nothing for a closed session or one with no state', () => {
  assert.strictEqual(stateText({ live: false, agentState: 'active', agentEvent: 'tool-done' }), '');
  assert.strictEqual(stateText({ live: true }), '');
  assert.strictEqual(stateText(undefined), '');
});

test('stateHtml always emits the element so the age column cannot jump', () => {
  assert.strictEqual(
    stateHtml({ live: true, agentState: 'active', agentEvent: 'tool-done' }),
    '<div class="state">active · tool-done</div>'
  );
  assert.strictEqual(stateHtml({ live: false }), '<div class="state"></div>');
});

test('stateHtml escapes an event string it did not choose', () => {
  const out = stateHtml({ live: true, agentState: 'idle', agentEvent: '<script>alert(1)</script>' });
  assert.ok(!out.includes('<script>'), 'must not leave an openable script tag');
});

test('statusDotHtml keeps a stopped session orange until its window is focused', () => {
  // stop and fail write review straight away; the "waiting for your input"
  // notice says the same thing a minute later. One meaning, one colour, and
  // both are cleared by the same thing — looking at the window.
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'review', agentEvent: 'stop' }),
    '<div class="dot review"></div>'
  );
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'review', agentEvent: 'stop', agentSeen: true }),
    '<div class="dot idle"></div>'
  );
});

// Раньше id и событие делили одну колонку: выключенное событие показывало id.
// Теперь у каждого свой чекбокс, и они независимы — в том числе оба сразу.
//
// Элемент строчный (`span`), а не блочный: id переехал из правой группы
// колонок в строку имени, а там соседи — подписи (`wname`, `pr`), и блок
// сломал бы им ряд.
test('sessionIdHtml is its own toggle, independent of the event one', () => {
  const session = { live: true, id: 'e8afde49-4254-4c64-970e-46c05bf5d516', agentState: 'active' };
  assert.strictEqual(sessionIdHtml(session, true), '<span class="sid">e8af</span>');
  assert.strictEqual(sessionIdHtml(session, false), '');
  assert.strictEqual(sessionIdHtml(session), '', 'id занимает место — по умолчанию выключен');
  assert.strictEqual(stateHtml(session, true), '<div class="state">active</div>');
});

// Выключенный чекбокс убирает колонку сразу у всего списка, и распорка под неё
// не нужна — в отличие от строки, у которой просто нет данных.
test('a toggled-off column leaves no element behind', () => {
  const session = { live: true, agentState: 'active', agentContextPct: 13, agentCostUsd: 2 };
  assert.strictEqual(stateHtml(session, false), '');
  assert.strictEqual(usageHtml(session, { showContext: false, showCache: false }), '');
  assert.strictEqual(
    usageHtml(session, { showCost: false, showContext: true }),
    '<div class="usage"><span class="ctx">13%</span></div>'
  );
  // Одна галка стоимости колонку не держит: её место в углу, а колонка из
  // одного пустого div'а стояла бы у каждой строки зря.
  assert.strictEqual(usageHtml(session, { showCost: true, showContext: false, showCache: false }), '');
  assert.strictEqual(costHtml(session, true), '<span class="cost">$2</span>');
  assert.strictEqual(costHtml(session, false), '');
});

// Заголовок диалога рисуется и из строки списка (есть и title, и label), и из
// ответа меню действий (только label). Скобки с id в него больше не приезжают:
// их не приписывает и labelSessions.
test('sessionName takes whatever name the caller has', () => {
  assert.strictEqual(sessionName({ title: 'ExpertizeMe', label: 'ExpertizeMe' }), 'ExpertizeMe');
  assert.strictEqual(sessionName({ label: 'ExpertizeMe' }), 'ExpertizeMe');
  assert.strictEqual(sessionName({ title: 'build (nightly)' }), 'build (nightly)');
  // Имени нет вовсе — остаётся id: пустой заголовок ничего не сообщает.
  assert.strictEqual(sessionName({ label: '', id: 'ea567ed1-4308' }), 'ea567ed1-4308');
  assert.strictEqual(sessionName(undefined), '');
});

// Хоткей проекта — подпись в строке имени, а не колонка справа: колонкой он
// побывал между двумя правками, и обратно её ловит именно этот сторож. Пустой
// подписи не остаётся вовсе: сдвигать ей нечего (колонок рядом нет), а
// растянуть строку имени лишним отступом она могла бы.
test('hotkeyHtml is a badge in the name line, nothing at all without a key', () => {
  assert.strictEqual(hotkeyHtml({ hotkey: '^F12' }, true), '<span class="hk">^F12</span>');
  assert.strictEqual(hotkeyHtml({}, true), '');
  assert.strictEqual(hotkeyHtml({ hotkey: '' }, true), '');
  assert.strictEqual(hotkeyHtml(undefined, true), '');
  assert.strictEqual(hotkeyHtml({ hotkey: '^F12' }), '<span class="hk">^F12</span>');
  assert.strictEqual(hotkeyHtml({ hotkey: '^F12' }, false), '');
});

// Занятый хоткей обязан быть виден: до этой правки отказ регистрации стоил
// строки в stderr, которого у приложения из трея не читает никто, — и клавиша,
// отобранная соседом по системе, выглядела как сломанный конфиг.
test('незарегистрированный хоткей помечен в подписи', () => {
  const html = hotkeyHtml({ hotkey: 'Ctrl+F11', hotkeyTaken: true });
  assert.match(html, /class="hk taken"/);
  assert.match(html, /Ctrl\+F11/);
});

test('shortSessionId names the agent that is writing, not the one it forked from', () => {
  assert.strictEqual(shortSessionId({ id: 'parent-id', agentSessionId: 'child-id-1234' }), 'chil');
  assert.strictEqual(shortSessionId({ id: 'parent-id-9999' }), 'pare');
  assert.strictEqual(shortSessionId(undefined), '');
});

test('stateText marks a session whose work moved to a background agent', () => {
  // Окно закрыто, а работа идёт: `claude agents` уводит сессию в форк без
  // своего окна, и «закрыто» про него ничего не сообщает.
  assert.strictEqual(
    stateText({ live: false, agentBackground: true, agentState: 'active', agentEvent: 'tool-done' }),
    'bg active · tool-done'
  );
  assert.strictEqual(
    stateText({ live: false, agentBackground: false, agentState: 'active' }),
    ''
  );
});

test('prNumber takes the number from the tail of a pull request url', () => {
  assert.strictEqual(prNumber('https://github.com/popstas/ccfzf/pull/3'), '3');
  assert.strictEqual(prNumber('https://github.com/popstas/ccfzf/pull/128'), '128');
});

test('prNumber returns an empty string for anything else', () => {
  assert.strictEqual(prNumber('https://github.com/popstas/ccfzf/issues/3'), '');
  assert.strictEqual(prNumber(''), '');
  assert.strictEqual(prNumber(undefined), '');
});

test('prNumber rejects a payload hidden inside the owner/repo segment, not just after the number', () => {
  // Ссылка уходит в команду открытия браузера без экранирования: `[^/]+`
  // пропускал бы что угодно, кроме слэша, включая эти символы внутри сегмента.
  assert.strictEqual(prNumber('https://github.com/a&whoami/b/pull/1'), '');
  assert.strictEqual(prNumber('https://github.com/a/b|whoami/pull/1'), '');
  assert.strictEqual(prNumber('https://github.com/a"whoami/b/pull/1'), '');
  assert.strictEqual(prNumber('https://github.com/a b/whoami/pull/1'), '');
  assert.strictEqual(prNumber('https://github.com/a\nwhoami/b/pull/1'), '');
});

test('prBadgeHtml renders the badge only for sessions with a pull request', () => {
  assert.strictEqual(
    prBadgeHtml({ pr_url: 'https://github.com/popstas/ccfzf/pull/3' }),
    '<span class="pr">↗ #3</span>',
  );
  assert.strictEqual(prBadgeHtml({ pr_url: '' }), '');
  assert.strictEqual(prBadgeHtml({}), '');
});

// ── колонка с машиной чужого окна ───────────────────────────────────────────
test('машина чужого окна выводится с подсказкой', () => {
  const html = windowHostHtml({ windowHost: 'mac-host', window: { host: 'mac-host' } });
  assert.match(html, /mac-host/);
  assert.match(html, /title="Window is on mac-host"/);
});

test('без чужой машины остаётся пустой элемент, а не пропуск', () => {
  // Правые колонки стоят друг за другом, и дырка сдвинула бы соседние строки.
  assert.strictEqual(windowHostHtml({ windowHost: '' }), '<div class="winhost"></div>');
});

test('windowHost без записи окна ничего не рисует', () => {
  // С двумя источниками windowHost ставится и без окна вовсе (ambiguous в
  // session-list.js) — просто по имени источника. «Window is on <host>» тогда
  // было бы неправдой: окна там нет, только чужая сессия без трекера.
  assert.strictEqual(
    windowHostHtml({ windowHost: 'remote-host', window: null, windows: [] }),
    '<div class="winhost"></div>',
  );
});

test('выключенная галка убирает колонку целиком', () => {
  assert.strictEqual(windowHostHtml({ windowHost: 'mac-host', window: { host: 'mac-host' } }, false), '');
});

test('имя машины экранируется', () => {
  // Строка приезжает из файла, написанного на чужой машине.
  assert.ok(!windowHostHtml({ windowHost: '<b>x', window: { host: '<b>x' } }).includes('<b>'));
});

// ── basename проекта под именем строки ──────────────────────────────────────

test('ccfzf_picker совпадает с ccfzf-picker', () => {
  assert.strictEqual(hidesProject('ccfzf_picker', '/x/ccfzf-picker'), true);
  assert.strictEqual(projectLine('ccfzf_picker', '/x/ccfzf-picker'), '');
});

test('mac-wezterm показывает basename', () => {
  assert.strictEqual(hidesProject('mac-wezterm', '/x/projects/js/ccfzf-picker'), false);
  assert.strictEqual(projectLine('mac-wezterm', '/x/ccfzf-picker'), 'ccfzf-picker');
});

test('пустые имя или cwd не гасят', () => {
  assert.strictEqual(hidesProject('', '/x/ccfzf-picker'), false);
  assert.strictEqual(hidesProject('n', ''), false);
});

test('wordSet режет по не-буквенно-цифровым символам и понижает регистр', () => {
  assert.deepStrictEqual(wordSet('Ccfzf_Picker-2'), new Set(['ccfzf', 'picker', '2']));
  assert.deepStrictEqual(wordSet(''), new Set());
  assert.deepStrictEqual(wordSet(undefined), new Set());
});

test('projectLine берёт последний непустой сегмент пути — и по /, и по \\', () => {
  assert.strictEqual(projectLine('other', '/x/y/ccfzf-picker/'), 'ccfzf-picker');
  assert.strictEqual(projectLine('other', 'X:\\Users\\user\\ccfzf-picker'), 'ccfzf-picker');
});

// ── глиф терминала в колонке окна ───────────────────────────────────────────

test('windowHtml оставляет прежний глиф без записи о терминале', () => {
  // Трекер сегодня не пишет ни app, ни process — откат к ▣ честнее, чем
  // подстановка пресета терминала пикера (у соседних строк терминалы разные).
  assert.strictEqual(
    windowHtml({ window: { hwnd: 1 } }, true, true),
    '<div class="win open">▣</div>',
  );
});

test('windowHtml меняет глиф, когда трекер назвал знакомый терминал', () => {
  assert.strictEqual(
    windowHtml({ window: { hwnd: 1, app: 'wezterm-gui.exe' } }, true, true),
    '<div class="win open" title="WezTerm">z</div>',
  );
  assert.strictEqual(
    windowHtml({ window: { hwnd: 1, process: 'WindowsTerminal.exe' } }, true, true),
    '<div class="win open" title="Windows Terminal">w</div>',
  );
});

test('сессия Claude Desktop помечена своим глифом, даже без окна', () => {
  // Окна у неё не бывает: трекер привязывает окно к сессии по заголовку, а
  // заголовок окна приложения — просто «Claude». Значит `c` — единственный
  // знак того, что строка живёт в приложении, и он же объясняет, почему
  // Enter ведёт себя иначе.
  assert.strictEqual(
    windowHtml({ entrypoint: 'claude-desktop' }, true, true),
    '<div class="win open" title="Claude Desktop">c</div>',
  );
});

test('глиф приложения не отменяет глифов окон, а встаёт перед ними', () => {
  // Сессию приложения продолжают и в терминале: она бывает и там, и там.
  assert.strictEqual(
    windowHtml({ entrypoint: 'claude-desktop', window: { app: 'kitty' } }, true, true),
    '<div class="win open" title="Claude Desktop">c</div>'
    + '<div class="win open" title="kitty">k</div>',
  );
});

test('глиф приложения слушается той же галки, что и глифы терминалов', () => {
  assert.strictEqual(
    windowHtml({ entrypoint: 'claude-desktop' }, true, false),
    '<div class="win"></div>',
  );
});

test('терминальная сессия глифа приложения не получает', () => {
  assert.strictEqual(windowHtml({ entrypoint: 'cli' }, true, true), '<div class="win"></div>');
});

test('терминалы Windows различаются между собой — wt не читается как wezterm', () => {
  // Ради этого правило и заведено поимённым: на popstas-pc рядом живут оба, и
  // общий знак ⌨ на них двоих не отвечал бы на единственный вопрос к пометке.
  const glyph = (named) => windowHtml({ window: { app: named } }, true, true);
  assert.strictEqual(glyph('wt.exe'), '<div class="win open" title="Windows Terminal">w</div>');
  assert.strictEqual(glyph('wezterm-gui.exe'), '<div class="win open" title="WezTerm">z</div>');
  assert.notStrictEqual(glyph('wt.exe'), glyph('wezterm-gui.exe'));
});

test('маковский Terminal.app не читается как Windows Terminal', () => {
  // Порядок в таблице значим: `windowsterminal` проверяется первым, иначе
  // отображаемое имя `Terminal` увело бы обе строки под один глиф.
  assert.strictEqual(
    windowHtml({ window: { app: 'Terminal' } }, true, true),
    '<div class="win open" title="Terminal">T</div>',
  );
  assert.strictEqual(
    windowHtml({ window: { app: 'WindowsTerminal.exe' } }, true, true),
    '<div class="win open" title="Windows Terminal">w</div>',
  );
});

test('маковские имена приложений узнаются наравне с exe', () => {
  // На маке трекер называет отображаемое имя, а не файл: `kitty`, `iTerm2`.
  assert.strictEqual(
    windowHtml({ window: { app: 'kitty' } }, true, true),
    '<div class="win open" title="kitty">k</div>',
  );
  assert.strictEqual(
    windowHtml({ window: { app: 'iTerm2' } }, true, true),
    '<div class="win open" title="iTerm2">i</div>',
  );
  assert.strictEqual(
    windowHtml({ window: { app: 'Ghostty' } }, true, true),
    '<div class="win open" title="Ghostty">g</div>',
  );
});

test('имя терминала приписывается к подсказке рядом со столом, а не вместо', () => {
  // Стол называет трекер Windows, терминал — оба; обе части нужны, и обе
  // склеиваются одной подсказкой.
  assert.strictEqual(
    windowHtml({ window: { desktop: 2, app: 'kitty' } }, true, true),
    '<div class="win open" title="Desktop 2 · kitty">k</div>',
  );
  assert.strictEqual(
    windowHtml({ window: { desktop: 2, app: 'kitty' } }, true, false),
    '<div class="win open" title="Desktop 2">▣</div>',
  );
});

test('windowHtml не подменяет глиф, пока галка выключена', () => {
  assert.strictEqual(
    windowHtml({ window: { hwnd: 1, app: 'kitty' } }, true, false),
    '<div class="win open">▣</div>',
  );
});

test('windowHtml не подменяет глиф у незнакомого приложения', () => {
  // Регэксп общий на все терминалы: незнакомое приложение остаётся ▣.
  assert.strictEqual(
    windowHtml({ window: { hwnd: 1, app: 'notepad.exe' } }, true, true),
    '<div class="win open">▣</div>',
  );
});

// ── глиф на каждое окно сессии ──────────────────────────────────────────────

test('у сессии с двумя окнами глиф на каждое', () => {
  const html = windowHtml({ windows: [
    { app: 'kitty', host: 'mac-host' },
    { app: 'WindowsTerminal.exe', host: 'windows-box', desktop: 1 },
  ] }, true, true);
  assert.strictEqual((html.match(/class="win open"/g) || []).length, 2);
  assert.ok(html.includes('Windows Terminal'), html);
});

test('подсказка называет машину каждого окна', () => {
  const html = windowHtml({ windows: [
    { app: 'kitty', host: 'mac-host' },
    { app: 'WindowsTerminal.exe', host: 'windows-box', desktop: 1 },
  ] }, true, true);
  assert.ok(html.includes('title="kitty · mac-host"'), html);
  assert.ok(html.includes('title="Desktop 1 · Windows Terminal · windows-box"'), html);
});

test('две машины в колонке названы обе', () => {
  const html = windowHostHtml(
    { windowHost: 'mac-host, other-box', window: { host: 'mac-host' } }, true);
  assert.ok(html.includes('>mac-host, other-box<'), html);
  assert.ok(html.includes('Windows are on'), html);
});

test('имя окна показывается только тогда, когда оно расходится с именем сессии', () => {
  const { windowNameHtml } = require('../frontend-src/session-glyph');
  // Разошлись — имя окна показано: иначе сессию, которую человек завёл под
  // именем `tray-build-time`, в списке не опознать вовсе.
  assert.match(
    windowNameHtml({ title: 'esm-migration', windowTitle: 'tray-build-time' }),
    /tray-build-time/,
  );
  // Совпали по словам — молчим: та же мерка, что у второй строки с каталогом
  // (hidesProject), и по той же причине — вторая подпись с тем же смыслом
  // только отнимает место.
  assert.strictEqual(windowNameHtml({ title: 'ccfzf-picker', windowTitle: 'ccfzf_picker' }), '');
  // Окна нет — показывать нечего.
  assert.strictEqual(windowNameHtml({ title: 'esm-migration', windowTitle: '' }), '');
  assert.strictEqual(windowNameHtml(null), '');
});

test('имя окна экранируется: оно приезжает с чужой машины', () => {
  const { windowNameHtml } = require('../frontend-src/session-glyph');
  const html = windowNameHtml({ title: 'x', windowTitle: '<img src=x>' });
  assert.ok(!html.includes('<img'), 'заголовок окна пишет чужой трекер, и в разметку он не уходит');
});

test('живая сессия внутри zellij подписана именем zellij-сессии', () => {
  const { zellijNameHtml } = require('../frontend-src/session-glyph');
  // Enter на такой строке делает `zellij attach`, а не `claude --resume`, и
  // без подписи строка ничем не отличалась от обычной.
  assert.match(zellijNameHtml({ live: true, zellij: 'popstas' }), /class="zname"[^>]*>zellij:popstas</);
  // Не в zellij — молчим.
  assert.strictEqual(zellijNameHtml({ live: true, zellij: null }), '');
  // Закрытая сессия в zellij больше не живёт: подпись про attach была бы враньём.
  assert.strictEqual(zellijNameHtml({ live: false, zellij: 'popstas' }), '');
  assert.strictEqual(zellijNameHtml(null), '');
});

test('дочерняя сессия head подписана именем родителя, живая она или нет', () => {
  const { headNameHtml } = require('../frontend-src/session-glyph');
  assert.match(headNameHtml({ live: true, head: 'lead' }), /class="hname"[^>]*>head:lead</);
  // Процесс кончился, а родство осталось: подпись не про живость.
  assert.match(headNameHtml({ live: false, head: 'lead' }), />head:lead</);
  // Мерки sameWords здесь нет: имя ребёнка — `<head>-…`, и с ней подпись не
  // появилась бы никогда.
  assert.match(headNameHtml({ title: 'lead-cup-dashboard', head: 'lead' }), />head:lead</);
  assert.strictEqual(headNameHtml({ head: '' }), '');
  assert.strictEqual(headNameHtml({}), '');
  assert.strictEqual(headNameHtml(null), '');
  // Имя пишет чужой репозиторий — экранируется и в тексте, и в подсказке.
  assert.ok(!headNameHtml({ head: '<img src=x>' }).includes('<img'));
  assert.ok(!headNameHtml({ head: '"><b>' }).includes('"><b>'));
});

test('имя zellij-сессии экранируется: его пишет человек на ssh-машине', () => {
  const { zellijNameHtml } = require('../frontend-src/session-glyph');
  assert.ok(!zellijNameHtml({ live: true, zellij: '<img src=x>' }).includes('<img'));
});

test('имя сессии в строке снимка показывается только при расхождении с проектом', () => {
  const { snapshotNameHtml } = require('../frontend-src/session-glyph');
  // Строка снимка названа каталогом, а сессий одного каталога в снимке бывает
  // несколько: без имени сессии они читаются как одинаковые строки подряд.
  assert.match(snapshotNameHtml('ccfzf-picker', 'tray-build-time'), /tray-build-time/);
  // Мерка та же, что у имени окна (sameWords): `picker` внутри `ccfzf-picker`
  // — то же имя в сокращении, и подпись из него была бы ни о чём.
  assert.strictEqual(snapshotNameHtml('ccfzf-picker', 'picker'), '');
  assert.strictEqual(snapshotNameHtml('ccfzf-picker', 'ccfzf_picker'), '');
  // Имени нет — показывать нечего; поле у строки пустой строкой, а не undefined.
  assert.strictEqual(snapshotNameHtml('ccfzf-picker', ''), '');
  assert.strictEqual(snapshotNameHtml('ccfzf-picker', undefined), '');
});

test('имя сессии из снимка экранируется: его пишет чужой трекер', () => {
  const { snapshotNameHtml } = require('../frontend-src/session-glyph');
  const html = snapshotNameHtml('proj', '<img src=x>');
  assert.ok(!html.includes('<img'), 'снимок приезжает с чужой машины, и в разметку он не уходит');
});

test('мерка «то же имя» одна на всех, кто ею меряет', () => {
  const { sameWords, hidesProject, windowNameHtml, snapshotNameHtml } =
    require('../frontend-src/session-glyph');
  // Разойдись копии — одно и то же совпадение считалось бы повтором в одном
  // месте и расхождением в соседнем.
  assert.strictEqual(sameWords('ccfzf-picker', 'ccfzf_picker'), true);
  assert.strictEqual(sameWords('picker', 'ccfzf-picker'), true);
  assert.strictEqual(sameWords('esm-migration', 'tray-build-time'), false);
  // Пустую сторону сравнивать не с чем — это расхождение, а не совпадение.
  assert.strictEqual(sameWords('', 'picker'), false);
  assert.strictEqual(sameWords('picker', null), false);
  // Все трое отвечают ею одинаково на одну и ту же пару имён.
  assert.strictEqual(hidesProject('picker', '/home/user/projects/ccfzf-picker'), true);
  assert.strictEqual(windowNameHtml({ title: 'picker', windowTitle: 'ccfzf-picker' }), '');
  assert.strictEqual(snapshotNameHtml('ccfzf-picker', 'picker'), '');
});

// --- Счётчики docs/TODO.md у строки проекта (Task T4) ---------------------
//
// Приезжают полем `todo` от агрегатора: список секций по заголовкам первого
// уровня. Форматирует их читатель — то же правило, по которому он же считает
// возраст: вторая форма на стороне агрегатора разошлась бы с колонкой.

test('todoHtml показывает ведущую секцию, а остаток — числом', () => {
  // Ведущая секция — как в statusline-block.sh: сделано из всего в ней.
  // Остальные сворачиваются в одно число открытых: полная разбивка уезжает в
  // подсказку, потому что в колонке у неё нет ширины — у ccfzf-picker она
  // самая длинная из двадцати трёх проектов с TODO на живой машине.
  const sections = [
    { label: 'next', done: 0, todo: 4 },
    { label: 'future', done: 0, todo: 4 },
    { label: 'minor', done: 0, todo: 8 },
  ];
  assert.strictEqual(todoHtml({ todo: sections }, true),
    '<div class="todo">☑ 0/4 next <span class="rest">+12</span></div>');
});

test('todoHtml без хвоста не приписывает +0', () => {
  assert.strictEqual(todoHtml({ todo: [{ label: 'next', done: 1, todo: 2 }] }, true),
    '<div class="todo">☑ 1/3 next</div>');
});

test('todoHtml обходится без метки, когда её нет', () => {
  // Галочки до первого заголовка — обычное дело у мелкого проекта. Пустая
  // метка значит «называть нечем», и лишний пробел за ней был бы виден.
  assert.strictEqual(todoHtml({ todo: [{ label: '', done: 2, todo: 0 }] }, true),
    '<div class="todo">☑ 2/2</div>');
});

test('todoHtml молчит, когда считать нечего или галка выключена', () => {
  // Пустого элемента здесь быть не должно: у двадцати проектов из сорока пяти
  // docs/TODO.md нет вовсе, и пустая колонка стояла бы у половины списка.
  // Это та же развилка, что у usageHtml с обеими выключенными галками.
  assert.strictEqual(todoHtml({ todo: [] }, true), '');
  assert.strictEqual(todoHtml({}, true), '');
  assert.strictEqual(todoHtml({ todo: [{ label: 'next', done: 0, todo: 1 }] }, false), '');
});

test('todoHtml экранирует метку из файла', () => {
  // Метку пишет человек в своём docs/TODO.md, а файл этот приезжает с чужой
  // машины через агрегатор: в разметку она попадает как данные, а не как
  // разметка.
  assert.match(todoHtml({ todo: [{ label: '<b>x', done: 0, todo: 1 }] }, true),
    /&lt;b&gt;x/);
});

test('todoHtml не верит числам из ответа', () => {
  // Поле приезжает по сети из файла на чужой машине. NaN в колонке выглядел бы
  // поломкой пикера, а не испорченным входом.
  assert.strictEqual(todoHtml({ todo: [{ label: 'next', done: 'нет', todo: null }] }, true),
    '<div class="todo">☑ 0/0 next</div>');
  assert.strictEqual(todoHtml({ todo: 'нет' }, true), '');
});

test('подсказка строки несёт полную разбивку по секциям', () => {
  // Ради этого разбивка и не влезает в строку: вопрос «а где именно они»
  // задают редко, и ответ на него место в колонке не окупает.
  const title = rowTitle({
    cwd: '/home/user/p',
    todo: [{ label: 'next', done: 0, todo: 4 }, { label: 'minor', done: 1, todo: 8 }],
  });
  assert.match(title, /next 0\/4 · minor 1\/9/);
});

test('подсказка без счёта остаётся прежней', () => {
  assert.strictEqual(rowTitle({ cwd: '/home/user/p' }), rowTitle({ cwd: '/home/user/p', todo: [] }));
});

// --- Спека и план сессии (Task T5) ---------------------------------------

test('docsBadgeHtml ставит один знак, когда бумаги есть', () => {
  // Знак один на обе бумаги: их у сессии почти всегда две сразу, и два
  // одинаковых значка рядом отвечали бы на один и тот же вопрос дважды.
  assert.strictEqual(docsBadgeHtml({ plan: 'docs/superpowers/plans/a.md' }),
    '<span class="docs" title="plan">▤</span>');
  assert.strictEqual(docsBadgeHtml({ spec: 'docs/superpowers/specs/a-design.md' }),
    '<span class="docs" title="spec">▤</span>');
});

test('docsBadgeHtml называет план, когда есть обе', () => {
  // План главнее спеки: спека отвечает «что решили», план — «где сейчас», и
  // из списка приходят за вторым.
  assert.strictEqual(
    docsBadgeHtml({ plan: 'docs/superpowers/plans/a.md', spec: 'docs/superpowers/specs/a.md' }),
    '<span class="docs" title="plan">▤</span>');
});

test('docsBadgeHtml молчит без бумаг', () => {
  // Пустого элемента быть не должно: бумаг нет у трёх сессий из четырёх, и
  // пустой значок стоял бы почти в каждой строке.
  assert.strictEqual(docsBadgeHtml({}), '');
  assert.strictEqual(docsBadgeHtml({ plan: '' }), '');
  assert.strictEqual(docsBadgeHtml(null), '');
});

test('docsBadgeHtml не верит нестроке', () => {
  assert.strictEqual(docsBadgeHtml({ plan: 42 }), '');
});

// --- Размер сессии: число реплик человека (Task T2) ----------------------

test('promptsHtml показывает число реплик своей колонкой и красит по порогам', () => {
  assert.deepStrictEqual({ ...PROMPT_LEVELS }, { showFrom: 10, warn: 30, hot: 50 });
  assert.strictEqual(promptLevel(9), '');
  assert.strictEqual(promptLevel(29), '');
  assert.strictEqual(promptLevel(30), 'warn');
  assert.strictEqual(promptLevel(49), 'warn');
  assert.strictEqual(promptLevel(50), 'hot');
  assert.strictEqual(promptsHtml({ promptCount: 10 }, true),
    '<div class="prompts">🗨︎10</div>');
  assert.strictEqual(promptsHtml({ promptCount: 29 }, true),
    '<div class="prompts">🗨︎29</div>');
  assert.strictEqual(promptsHtml({ promptCount: 30 }, true),
    '<div class="prompts warn">🗨︎30</div>');
  assert.strictEqual(promptsHtml({ promptCount: 49 }, true),
    '<div class="prompts warn">🗨︎49</div>');
  assert.strictEqual(promptsHtml({ promptCount: 50 }, true),
    '<div class="prompts hot">🗨︎50</div>');
  assert.strictEqual(promptsHtml({ promptCount: 97 }, true),
    '<div class="prompts hot">🗨︎97</div>');
});

test('promptsHtml скрывает значения ниже showFrom по умолчанию', () => {
  assert.strictEqual(promptsHtml({ promptCount: 0 }, true), '');
  assert.strictEqual(promptsHtml({ promptCount: 9 }, true), '');
  assert.strictEqual(promptsHtml({ promptCount: 'много' }, true), '');
  assert.strictEqual(promptsHtml({}, true), '');
});

test('promptsHtml с showFrom: 0 печатает ноль, а не пустоту', () => {
  // При выключенном пороге показа ноль здесь честен: сессия, в которой
  // человек ещё ничего не написал, бывает — её только что завели.
  const all = { showFrom: 0, warn: 30, hot: 50 };
  assert.strictEqual(promptsHtml({ promptCount: 0 }, true, all),
    '<div class="prompts">🗨︎0</div>');
  assert.strictEqual(promptsHtml({ promptCount: 'много' }, true, all),
    '<div class="prompts">🗨︎0</div>');
  assert.strictEqual(promptsHtml({}, true, all), '<div class="prompts">🗨︎0</div>');
  assert.strictEqual(promptsHtml({ promptCount: 5 }, false, all), '');
});

test('promptsHtml поддерживает выключение ступеней warn/hot и showFrom >= warn', () => {
  assert.strictEqual(promptsHtml({ promptCount: 35 }, true, { showFrom: 10, warn: 0, hot: 50 }),
    '<div class="prompts">🗨︎35</div>');
  assert.strictEqual(promptsHtml({ promptCount: 50 }, true, { showFrom: 10, warn: 0, hot: 50 }),
    '<div class="prompts hot">🗨︎50</div>');
  assert.strictEqual(promptsHtml({ promptCount: 60 }, true, { showFrom: 10, warn: 30, hot: 0 }),
    '<div class="prompts warn">🗨︎60</div>');
  assert.strictEqual(promptsHtml({ promptCount: 60 }, true, { showFrom: 10, warn: 0, hot: 0 }),
    '<div class="prompts">🗨︎60</div>');
  // Порог показа >= warn: показываем только уже жёлтые/красные.
  assert.strictEqual(promptsHtml({ promptCount: 29 }, true, { showFrom: 30, warn: 30, hot: 50 }), '');
  assert.strictEqual(promptsHtml({ promptCount: 30 }, true, { showFrom: 30, warn: 30, hot: 50 }),
    '<div class="prompts warn">🗨︎30</div>');
});

test('promptsHtml молчит при выключенной галке', () => {
  // Колонки нет вовсе, а не пустой элемент: правые колонки стоят друг за
  // другом, и пустой div сдвигал бы соседей.
  assert.strictEqual(promptsHtml({ promptCount: 50 }, false), '');
});

// --- Комментарий человека к сессии (Task T3) -----------------------------

test('commentHtml рисует строку под ответом', () => {
  assert.strictEqual(commentHtml({ comment: 'чинит окна' }, true),
    '<div class="comment">чинит окна</div>');
});

test('commentHtml молчит без комментария и при выключенной галке', () => {
  // Пустой строки быть не должно: она заняла бы высоту у каждой сессии без
  // комментария, а таких почти все.
  assert.strictEqual(commentHtml({}, true), '');
  assert.strictEqual(commentHtml({ comment: '' }, true), '');
  assert.strictEqual(commentHtml({ comment: 'есть' }, false), '');
});

test('commentHtml экранирует текст', () => {
  // Пишет его человек, и приезжает он с чужой машины через агрегатор: в
  // разметку попадает как данные.
  assert.match(commentHtml({ comment: '<b>жирно' }, true), /&lt;b&gt;жирно/);
});

// ── Ширины колонок строки проекта ────────────────────────────────────────────
//
// Правая группа прижата вправо, поэтому левый край колонки задаётся шириной
// всех колонок правее неё. Пока ширина считалась по содержимому, «172 · 4●» у
// одного проекта сдвигал счёт задач у него же, и левые края стояли лесенкой.

test('счёт задач голым текстом — та же формула, что и в разметке', () => {
  const row = { todo: [{ label: 'week', done: 0, todo: 28 }, { label: 'minor', done: 1, todo: 27 }] };
  assert.strictEqual(todoText(row), '☑ 0/28 week +27');
  // Разметка складывается из тех же кусков: разойдись они, колонка встала бы
  // уже своего содержимого, и хвост «+N» срезало бы.
  assert.strictEqual(todoHtml(row),
    '<div class="todo">☑ 0/28 week <span class="rest">+27</span></div>');
  // Хвоста нет — нет и пустого `span`.
  assert.strictEqual(todoText({ todo: [{ label: 'next', done: 1, todo: 0 }] }), '☑ 1/1 next');
  assert.strictEqual(todoText({}), '');
});

test('счёт сессий проекта: живые называются только когда они есть', () => {
  assert.strictEqual(projectCountText({ sessionCount: 172, liveCount: 4 }), '172 · 4●');
  assert.strictEqual(projectCountText({ sessionCount: 11, liveCount: 0 }), '11');
  // Мусор из ответа не должен доезжать до колонки словом «undefined».
  assert.strictEqual(projectCountText({}), '0');
  assert.strictEqual(projectCountHtml({ sessionCount: 7 }), '<div class="count">7</div>');
});

test('ширина колонки считается по самому длинному значению списка', () => {
  const now = 1786045920;
  const projects = [
    { sessionCount: 17, liveCount: 1, lastActivity: now - 14,
      todo: [{ label: 'next', done: 0, todo: 3 }, { label: 'x', done: 0, todo: 2 }] },
    { sessionCount: 172, liveCount: 4, lastActivity: now - 3780,
      todo: [{ label: 'week', done: 0, todo: 28 }] },
    { sessionCount: 18, liveCount: 0, lastActivity: now - 4 * 3600 },
  ];
  const widths = projectColumnWidths(projects, now);
  // «☑ 0/3 next +2» — 13 знаков, из них ☑ считается за полтора.
  assert.strictEqual(widths.todo, 13.5);
  // «172 · 4●» — 8 знаков, два из них вне ASCII.
  assert.strictEqual(widths.count, 9);
  // «1h 3m» — самый длинный возраст в списке.
  assert.strictEqual(widths.age, 5);
});

test('пустой список колонок не роняет мерку', () => {
  assert.deepStrictEqual(projectColumnWidths([], 0), { todo: 0, count: 0, age: 0 });
  assert.deepStrictEqual(projectColumnWidths(undefined, 0), { todo: 0, count: 0, age: 0 });
  // Ни у одного проекта нет счёта задач — колонки не будет вовсе, и ширина у
  // неё нулевая, а не пол-строки пустоты.
  assert.strictEqual(projectColumnWidths([{ sessionCount: 1 }], 0).todo, 0);
});

// ── Контекст у сессии приложения ───────────────────────────────────────────

test('у сессии Claude Desktop доля контекста не показывается', () => {
  // Считает её перехват статуслайна (claude-wt-statusline.sh), а статуслайна у
  // приложения нет вовсе — то есть у такой строки там всегда «0%», и это не
  // ноль, а отсутствие мерки. Цена показанного нуля здесь другая, чем у
  // терминальной строки: там два случая неразличимы, а тут признак прямой.
  const desktop = { entrypoint: 'claude-desktop', agentCostUsd: 0, agentContextPct: 0 };
  assert.strictEqual(
    usageHtml(desktop, { showCost: true, showContext: true }),
    '<div class="usage"></div>',
  );
  // Стоимость у такой строки остаётся: она не зависит от статуслайна.
  assert.strictEqual(costHtml(desktop, true), '<span class="cost">$0</span>');
});

test('у терминальной строки доля контекста остаётся нулём, а не пустотой', () => {
  // Правило про «ноль честнее пустоты» не тронуто: там отличить «нет данных»
  // от «данных ноль» по-прежнему нечем. Ноль — в единицах режима, `0k`.
  const cli = { entrypoint: 'cli', agentCostUsd: 0, agentContextPct: 0 };
  assert.strictEqual(
    usageHtml(cli, { showCost: true, showContext: true }),
    '<div class="usage"><span class="ctx">0k</span></div>',
  );
});

test('у строки с машины без хуков доля контекста не показывается', () => {
  // Второй случай того же правила: состояние такой строке собирает агрегатор
  // из хвоста транскрипта (`agent.source`), а перехвата статуслайна на той
  // машине нет — значит и доли контекста там не бывает вовсе.
  const tail = { entrypoint: 'cli', agentSource: 'transcript', agentCostUsd: 0, agentContextPct: 0 };
  assert.strictEqual(
    usageHtml(tail, { showCost: true, showContext: true }),
    '<div class="usage"></div>',
  );
});

test('у сессии приложения без цены колонка остаётся пустым элементом', () => {
  // Колонки справа стоят друг за другом, и пропуск сдвинул бы соседей.
  const desktop = { entrypoint: 'claude-desktop', agentContextPct: 0 };
  assert.strictEqual(
    usageHtml(desktop, { showCost: false, showContext: true }),
    '<div class="usage"></div>',
  );
});

// Иконка окна перед именем: картинку даёт Rust, сюда приезжает готовая карта.
test('иконка окна рисуется только по data URL из карты', () => {
  const { windowIconHtml } = require('../frontend-src/session-glyph');
  const url = 'data:image/png;base64,AAAA';
  const row = { windowIcon: 'X:\\icons\\a.ico' };
  assert.strictEqual(windowIconHtml(row, new Map([[row.windowIcon, url]])),
    `<img class="winicon" src="${url}" width="16" height="16" alt="">`);
  assert.strictEqual(windowIconHtml(row, { [row.windowIcon]: url }),
    `<img class="winicon" src="${url}" width="16" height="16" alt="">`, 'и обычный объект');
  // Пути нет, картинки нет, ответа ещё нет — ничего, а не пустой квадрат.
  assert.strictEqual(windowIconHtml({ windowIcon: '' }, new Map([['', url]])), '');
  assert.strictEqual(windowIconHtml(row, new Map()), '');
  assert.strictEqual(windowIconHtml(row, new Map([[row.windowIcon, '']])), '');
  assert.strictEqual(windowIconHtml(row, null), '');
  assert.strictEqual(windowIconHtml(null, new Map()), '');
  // Не data URL — не рисуется: путь с диска или чужой адрес в `src` значил бы
  // походы webview туда, куда страница не просила.
  assert.strictEqual(windowIconHtml(row, new Map([[row.windowIcon, 'file:///x.ico']])), '');
  assert.strictEqual(windowIconHtml(row, new Map([[row.windowIcon, 'https://x/a.png']])), '');
});

test('путь иконки берётся только у окна своей машины', () => {
  const { windowIconOf } = require('../frontend-src/session-list');
  const win = { host: 'Win-Host', icon: ' X:\\icons\\a.ico ' };
  assert.strictEqual(windowIconOf(win, 'win-host'), 'X:\\icons\\a.ico', 'регистр имени не значит ничего');
  assert.strictEqual(windowIconOf(win, 'other-host'), '', 'чужой путь здесь не прочитается');
  assert.strictEqual(windowIconOf(win, ''), '', 'своя машина не названа');
  assert.strictEqual(windowIconOf({ host: 'win-host' }, 'win-host'), '', 'трекер иконку не назвал');
  assert.strictEqual(windowIconOf({ host: 'win-host', icon: 42 }, 'win-host'), '', 'мусор вместо пути');
  assert.strictEqual(windowIconOf(null, 'win-host'), '');
});

// ── Фоновая команда при законченном ходе (`shell` от ccfzf) ────────────────

const { shellHtml } = require('../frontend-src/session-glyph');

test('shell: живая сессия с фоновой командой горит cyan вместо серого', () => {
  const s = { live: true, agentState: 'idle', shell: true };
  assert.strictEqual(statusDotHtml(s), '<div class="dot shell"></div>');
  // Просмотренный review — прежде серый — тоже cyan.
  assert.strictEqual(statusDotHtml({ live: true, agentState: 'review', agentSeen: true, shell: true }),
    '<div class="dot shell"></div>');
});

test('shell перебивает непросмотренное, вопрос остаётся жёлтым', () => {
  assert.strictEqual(statusDotHtml({ live: true, agentState: 'review', shell: true }),
    '<div class="dot shell"></div>');
  assert.strictEqual(
    statusDotHtml({ live: true, agentState: 'idle', agentEvent: 'attention', shell: true }),
    '<div class="dot shell"></div>');
  assert.strictEqual(statusDotHtml({ live: true, agentState: 'question', shell: true }),
    '<div class="dot question"></div>');
});

test('shell снялся — непросмотренное снова оранжевое', () => {
  assert.strictEqual(statusDotHtml({ live: true, agentState: 'review', shell: false }),
    '<div class="dot review"></div>');
  assert.strictEqual(statusDotHtml({ live: true, agentState: 'question', agentSeen: true, shell: true }),
    '<div class="dot shell"></div>');
});

test('shell: работающий агент остаётся зелёным, закрытая сессия — без кружка', () => {
  assert.strictEqual(statusDotHtml({ live: true, agentState: 'active', shell: true }),
    '<div class="dot active"></div>');
  assert.strictEqual(statusDotHtml({ live: false, agentState: 'idle', shell: true }),
    '<div class="dot closed"></div>');
});

test('shell: без поля (старый ccfzf) всё как раньше', () => {
  assert.strictEqual(statusDotHtml({ live: true, agentState: 'idle' }), '<div class="dot idle"></div>');
  assert.strictEqual(stateText({ live: true, agentState: 'idle' }), 'idle');
  assert.strictEqual(shellHtml({ live: true, agentState: 'idle' }), '');
});

test('shell: строка карточки называет команду и экранирует её', () => {
  assert.strictEqual(shellHtml({ live: true, shell: true, shellCmd: 'sleep 300 && echo "<ok>"' }),
    '<div class="bgshell">shell: sleep 300 &amp;&amp; echo &quot;&lt;ok&gt;&quot;</div>');
  assert.strictEqual(shellHtml({ live: true, shell: true, shellCmd: '' }),
    '<div class="bgshell">shell</div>');
  assert.strictEqual(shellHtml({ live: false, shell: true, shellCmd: 'x' }), '');
});

test('shell: текст статуса дописывает shell', () => {
  assert.strictEqual(stateText({ live: true, agentState: 'idle', agentEvent: 'attention', shell: true }),
    'idle · attention · shell');
  assert.strictEqual(stateText({ live: true, agentState: 'active', shell: true }), 'active');
});

test('задача вольта стоит подписью после имени: открытая, закрытая с ✓, счёт +N', () => {
  const { taskNameHtml } = require('../frontend-src/session-glyph');
  const open = taskNameHtml({ task: { text: 'Покрасить забор', done: false, vault: 'home', more: 0 } });
  assert.match(open, /<span class="task" title="home: Покрасить забор">Покрасить забор<\/span>/);
  const done = taskNameHtml({ task: { text: 'Покрасить забор', done: true, vault: 'home', more: 0 } });
  assert.match(done, /class="task done"[^>]*>✓ Покрасить забор</);
  const more = taskNameHtml({ task: { text: 'Забор', done: false, vault: 'home', more: 2 } });
  assert.match(more, />Забор <span class="more">\+2<\/span><\/span>/);
  // Подсказка называет и остальные — иначе `+2` не о чем спросить.
  assert.match(more, /title="home: Забор \(\+2 more\)"/);
});

test('подписи задачи нет без задачи и при выключенной галке', () => {
  const { taskNameHtml } = require('../frontend-src/session-glyph');
  const s = { task: { text: 'Забор', done: false, vault: 'home', more: 0 } };
  assert.strictEqual(taskNameHtml(s, false), '');
  assert.notStrictEqual(taskNameHtml(s, true), '');
  assert.strictEqual(taskNameHtml({ task: null }), '');
  assert.strictEqual(taskNameHtml({}), '');
  assert.strictEqual(taskNameHtml(null), '');
});

test('текст задачи экранируется: его пишет человек в вольте', () => {
  const { taskNameHtml } = require('../frontend-src/session-glyph');
  const html = taskNameHtml({ task: { text: '<b>жирно</b>', done: false, vault: '"><i>', more: 0 } });
  assert.ok(!html.includes('<b>'), html);
  assert.ok(!html.includes('"><i>'), html);
});

// ── Метка выкатки у имени (поле `deploy` от ccfzf) ─────────────────────────

test('живой держатель цели помечен знаком выкатки, цели — в подсказке', () => {
  const { deployNameHtml, DEPLOY_MARK } = require('../frontend-src/session-glyph');
  const html = deployNameHtml({ live: true, deploy: [
    { target: 'mac:ccfzf-picker', branch: 'feat/x', pr: 108 },
    { target: 'nb:ccfzf-picker', branch: 'feat/x', pr: null },
  ] });
  assert.strictEqual(html, `<span class="deploy" title="Holds deploy target:\nmac:ccfzf-picker feat/x #108\nnb:ccfzf-picker feat/x">${DEPLOY_MARK}</span>`);
});

test('только стенды — янтарный круг, есть другая машина — малиновый', () => {
  const { deployNameHtml } = require('../frontend-src/session-glyph');
  const stand = (...targets) => deployNameHtml({ live: true, deploy: targets.map(target => ({ target })) })
    .startsWith('<span class="deploy stand"');
  assert.ok(stand('minipc:ccfzf-picker'));
  assert.ok(stand('minipc:ccfzf-picker', 'popstas-pc:windows11-manager'));
  // Цель без `target` в подсказку не идёт и на цвет не влияет.
  assert.ok(stand('minipc:ccfzf-picker', ''));
  for (const other of ['nb:ccfzf-picker', 'mac:ccfzf-picker', 'server:ccfzf', 'minipc2:x']) {
    assert.ok(!stand(other), other);
    assert.ok(!stand('minipc:ccfzf-picker', other), other);
  }
});

test('знак метки выкатки — стрелка вверх U+2191, и рисуется именно он', () => {
  // Глиф проверен по cmap шрифтов обеих машин; смена знака — новая проверка.
  const { deployNameHtml, DEPLOY_MARK } = require('../frontend-src/session-glyph');
  assert.strictEqual(DEPLOY_MARK, '\u2191');
  assert.ok(deployNameHtml({ live: true, deploy: [{ target: 'nb:x' }] }).endsWith('>\u2191</span>'));
});

test('без захвата и у закрытой сессии метки выкатки нет', () => {
  const { deployNameHtml } = require('../frontend-src/session-glyph');
  const deploy = [{ target: 'nb:ccfzf-picker', branch: 'feat/x', pr: 1 }];
  for (const row of [null, undefined, {}, { live: true }, { live: true, deploy: [] },
    { live: true, deploy: 'nb' }, { live: true, deploy: [{ branch: 'x' }] },
    { live: false, deploy }, { deploy }]) {
    assert.strictEqual(deployNameHtml(row), '', JSON.stringify(row));
  }
});

test('ветка с разметкой в подсказке экранируется', () => {
  const { deployNameHtml } = require('../frontend-src/session-glyph');
  const html = deployNameHtml({ live: true, deploy: [{ target: 'nb:x', branch: '"><b>', pr: null }] });
  assert.ok(!html.includes('<b>'), html);
});

// ── Значок git worktree у имени (поле `worktree` от ccfzf) ──────────────────

const WT = { path: '/home/user/projects/ccfzf-picker.bell-children', branch: 'feat/bell-children' };

test('сессия из worktree помечена значком с веткой и путём в подсказке', () => {
  const { worktreeNameHtml } = require('../frontend-src/session-glyph');
  const html = worktreeNameHtml({ worktree: WT });
  assert.match(html, /^<span class="wtname"/, html);
  assert.ok(html.includes(
    'title="Git worktree: feat/bell-children — /home/user/projects/ccfzf-picker.bell-children"'), html);
  // Знак — inline SVG, а не символ шрифта: о ⎇ в системных шрифтах Windows
  // ничего не известно, а свой контур рисуется везде.
  assert.ok(html.includes('<svg'), html);
  // Цвет — от подписи, а не вшит: inline SVG каскад страницы видит, в отличие
  // от <img>, и литерал здесь выпал бы из одной из тем.
  assert.ok(html.includes('fill="currentColor"'), html);
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(html), html);
});

test('у отделённого HEAD ветки в подсказке нет — только путь', () => {
  const { worktreeNameHtml } = require('../frontend-src/session-glyph');
  const html = worktreeNameHtml({ worktree: { path: WT.path, branch: '' } });
  assert.ok(html.includes(`title="Git worktree: ${WT.path}"`), html);
});

test('без поля worktree значка нет, строка как раньше', () => {
  const { worktreeNameHtml } = require('../frontend-src/session-glyph');
  assert.strictEqual(worktreeNameHtml({}), '');
  assert.strictEqual(worktreeNameHtml({ worktree: null }), '');
  assert.strictEqual(worktreeNameHtml({ worktree: { path: '', branch: 'x' } }), '');
  assert.strictEqual(worktreeNameHtml(null), '');
});

test('ветка и путь worktree экранируются в подсказке', () => {
  const { worktreeNameHtml } = require('../frontend-src/session-glyph');
  const html = worktreeNameHtml({ worktree: { path: '/p/"><i>', branch: '<b>' } });
  assert.ok(!html.includes('"><i>'), html);
  assert.ok(!html.includes('<b>'), html);
});

test('projectLine у сессии из worktree называет основной проект, а не каталог worktree', () => {
  const session = { worktree: WT, projectCwd: '/home/user/projects/ccfzf-picker' };
  assert.strictEqual(projectLine('bell-children-picker', WT.path, session), 'ccfzf-picker');
  // Мерка повтора — та же, но против имени основного проекта.
  assert.strictEqual(projectLine('ccfzf-picker', WT.path, session), '');
});

test('projectLine без worktree берёт cwd, даже если владелец — другой каталог', () => {
  // Подкаталог проекта: владелец известен, но подпись остаётся basename cwd,
  // как была, — правка касается только worktree.
  const sub = { projectCwd: '/home/user/projects/ccfzf-picker' };
  assert.strictEqual(projectLine('other', '/home/user/projects/ccfzf-picker/vendor/ccfzf', sub), 'ccfzf');
  // worktree без известного владельца (старый агрегатор так не пришлёт, но
  // строка всё равно не должна опустеть) — откат на cwd.
  assert.strictEqual(projectLine('other', WT.path, { worktree: WT, projectCwd: '' }), 'ccfzf-picker.bell-children');
});

// Тихий режим звонка гасит «непросмотрено» у дочерних строк (решение Стаса
// 05.12; правило — решения 02.12 «1a», «2a»). Ветки: режим × ребёнок ×
// причина «непросмотрено».
const CHILD = { live: true, headId: 'head-1' };
const ORPHAN = { live: true, headId: '' };
const ENDED = { agentState: 'review', agentEvent: 'stop', agentSeen: false };
const WAITING = { agentState: 'idle', agentEvent: 'attention', agentSeen: false };
const ASKING = { agentState: 'question', agentEvent: 'attention', agentSeen: false };
const MARKED = { agentState: 'review', agentEvent: 'stop', agentSeen: false, agentMarkedUnread: true };
const dot = (row, mode) => statusDotHtml(row, mode).match(/dot (\w+)/)[1];

test('тихий режим: конец хода ребёнка не оранжевый — ни review, ни attention', () => {
  for (const mode of ['noChildren', 'off']) {
    assert.strictEqual(dot({ ...CHILD, ...ENDED }, mode), 'idle', `review ребёнка горит в ${mode}`);
    assert.strictEqual(dot({ ...CHILD, ...WAITING }, mode), 'idle', `attention ребёнка горит в ${mode}`);
  }
});

test('тихий режим: строка без родителя горит как раньше', () => {
  for (const mode of ['noChildren', 'off']) {
    assert.strictEqual(dot({ ...ORPHAN, ...ENDED }, mode), 'review');
    assert.strictEqual(dot({ ...ORPHAN, ...WAITING }, mode), 'review');
    // Пробельный headId — не родство.
    assert.strictEqual(dot({ ...ORPHAN, headId: '  ', ...ENDED }, mode), 'review');
  }
});

test('тихий режим: ребёнок без живого родителя горит как обычная строка', () => {
  for (const mode of ['noChildren', 'off']) {
    assert.strictEqual(dot({ ...CHILD, headGone: true, ...ENDED }, mode), 'review');
    assert.strictEqual(dot({ ...CHILD, headGone: true, ...WAITING }, mode), 'review');
    assert.strictEqual(dot({ ...CHILD, headGone: true, ...ENDED, agentSeen: true }, mode), 'idle');
  }
});

test('тихий режим: вопрос ребёнка жёлтый', () => {
  for (const mode of ['noChildren', 'off']) {
    assert.strictEqual(dot({ ...CHILD, ...ASKING }, mode), 'question');
  }
});

test('тихий режим: явное «непросмотрено» ребёнка горит оранжевым', () => {
  for (const mode of ['noChildren', 'off']) {
    assert.strictEqual(dot({ ...CHILD, ...MARKED }, mode), 'review');
  }
});

test('режим all и неизвестный режим ребёнка не гасят', () => {
  for (const mode of ['all', null, undefined]) {
    assert.strictEqual(dot({ ...CHILD, ...ENDED }, mode), 'review', `погашено при ${mode}`);
    assert.strictEqual(dot({ ...CHILD, ...WAITING }, mode), 'review', `погашено при ${mode}`);
    assert.strictEqual(dot({ ...CHILD, ...ASKING }, mode), 'question');
  }
});

test('тихий режим не красит просмотренного ребёнка и не трогает работающего', () => {
  assert.strictEqual(dot({ ...CHILD, ...ENDED, agentSeen: true }, 'noChildren'), 'idle');
  assert.strictEqual(dot({ ...CHILD, agentState: 'active' }, 'noChildren'), 'active');
});

// ── буква модели исполнителя ─────────────────────────────────────────────────
//
// Решение Стаса 05.12 и head 05.12 (1a): буква первой буквы семьи модели — и
// только у ребёнка head без своих детей (`headId` непустой, `leaf === true`).

test('буква модели — первая буква семьи в верхнем регистре', () => {
  const { modelLetter } = require('../frontend-src/session-glyph');
  const child = family => ({ headId: 'h1', leaf: true, agentModelFamily: family });
  assert.strictEqual(modelLetter(child('opus')), 'O');
  assert.strictEqual(modelLetter(child('sonnet')), 'S');
  assert.strictEqual(modelLetter(child('haiku')), 'H');
  assert.strictEqual(modelLetter(child('fable')), 'F');
  // Какие семьи бывают, решает агрегатор: незнакомое слово — его буква.
  assert.strictEqual(modelLetter(child('mythos')), 'M');
});

test('буквы модели нет, когда семья неизвестна', () => {
  const { modelLetter } = require('../frontend-src/session-glyph');
  assert.strictEqual(modelLetter({ headId: 'h1', leaf: true }), '');
  assert.strictEqual(modelLetter({ headId: 'h1', leaf: true, agentModelFamily: '' }), '');
  assert.strictEqual(modelLetter({ headId: 'h1', leaf: true, agentModelFamily: '  ' }), '');
  // Поле пишет чужой репозиторий: не строка — значит неизвестна.
  assert.strictEqual(modelLetter({ headId: 'h1', leaf: true, agentModelFamily: 42 }), '');
});

test('буква модели — только у ребёнка head без своих детей', () => {
  const { modelLetter } = require('../frontend-src/session-glyph');
  // Сам head: родителя нет.
  assert.strictEqual(modelLetter({ headId: '', leaf: false, agentModelFamily: 'opus' }), '');
  assert.strictEqual(modelLetter({ leaf: true, agentModelFamily: 'opus' }), '');
  // Coord: ребёнок head, но у него свои дети.
  assert.strictEqual(modelLetter({ headId: 'h1', leaf: false, agentModelFamily: 'sonnet' }), '');
  // Старый агрегатор без `leaf`: исполнителя не угадываем — coord тоже ребёнок.
  assert.strictEqual(modelLetter({ headId: 'h1', agentModelFamily: 'sonnet' }), '');
  // Только строгое `true`.
  assert.strictEqual(modelLetter({ headId: 'h1', leaf: 'true', agentModelFamily: 'sonnet' }), '');
});

test('метка модели: буква, полный id в подсказке, выключатель её снимает', () => {
  const { modelNameHtml } = require('../frontend-src/session-glyph');
  const s = { headId: 'h1', leaf: true, agentModelFamily: 'opus', agentModel: 'claude-opus-5-5[1m]' };
  assert.strictEqual(modelNameHtml(s, true),
    '<span class="model" title="Model: claude-opus-5-5[1m]">O</span>');
  assert.strictEqual(modelNameHtml(s, false), '');
  assert.strictEqual(modelNameHtml({ ...s, leaf: false }, true), '');
  // Сырой id приезжает от чужого репозитория — экранируется.
  assert.ok(modelNameHtml({ ...s, agentModel: 'x"><b>' }, true).includes('title="Model: x&quot;&gt;&lt;b&gt;"'));
  // Без сырого id подсказка говорит семью.
  assert.ok(modelNameHtml({ ...s, agentModel: '' }, true).includes('title="Model: opus"'));
});

// ── Сумма стоимости по дереву head ─────────────────────────────────────────
//
// Агрегатор ещё не выкачен: поле подставлено в данные `--state` руками и
// проходит весь путь — buildSessionList, потом usageHtml, — как настоящее.

const { buildSessionList: buildRows } = require('../frontend-src/session-list');

function headRow(extra) {
  const [row] = buildRows({
    sessions: [Object.assign({
      id: 'h', cwd: '/home/user/x', title: 'head', mtime: 100, live: true,
      kind: 'interactive', agent: { state: 'idle', costUsd: 6, contextPct: 13, updated: 100 },
    }, extra)],
    seen: {},
  });
  return row;
}

test('строка head с суммой дерева: своя стоимость, потом Σ, в углу', () => {
  const row = headRow({ treeCostUsd: 28.4 });
  assert.strictEqual(costHtml(row), '<span class="cost">$6 · <span class="sigma">Σ</span>$28</span>');
  // В колонке остались контекст и кеш: стоимости там нет вовсе, ни своей,
  // ни суммы — иначе она задвоилась бы с углом.
  assert.strictEqual(usageHtml(row), '<div class="usage"><span class="ctx">13%</span></div>');
});

test('нижняя граница суммы рисуется Σ≥', () => {
  assert.strictEqual(costHtml(headRow({ treeCostUsd: 28, treeCostLowerBound: true })),
    '<span class="cost">$6 · <span class="sigma">Σ≥</span>$28</span>');
  // Признак — только строгое true: поле пишет чужой репозиторий.
  assert.strictEqual(costHtml(headRow({ treeCostUsd: 28, treeCostLowerBound: 'yes' })),
    '<span class="cost">$6 · <span class="sigma">Σ</span>$28</span>');
});

test('строка без поля суммы рисуется одной своей стоимостью', () => {
  const plain = costHtml(headRow({}));
  assert.strictEqual(plain, '<span class="cost">$6</span>');
  for (const junk of [null, '28', NaN, -1]) {
    assert.strictEqual(costHtml(headRow({ treeCostUsd: junk })), plain, `treeCostUsd=${junk}`);
  }
});

test('выключенный чекбокс cost убирает и Σ из угла, колонку не трогает', () => {
  const row = headRow({ treeCostUsd: 28, treeCostLowerBound: true });
  assert.strictEqual(costHtml(row, false), '');
  const html = usageHtml(row, { showCost: false });
  assert.doesNotMatch(html, /Σ|\$/);
  assert.match(html, /13%/);
});

test('округление суммы не прячет потраченное', () => {
  // Целые доллары, как у `$N` рядом; но центы дерева — не бесплатно.
  assert.match(costHtml(headRow({ treeCostUsd: 0.4 })), /Σ<\/span>\$1</);
  assert.match(costHtml(headRow({ treeCostUsd: 0 })), /Σ<\/span>\$0</);
  assert.match(costHtml(headRow({ treeCostUsd: 27.5 })), /Σ<\/span>\$28</);
});

test('usageHtml: токены печатаются как 243k, ступень берётся по токенам', () => {
  const row = { agentContextTokens: 243000, agentContextPct: 24 };
  assert.strictEqual(usageHtml(row), '<div class="usage"><span class="ctx warn">243k</span></div>');
  // Режим процентов меняет цифру, а не цвет: ступень та же.
  assert.strictEqual(usageHtml(row, { contextUnit: 'percent' }),
    '<div class="usage"><span class="ctx warn">24%</span></div>');
});

test('usageHtml: ступени по токенам включающие, пороги в тысячах', () => {
  const level = n => /class="ctx ?(\w*)"/.exec(usageHtml({ agentContextTokens: n }))[1];
  assert.strictEqual(level(149999), '');
  assert.strictEqual(level(150000), 'bright');
  assert.strictEqual(level(199999), 'bright');
  assert.strictEqual(level(200000), 'warn');
  assert.strictEqual(level(300000), 'hot');
  // Свои пороги из конфига.
  assert.ok(usageHtml({ agentContextTokens: 120000 },
    { contextTokenLevels: { bright: 50, warn: 100, hot: 500 } }).includes('class="ctx warn"'));
  // Ноль выключает ступень.
  assert.ok(usageHtml({ agentContextTokens: 900000 },
    { contextTokenLevels: { bright: 0, warn: 0, hot: 0 } }).includes('<span class="ctx">'));
});

test('usageHtml: без токенов (старый ccfzf) — проценты и прежние пороги', () => {
  assert.strictEqual(usageHtml({ agentContextPct: 20 }),
    '<div class="usage"><span class="ctx warn">20%</span></div>');
  // Режим токенов без числа токенов проценты не прячет: «0k» у сессии со
  // стопроцентной долей врал бы.
  assert.ok(usageHtml({ agentContextPct: 20 }, { contextUnit: 'tokens' }).includes('>20%<'));
  // Нет ни того, ни другого: ноль в единицах режима.
  assert.strictEqual(usageHtml({}), '<div class="usage"><span class="ctx">0k</span></div>');
  assert.strictEqual(usageHtml({}, { contextUnit: 'percent' }),
    '<div class="usage"><span class="ctx">0%</span></div>');
});

test('usageHtml: мусор в токенах читается нулём', () => {
  for (const junk of ['5', -1, null, NaN, undefined, {}]) {
    assert.strictEqual(usageHtml({ agentContextTokens: junk, agentContextPct: 20 }),
      '<div class="usage"><span class="ctx warn">20%</span></div>', String(junk));
  }
});

test('formatTokens: тысячи, от 999 500 — миллионы, ноль — 0k', () => {
  assert.strictEqual(formatTokens(0), '0k');
  assert.strictEqual(formatTokens(243000), '243k');
  assert.strictEqual(formatTokens(999499), '999k');
  assert.strictEqual(formatTokens(999500), '1.0M');
  assert.strictEqual(formatTokens(1200000), '1.2M');
});

function sub(extra) {
  return Object.assign({
    id: 'a1', description: 'Source <check>', agentType: 'general-purpose', model: 'claude-opus-5-5',
    state: 'active', status: '', costUsd: 4.48,
  }, extra || {});
}

test('модель субагента коротко', () => {
  assert.strictEqual(subagentModelShort('claude-opus-5-5'), 'opus');
  assert.strictEqual(subagentModelShort('claude-sonnet-5-5[1m]'), 'sonnet');
  assert.strictEqual(subagentModelShort('claude-haiku-4-5-20251001'), 'haiku');
  assert.strictEqual(subagentModelShort('claude-3-5-sonnet-20241022'), 'sonnet');
  assert.strictEqual(subagentModelShort('opus'), 'opus');
  assert.strictEqual(subagentModelShort(''), '');
  assert.strictEqual(subagentModelShort(undefined), '');
});

test('видны последние восемь субагентов, остальное счётом', () => {
  const list = Array.from({ length: 11 }, (_, i) => ({ id: `a${i}` }));
  const got = visibleSubagents(list);
  assert.deepStrictEqual(got.shown.map(x => x.id), list.slice(3).map(x => x.id));
  assert.strictEqual(got.more, 3);
  assert.deepStrictEqual(visibleSubagents(list.slice(0, 8)), { shown: list.slice(0, 8), more: 0 });
  assert.deepStrictEqual(visibleSubagents(undefined), { shown: [], more: 0 });
});

test('строка субагента: описание, модель, деньги со знаком ≈', () => {
  const html = subagentRowHtml(sub(), { parentIndex: 5, depth: 1, showCost: true });
  assert.ok(html.includes('class="subagent-row running"'), html);
  // Не `.row`: paint() подсвечивает строки по номеру позиции среди `.row`.
  assert.ok(!/class="row[ "]/.test(html), html);
  assert.ok(html.includes('data-index="5"'), html);
  assert.ok(html.includes('Source &lt;check&gt;'), html);
  assert.ok(!html.includes('<check>'), html);
  assert.ok(html.includes('<span class="sub-model">opus</span>'), html);
  assert.ok(html.includes('≈$4.48'), html);
  assert.ok(html.includes('style="--depth: 2"'), html);
  assert.ok(html.includes(
    'title="Subagent · general-purpose · claude-opus-5-5 · running · ≈$4.48 (estimate from token prices)"'), html);
});

test('законченный субагент приглушён и называет не-completed статус', () => {
  const done = subagentRowHtml(sub({ state: 'done' }), { parentIndex: 0, depth: 0, showCost: true });
  assert.ok(done.includes('class="subagent-row done"'), done);
  assert.ok(!done.includes('sub-status'), done);
  const failed = subagentRowHtml(sub({ state: 'done', status: 'failed' }),
    { parentIndex: 0, depth: 0, showCost: true });
  assert.ok(failed.includes('<span class="sub-status">failed</span>'), failed);
});

test('без денег и с выключенной стоимостью числа у субагента нет', () => {
  const opts = { parentIndex: 0, depth: 0, showCost: true };
  assert.ok(!subagentRowHtml(sub({ costUsd: null }), opts).includes('≈'));
  assert.ok(!subagentRowHtml(sub(), { ...opts, showCost: false }).includes('≈'));
  // Модель без денег остаётся: строку без цены показываем как есть.
  assert.ok(subagentRowHtml(sub({ costUsd: null }), opts).includes('>opus<'));
});

test('строка «ещё N» субагентов ведёт в родителя', () => {
  const html = subagentMoreHtml(3, { parentIndex: 5, depth: 0 });
  assert.ok(html.includes('+3 more'), html);
  assert.ok(html.includes('data-index="5"'), html);
  assert.ok(html.includes('class="subagent-row more"'), html);
  assert.ok(html.includes('style="--depth: 1"'), html);
});

// ── Значок автопилота у имени (поле `autopilot` от ccfzf) ───────────────────

test('значок автопилота — только при autopilot: true', () => {
  const { autopilotNameHtml } = require('../frontend-src/session-glyph');
  const html = autopilotNameHtml({ autopilot: true });
  assert.match(html, /^<span class="apname" title="Autopilot"><svg /, html);
  assert.ok(html.includes('viewBox="0 0 16 16"'), html);
  assert.ok(html.includes('currentColor'), html);
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(html), html);
  // Значков на странице несколько: id внутри svg повторился бы.
  assert.ok(!/\bid=|url\(#/.test(html), html);
  for (const s of [{ autopilot: false }, {}, { autopilot: 'yes' }, null]) assert.strictEqual(autopilotNameHtml(s), '');
});

test('autopilotMarkFor: manual — человек у живой сессии без автопилота', () => {
  const { autopilotNameHtml } = require('../frontend-src/session-glyph');
  const html = autopilotNameHtml({ live: true, autopilot: false }, 'manual');
  assert.match(html, /^<span class="apname" title="No autopilot"><svg /, html);
  assert.ok(html.includes('viewBox="0 0 16 16"'), html);
  assert.ok(html.includes('d="M8 1.9A3 3 0 1 1 8 7.9'), html);
  // Та же обёртка svg, что у перечёркнутого: размеры и видимость общие.
  const crossed = autopilotNameHtml({ autopilot: true });
  assert.strictEqual(html.match(/<svg [^>]*>/)[0], crossed.match(/<svg [^>]*>/)[0]);
  // Обычная сессия (и codex, agy): поля нет, head у неё тоже нет.
  assert.strictEqual(autopilotNameHtml({ live: true }, 'manual'), html);
  assert.strictEqual(autopilotNameHtml({ live: true, headId: '', vendor: 'codex' }, 'manual'), html);
  // Вложенная head — тоже head: у неё есть поле.
  assert.strictEqual(autopilotNameHtml({ live: true, autopilot: false, headId: 'h' }, 'manual'), html);
  for (const s of [
    { live: true, autopilot: true },
    { live: true, headId: 'h' },           // исполнитель или coord
    { live: false, autopilot: false },     // закрытая
    { autopilot: false }, {},
    { live: true, kind: 'zellij' },        // не сессия агента
    null,
  ]) assert.strictEqual(autopilotNameHtml(s, 'manual'), '', JSON.stringify(s));
});

test('autopilotMarkFor: умолчание не изменилось; hideAutopilotMark прячет оба значка', () => {
  const { autopilotNameHtml } = require('../frontend-src/session-glyph');
  assert.strictEqual(autopilotNameHtml({ live: true, autopilot: false }), '');
  assert.strictEqual(autopilotNameHtml({ live: true }, 'autopilot'), '');
  assert.match(autopilotNameHtml({ autopilot: true }, 'autopilot'), /title="Autopilot"/);
  for (const [s, markFor] of [[{ autopilot: true }, 'autopilot'], [{ live: true, autopilot: false }, 'manual']]) {
    assert.strictEqual(autopilotNameHtml({ ...s, hideAutopilotMark: true }, markFor), '', markFor);
  }
});

// ── Значок telegram-connect у имени (поле `telegram` от ccfzf) ──────────────

test('значок telegram: самолётик 13px цветом подписи, без поля — пусто', () => {
  const { telegramNameHtml } = require('../frontend-src/session-glyph');
  const html = telegramNameHtml({ telegram: { title: 'Анна Тестова', chat: '@anna_test', topic: null } });
  assert.match(html, /^<span class="tgname" title="[^"]*"><svg [^>]*aria-hidden="true"><path d="M16\.906 7\.224/, html);
  assert.ok(html.includes('viewBox="5.2 5.8 13.6 13.6"'), html);
  assert.ok(html.includes('width="13" height="13" fill="currentColor"'), html);
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(html), html);
  // Значков на странице несколько: id внутри svg повторился бы.
  assert.ok(!/\bid=|url\(#/.test(html), html);
  for (const s of [{ telegram: null }, {}, null]) assert.strictEqual(telegramNameHtml(s), '');
});

test('подсказка значка telegram: название, логин в скобках и топик', () => {
  const { telegramNameHtml } = require('../frontend-src/session-glyph');
  const tip = (title, chat, topic = null) =>
    telegramNameHtml({ telegram: { title, chat, topic } }).match(/title="([^"]*)"/)[1];
  assert.strictEqual(tip('Анна Тестова', '@anna_test'), 'Telegram: Анна Тестова (@anna_test)');
  assert.strictEqual(tip('Проект', '@proj_test', 12), 'Telegram: Проект (@proj_test), topic 12');
  // Подключён не логином — только название. `connect last` оставляет в поле
  // само слово: логин telegram-resender обратно не пишет.
  for (const chat of ['last', 'anna_test', '-100123', '123456', 'https://t.me/proj_test', 't.me/+AbCdEf', 'Проект Альфа', '']) {
    assert.strictEqual(tip('Проект', chat), 'Telegram: Проект', chat);
  }
  // Названия нет — агрегатор ставит им чат, и повторять его в скобках незачем.
  assert.strictEqual(tip('@anna_test', '@anna_test'), 'Telegram: @anna_test');
  assert.strictEqual(tip('anna_test', 'anna_test'), 'Telegram: anna_test');
  assert.strictEqual(tip('last', 'last'), 'Telegram: last');
  assert.strictEqual(tip('-100123', '-100123', 7), 'Telegram: -100123, topic 7');
});

test('название чата пишут чужие люди: подсказка значка telegram экранирована', () => {
  const { telegramNameHtml } = require('../frontend-src/session-glyph');
  const html = telegramNameHtml({ telegram: { title: '"><img src=x>', chat: '"@<b>', topic: null } });
  assert.ok(!html.includes('<img') && !html.includes('<b>'), html);
  assert.ok(html.includes('title="Telegram: &quot;&gt;&lt;img src=x&gt;"'), html);
});

test('значок разрыва: разорванная цепь 13px, подсказка по виду разрыва, без признака пусто', () => {
  const { disconnectedNameHtml } = require('../frontend-src/session-glyph');
  const tip = s => disconnectedNameHtml(s).match(/^<span class="dcname" title="([^"]*)"><svg /)[1];
  assert.strictEqual(tip({ disconnected: true, lost: true }), 'Disconnected: the window is left, the agent is gone');
  assert.strictEqual(tip({ disconnected: true }), 'Disconnected: the ssh link is stuck, the agent is running');
  const html = disconnectedNameHtml({ disconnected: true });
  assert.ok(html.includes('width="13" height="13"') && html.includes('stroke="currentColor"'), html);
  assert.ok(!/#[0-9a-f]{3,8}\b|\bid=/i.test(html), html);
  for (const s of [{}, { disconnected: false, lost: false }, null]) assert.strictEqual(disconnectedNameHtml(s), '');
});
