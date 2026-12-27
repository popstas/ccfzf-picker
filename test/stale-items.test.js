const { test } = require('node:test');
const assert = require('node:assert');
const { isStale, staleClass } = require('../frontend-src/stale-items');

const NOW = 2_000_000;
const STALE = { enabled: true, sessionHours: 2, compactMinutes: 10, projectHours: 24, opacity: 0.5 };

test('сессия становится старой ровно на пороге', () => {
  assert.strictEqual(isStale({ lastActivity: NOW - 7199 }, NOW, STALE, 'session'), false);
  assert.strictEqual(isStale({ lastActivity: NOW - 7200 }, NOW, STALE, 'session'), true);
  assert.strictEqual(staleClass({ lastActivity: NOW - 7200 }, NOW, STALE, 'session'), ' stale');
});

test('live и window не дают исключений старой сессии', () => {
  for (const row of [
    { lastActivity: NOW - 7200, live: true, window: { id: 1 } },
    { lastActivity: NOW - 7200, live: true },
    { lastActivity: NOW - 7200, live: false, window: { id: 1 } },
    { lastActivity: NOW - 7200, live: false },
  ]) {
    assert.strictEqual(isStale(row, NOW, STALE, 'session'), true, JSON.stringify(row));
  }
});

test('проект становится stale на часовом пороге включительно', () => {
  assert.strictEqual(
    isStale({ lastActivity: NOW - 24 * 3600 + 1 }, NOW, STALE, 'project'),
    false,
  );
  assert.strictEqual(
    isStale({ lastActivity: NOW - 24 * 3600 }, NOW, STALE, 'project'),
    true,
  );
});

test('выключенный режим и неизвестный возраст не затемняют', () => {
  assert.strictEqual(
    isStale({ lastActivity: NOW - 999999 }, NOW, { ...STALE, enabled: false }, 'session'),
    false,
  );
  for (const lastActivity of [undefined, null, 0, 'bad', NOW + 1]) {
    assert.strictEqual(isStale({ lastActivity }, NOW, STALE, 'session'), false);
  }
  assert.strictEqual(isStale({ lastActivity: NOW - 999999 }, NOW, STALE, 'zellij'), false);
  assert.strictEqual(staleClass({}, NOW, STALE, 'session'), '');
});

test('логический и строковый lastActivity не считаются возрастом', () => {
  for (const lastActivity of [true, false, String(NOW - 7200)]) {
    assert.strictEqual(isStale({ lastActivity }, NOW, STALE, 'session'), false);
  }
});

test('испорченный порог не роняет isStale — проверка стоит после умножения', () => {
  // Ранней проверки по amount больше нет: она была лишней (хвостовая по
  // threshold ловит те же случаи), а переполнение произведения (amount ->
  // Infinity) она не замечала бы вовсе, потому что смотрела на amount, а не
  // на итог умножения.
  const row = { lastActivity: NOW - 999999 };
  for (const kind of ['session', 'project']) {
    for (const projectHours of [0, -1, NaN]) {
      assert.strictEqual(
        isStale(row, NOW, { ...STALE, projectHours, sessionHours: projectHours }, kind),
        false,
        `${kind}/${projectHours}`,
      );
    }
    // amount * 3600 переполняется до Infinity — тем самым его отсекает
    // именно проверка threshold, а не отдельная граница до умножения.
    assert.strictEqual(
      isStale(row, NOW, { ...STALE, projectHours: 1e308, sessionHours: 1e308 }, kind),
      false,
      `${kind}/overflow`,
    );
  }
});

test('свёрнутое окно старит строку независимо от её свежести', () => {
  // Свёрнутость — факт, а не догадка по времени: сессия, отвечавшая секунду
  // назад, но убранная в Dock, на экране не стоит.
  const fresh = { lastActivity: NOW - 1 };
  assert.strictEqual(isStale(fresh, NOW, STALE, 'session', true), true);
  assert.strictEqual(staleClass(fresh, NOW, STALE, 'session', true), ' stale');
  assert.strictEqual(isStale(fresh, NOW, STALE, 'session', false), false);
});

test('свёрнутость подчиняется галке dim stale', () => {
  // Иначе снятая галка не гасила бы затемнение целиком, и строка, тускнеющая
  // вопреки ей, читалась бы как поломка.
  assert.strictEqual(
    isStale({ lastActivity: NOW - 1 }, NOW, { ...STALE, enabled: false }, 'session', true),
    false,
  );
});

test('свёрнутость не старит строки, у которых нет возраста', () => {
  // Снимки и Zellij затемнением не заведуют вовсе — то же правило, что у
  // возраста: у них другой смысл строки.
  assert.strictEqual(isStale({ lastActivity: NOW - 1 }, NOW, STALE, 'zellij', true), false);
  assert.strictEqual(isStale({ lastActivity: NOW - 1 }, NOW, STALE, 'snapshot', true), false);
});

test('несказанная свёрнутость ничего не меняет', () => {
  // Зовущий из старого кода передаёт четыре довода, и строка обязана
  // оставаться такой же, какой была до появления пятого.
  assert.strictEqual(isStale({ lastActivity: NOW - 7200 }, NOW, STALE, 'session'), true);
  assert.strictEqual(isStale({ lastActivity: NOW - 1 }, NOW, STALE, 'session'), false);
  assert.strictEqual(isStale({ lastActivity: NOW - 1 }, NOW, STALE, 'session', 'да'), false);
});

