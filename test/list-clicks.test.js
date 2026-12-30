// Значок автопилота, клик по строке и пункт `Show` (требования Стаса 27.12).
const { test } = require('node:test');
const assert = require('node:assert');
const { normalizeConfig, DEFAULTS, AUTOPILOT_MARKS, AUTOPILOT_MARK_FOR, STEP_STRIPS, SESSION_CLICKS } = require('../frontend-src/config-shape');
const { PAGES } = require('../frontend-src/settings-form');
const { availableActions, menuEntries, phoneActions } = require('../frontend-src/session-actions');
const { actionIcon } = require('../frontend-src/action-icons');
const { autopilotNameHtml } = require('../frontend-src/session-glyph');
const { ICONS, AUTOPILOT_SHAPE } = require('../frontend-src/picker-ask');
const { runActionCalls } = require('./run-action');

const KEYS = { autopilotMark: AUTOPILOT_MARKS, sessionClick: SESSION_CLICKS, sessionCtrlClick: SESSION_CLICKS };

test('три ключа: умолчания, свои значения и кривое значение', () => {
  assert.deepStrictEqual(Object.keys(KEYS).map(k => DEFAULTS[k]), ['always', 'terminal', 'terminal']);
  for (const [key, values] of Object.entries(KEYS)) {
    for (const value of values) assert.strictEqual(normalizeConfig({ [key]: value })[key], value);
    for (const bad of [undefined, '', 'open', 'hover', true, 1]) {
      assert.strictEqual(normalizeConfig({ [key]: bad })[key], DEFAULTS[key], `${key}: ${bad}`);
    }
  }
});

test('три ключа есть в окне настроек с теми же значениями', () => {
  // autopilotMark стоит на вкладке Columns, клики — на Window popup.
  const fields = PAGES.flatMap(p => p.fields);
  for (const [key, values] of Object.entries(KEYS)) {
    const field = fields.find(f => f.id === key);
    assert.strictEqual(field.type, 'choice', key);
    assert.strictEqual(field.default, DEFAULTS[key], key);
    assert.deepStrictEqual(field.options.map(o => o.value), values, key);
  }
});

test('stepStrip: умолчание, свои значения, кривое значение и поле настроек', () => {
  assert.strictEqual(DEFAULTS.stepStrip, 'bottom');
  assert.deepStrictEqual(STEP_STRIPS, ['top', 'left', 'right', 'line', 'bottom']);
  for (const value of STEP_STRIPS) assert.strictEqual(normalizeConfig({ stepStrip: value }).stepStrip, value);
  for (const bad of [undefined, '', 'under', true, 1]) {
    assert.strictEqual(normalizeConfig({ stepStrip: bad }).stepStrip, 'bottom', String(bad));
  }
  const field = PAGES.find(p => p.id === 'columns').fields[3];
  assert.deepStrictEqual([field.id, field.label, field.type, field.default],
    ['stepStrip', 'Step progress bar', 'choice', 'bottom']);
  assert.deepStrictEqual(field.options.map(o => [o.value, o.label]), [
    ['top', 'Top edge'], ['left', 'Left edge'], ['right', 'Right edge'],
    ['line', 'Under the step line'], ['bottom', 'Bottom edge'],
  ]);
});

test('autopilotMarkFor: умолчание, свои значения, кривое значение и поле настроек', () => {
  assert.strictEqual(DEFAULTS.autopilotMarkFor, 'autopilot');
  assert.deepStrictEqual(AUTOPILOT_MARK_FOR, ['autopilot', 'manual']);
  for (const value of AUTOPILOT_MARK_FOR) {
    assert.strictEqual(normalizeConfig({ autopilotMarkFor: value }).autopilotMarkFor, value);
  }
  for (const bad of [undefined, '', 'never', true, 1]) {
    assert.strictEqual(normalizeConfig({ autopilotMarkFor: bad }).autopilotMarkFor, 'autopilot', String(bad));
  }
  const field = PAGES.find(p => p.id === 'columns').fields.find(f => f.id === 'autopilotMarkFor');
  assert.strictEqual(field.type, 'choice');
  assert.strictEqual(field.label, 'Show the autopilot mark on');
  assert.strictEqual(field.default, DEFAULTS.autopilotMarkFor);
  assert.deepStrictEqual(field.options.map(o => [o.value, o.label]), [
    ['autopilot', 'Sessions on autopilot (crossed-out person)'],
    ['manual', 'Sessions without autopilot (person)'],
  ]);
});

const ROW = { id: 's1', live: true, cwd: '/w', autopilot: true };
const shape = actions => menuEntries(actions).map(e => (e.kind === 'separator' ? '---' : e.action.id));

test('Show и Answer — первые два пункта, под ними разделитель', () => {
  assert.deepStrictEqual(shape(availableActions(ROW, {}, { os: 'windows' })).slice(0, 3), ['show', 'answer', '---']);
  // Мак: Answer нет — Show и разделитель.
  assert.deepStrictEqual(shape(availableActions(ROW, {}, { os: 'macos' })).slice(0, 2), ['show', '---']);
});

test('Show нет у проекта, снимка, zellij и в меню телефона', () => {
  for (const kind of ['project', 'zellij', 'snapshot', 'snapshot-session', 'snapshot-day', 'section', 'sublist-group']) {
    assert.ok(!availableActions({ ...ROW, kind }, {}, { os: 'windows' }).some(a => a.id === 'show'), kind);
  }
  const phone = phoneActions(availableActions(ROW, {}, { os: 'windows' }), { canRaise: true });
  assert.ok(!phone.some(a => a.id === 'show'));
});

test('Show делает то же, что Enter на строке сессии', () => {
  assert.deepStrictEqual(runActionCalls(ROW, 'show'), [['openSession']]);
});

test('значки Show, Answer и Autopilot свои, цвет по теме', () => {
  const src = (id, theme) => decodeURIComponent(actionIcon({ id }, {}, theme).src);
  for (const id of ['show', 'answer', 'autopilot']) {
    assert.ok(src(id, 'dark').includes('#e6edf3'), id);
    assert.ok(src(id, 'light').includes('#1f2328'), id);
  }
  assert.ok(src('answer', 'dark').includes(ICONS.answer));
});

test('перечёркнутый человек один на строку, меню и ask', () => {
  const menu = decodeURIComponent(actionIcon({ id: 'autopilot' }, {}, 'dark').src);
  for (const [where, markup] of [['строка', autopilotNameHtml(ROW)], ['меню', menu], ['ask', ICONS.autopilot]]) {
    assert.ok(markup.includes(AUTOPILOT_SHAPE), where);
  }
});

test('значок и пункт автопилота работают для head-сессий codex и agy', () => {
  for (const vendor of ['agy', 'codex']) {
    assert.ok(autopilotNameHtml({ ...ROW, vendor, autopilot: true }, 'autopilot').includes(AUTOPILOT_SHAPE), vendor);
    assert.strictEqual(autopilotNameHtml({ ...ROW, vendor, autopilot: true }, 'manual'), '', vendor);
    assert.ok(autopilotNameHtml({ ...ROW, vendor, autopilot: false }, 'manual').includes('title="No autopilot"'), vendor);
    const actions = availableActions({ ...ROW, vendor, autopilot: true }, {}, { os: 'windows', windowHere: true });
    assert.deepStrictEqual(actions.find(a => a.id === 'autopilot'), { id: 'autopilot', label: 'Autopilot off' }, vendor);
  }
});
