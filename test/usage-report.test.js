const { test } = require('node:test');
const assert = require('node:assert');
const { report, configFlags } = require('../scripts/usage-report');

const line = (day, id) => JSON.stringify({ t: `${day}T10:00:00+05:00`, id, win: 'picker', via: 'key' });
const NOW = new Date(2026, 11, 26, 12);
const row = (out, id) => out.split('\n').find(l => l.startsWith(`${id} `)).split(/ {2,}/);

test('файлы складываются, фича без вызовов видна, битая строка считается', () => {
  const nb = [line('2026-12-25', 'list.open'), line('2026-12-26', 'list.open'), '{"id":"list.op'].join('\n');
  const mac = `${line('2026-12-26', 'list.open')}\n${line('2026-10-01', 'status.sort')}\n`;
  const out = report({ texts: [nb, mac], now: NOW });
  assert.match(out, /^Data since 2026-10-01 \(87 days\)\./);
  assert.doesNotMatch(out, /Less than/);
  assert.match(out, /Phone usage is not counted\./);
  assert.match(out, /Skipped broken lines: 1/);
  assert.deepStrictEqual(row(out, 'list.open').slice(2), ['2026-12-26', '2', '3']);
  assert.deepStrictEqual(row(out, 'status.sort').slice(2), ['2026-10-01', '0', '1']);
  assert.deepStrictEqual(row(out, 'list.drag').slice(2), ['never', '0', '0']);
  assert.ok(out.indexOf('list.drag ') < out.indexOf('list.open '), 'неиспользуемые сверху');
  assert.match(out, /restore +Restore snapshot \(rare\)/);
});

test('мало данных — сказано прямо', () => {
  const out = report({ texts: [line('2026-12-26', 'list.open')], now: NOW });
  assert.match(out, /Data since 2026-12-26 \(1 day\)\.\nLess than 30 days of data/);
  assert.match(report({ texts: [''], now: NOW }), /^No data yet\./);
});

test('из config.yaml выходят только булевы значения названных ключей', () => {
  const config = [
    'sshHost: secret-host', 'password: true', 'hideOnBlur: false # comment', 'autoCompact:',
    '  enabled: true', '  token: abc', 'scrim:', '  wide: maybe',
  ].join('\n');
  assert.deepStrictEqual(configFlags(config), { hideOnBlur: 'false', 'autoCompact.enabled': 'true' });
  const out = report({ texts: [''], now: NOW, config, ui: { toggles: { showId: { list: false } }, tree: true } });
  assert.doesNotMatch(out, /secret-host|password|token|abc/);
  assert.match(out, /hideOnBlur +false/);
  assert.match(out, / {2}id +off/);
  assert.match(out, /tree view +on/);
});

test('панели из ui.json: обе раскладки, чужие ключи и значения не выходят', () => {
  const ui = {
    collapsed: { wide: { past: true, 'type:client-x': true }, narrow: { 'past:2': false } },
    hidden: { narrow: { zellij: true, 'secret-panel': true, live: 'secret-value' } },
    order: { narrow: ['secret-key'] },
  };
  const out = report({ texts: [''], now: NOW, ui });
  const panel = name => out.split('\n').find(l => l.startsWith(`  ${name} `)).trim().split(/ {2,}/).slice(1);
  assert.deepStrictEqual(panel('History'), ['collapsed', 'collapsed']);
  assert.deepStrictEqual(panel('Zellij'), ['hidden', 'open']);
  assert.deepStrictEqual(panel('Local sessions'), ['open', 'open']);
  assert.doesNotMatch(out, /secret|client-x|desktop 2/);
});