test('сжатая и не продолженная сессия гаснет через десять минут после сжатия', () => {
  // Решение Стаса 18.12.2026 (заменило решение 24.11): порог у такой строки
  // свой, а не `sessionHours`, и отсчитывается он от сжатия — даже если
  // отметка хука старше на часы.
  const row = { lastActivity: NOW - 5 * 3600, agentCompactAt: NOW - 9 * 60 };
  assert.strictEqual(isStale(row, NOW, STALE, 'session'), false);
  assert.strictEqual(staleClass(row, NOW, STALE, 'session'), '');
  assert.strictEqual(isStale({ ...row, agentCompactAt: NOW - 10 * 60 + 1 }, NOW, STALE, 'session'), false);
  assert.strictEqual(isStale({ ...row, agentCompactAt: NOW - 10 * 60 }, NOW, STALE, 'session'), true);
});

test('сжатие в ту же секунду, что и активность, — сжатая сессия', () => {
  const row = { lastActivity: NOW - 10 * 60, agentCompactAt: NOW - 10 * 60 };
  assert.strictEqual(isStale(row, NOW, STALE, 'session'), true);
});

test('порог сжатой берётся из stale.compactMinutes', () => {
  const row = { lastActivity: NOW - 3600, agentCompactAt: NOW - 10 * 60 };
  const slow = { ...STALE, compactMinutes: 30 };
  assert.strictEqual(isStale(row, NOW, slow, 'session'), false);
  assert.strictEqual(isStale({ ...row, agentCompactAt: NOW - 30 * 60 }, NOW, slow, 'session'), true);
});

test('продолженная после сжатия сессия живёт по обычному порогу', () => {
  const row = { lastActivity: NOW - 11 * 60, agentCompactAt: NOW - 20 * 60 };
  assert.strictEqual(isStale(row, NOW, STALE, 'session'), false);
  assert.strictEqual(isStale({ lastActivity: NOW - 7200, agentCompactAt: NOW - 3 * 3600 },
    NOW, STALE, 'session'), true);
});

test('сжатие без отметки активности считается отметкой', () => {
  assert.strictEqual(isStale({ agentCompactAt: NOW - 9 * 60 }, NOW, STALE, 'session'), false);
  assert.strictEqual(isStale({ agentCompactAt: NOW - 10 * 60 }, NOW, STALE, 'session'), true);
});

test('сжатость подчиняется галке dim stale и не трогает чужие виды строк', () => {
  const row = { lastActivity: NOW - 3 * 3600, agentCompactAt: NOW - 3600 };
  assert.strictEqual(isStale(row, NOW, { ...STALE, enabled: false }, 'session'), false);
  // У проекта своего сжатия нет: он гаснет по своему порогу.
  assert.strictEqual(isStale({ lastActivity: NOW - 3600, agentCompactAt: NOW - 3600 }, NOW, STALE, 'project'), false);
  assert.strictEqual(isStale(row, NOW, STALE, 'zellij'), false);
});

test('snoozed гасит свежую сессию, но подчиняется галке dim stale и не трогает чужие виды', () => {
  const fresh = { lastActivity: NOW - 10 };
  assert.strictEqual(isStale(fresh, NOW, STALE, 'session', false, { snoozed: true }), true);
  assert.strictEqual(staleClass(fresh, NOW, STALE, 'session', false, { snoozed: true }), ' stale');
  assert.strictEqual(isStale(fresh, NOW, { ...STALE, enabled: false }, 'session', false, { snoozed: true }), false);
  assert.strictEqual(isStale(fresh, NOW, STALE, 'project', false, { snoozed: true }), false);
  assert.strictEqual(isStale(fresh, NOW, STALE, 'zellij', false, { snoozed: true }), false);
});

test('wakeAt снимает возрастной и compact-dimmed с проснувшейся сессии, не трогая minimized', () => {
  const old = { lastActivity: NOW - 5 * 3600 };
  // Без wakeAt сессия давно погашена; с недавним wakeAt — снова яркая.
  assert.strictEqual(isStale(old, NOW, STALE, 'session', false), true);
  assert.strictEqual(isStale(old, NOW, STALE, 'session', false, { wakeAt: NOW - 60 }), false);
  // Через sessionHours после wakeAt снова гаснет.
  assert.strictEqual(isStale(old, NOW, STALE, 'session', false, { wakeAt: NOW - 7200 }), true);
  // Сжатая до пробуждения тоже перестаёт быть тусклой после wakeAt.
  const compactedBeforeWake = { lastActivity: NOW - 5 * 3600, agentCompactAt: NOW - 20 * 60 };
  assert.strictEqual(isStale(compactedBeforeWake, NOW, STALE, 'session', false), true);
  assert.strictEqual(isStale(compactedBeforeWake, NOW, STALE, 'session', false, { wakeAt: NOW - 60 }), false);
  // Свёрнутое окно wakeAt не отменяет.
  assert.strictEqual(isStale(old, NOW, STALE, 'session', true, { wakeAt: NOW - 60 }), true);
});

test('workingBelow снимает возраст и сжатие, но не свёрнутое окно и не snooze', () => {
  // Метку ставит Rust (`place_order::mark_working_below`): под сессией работают.
  const old = { lastActivity: NOW - 5 * 3600, workingBelow: true };
  const compacted = { lastActivity: NOW - 3600, agentCompactAt: NOW - 3600, workingBelow: true };
  assert.strictEqual(isStale(old, NOW, STALE, 'session'), false);
  assert.strictEqual(isStale(compacted, NOW, STALE, 'session'), false);
  assert.strictEqual(isStale(old, NOW, STALE, 'session', true), true);
  assert.strictEqual(isStale(old, NOW, STALE, 'session', false, { snoozed: true }), true);
});
