// Конфиги людей несут блок `mqtt:` с тех пор, когда пикер говорил с менеджером
// и через брокер. Блок не читается, но и не трогается: сохранение настроек
// обязано оставить его как был (сторож на стороне файла — в main.rs).
const { test } = require('node:test');
const assert = require('node:assert');
const { normalizeConfig } = require('../frontend-src/config-shape');
const { PAGES, configToFields, fieldsToPatch, validate } = require('../frontend-src/settings-form');
const SessionWindows = require('../frontend-src/session-windows');
const { chooseEnterAction } = require('../frontend-src/open-transport');

const OLD = {
  mqtt: {
    enabled: false, host: 'mqtts://broker.example:8883', port: 8883,
    user: 'someone', password: 'secret', base: 'home/room/pc', ca: '/etc/ca.pem',
  },
  windowHost: 'box-one',
  pickerSize: { narrow: { height: 0 }, wide: { height: 0 } },
};

test('конфиг с полным блоком mqtt читается, блок страница не получает', () => {
  const config = normalizeConfig(OLD);
  assert.strictEqual(config.windowHost, 'box-one');
  assert.ok(!('mqtt' in config));
});

test('настройки про блок mqtt не знают и в патч его не кладут', () => {
  assert.ok(!PAGES.some(p => p.fields.some(f => f.id.startsWith('mqtt.'))));
  const fields = configToFields(OLD);
  assert.deepStrictEqual(validate(fields), []);
  assert.deepStrictEqual(fieldsToPatch({ ...fields, windowHost: 'box-two' }, OLD), { windowHost: 'box-two' });
});

test('менеджер без http-адреса — цели без адреса и открытие строки локально', () => {
  const state = { windowHosts: [{ host: 'box-one', pid: 7, canFocus: true, openSession: true }] };
  const row = { id: 'aaa', kind: 'interactive', cwd: '/p/site', window: { host: 'box-one', pid: 7 } };
  assert.strictEqual(SessionWindows.managerHttp(state, 'box-one'), '');
  assert.deepStrictEqual(SessionWindows.unreadTargets(row, state, 'box-one'), [{ http: '' }]);
  const manager = SessionWindows.openManager(state, 'box-one');
  const reachable = Boolean(SessionWindows.managerHttp(state, 'box-one'));
  assert.strictEqual(chooseEnterAction(row, 'resume', manager, 'box-one', reachable), 'local');
});
