// Закреплённые зоны списка и Answer (`listZoneOpen`, `answersZoneOpen`): ключи
// конфига, поля настроек и подсказка на Alt+стрелки. Геометрию проверяют тесты
// `window_zones.rs`.

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeConfig } = require('../frontend-src/config-shape');
const { PAGES, configToFields, fieldsToPatch } = require('../frontend-src/settings-form');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('галки выключены, зоны по умолчанию 1-1 и 1-2', () => {
  const config = normalizeConfig(null);
  assert.strictEqual(config.listZoneOpen, false);
  assert.strictEqual(config.listZone, '1-1');
  assert.strictEqual(config.answersZoneOpen, false);
  assert.strictEqual(config.answersZone, '1-2');
  assert.strictEqual(normalizeConfig({ listZoneOpen: 'yes' }).listZoneOpen, false);
  assert.strictEqual(normalizeConfig({ answersZoneOpen: true }).answersZoneOpen, true);
});

test('зона принимается с -, : и запятой, мусор — умолчание', () => {
  for (const raw of ['2-3', '2:3', '2,3', ' 2 - 3 ']) {
    assert.strictEqual(normalizeConfig({ listZone: raw }).listZone, '2-3', raw);
  }
  // 61 — это `1:1` без кавычек, прочитанное по YAML 1.1.
  for (const junk of ['', '0-1', '1-0', '1', '1-1-1', 'a-b', 61, null]) {
    assert.strictEqual(normalizeConfig({ answersZone: junk }).answersZone, '1-2', String(junk));
  }
});

test('поля стоят рядом с persistent-галками и только на Windows', () => {
  const ids = page => PAGES.find(p => p.id === page).fields.map(f => f.id);
  const after = (page, id) => ids(page).slice(ids(page).indexOf(id) + 1, ids(page).indexOf(id) + 3);
  assert.deepStrictEqual(after('general', 'listPersistent'), ['listZoneOpen', 'listZone']);
  assert.deepStrictEqual(after('answers', 'answersPersistent'), ['answersZoneOpen', 'answersZone']);
  const fields = PAGES.flatMap(p => p.fields || []).filter(f => /Zone(Open)?$/.test(f.id));
  assert.strictEqual(fields.length, 4);
  for (const field of fields) assert.strictEqual(field.os, 'windows', field.id);
});

test('сохранённая зона записывается как 1-1', () => {
  const fields = configToFields({});
  assert.strictEqual(fields.listZone, '1-1');
  assert.strictEqual(fields.answersZone, '1-2');
  assert.strictEqual(fieldsToPatch({ ...fields, listZone: '2:1' }, {}).listZone, '2-1');
  // Недописанное (автосейв идёт по ходу набора) файл не трогает, как у чисел:
  // иначе окно прыгало бы в умолчание посреди ввода.
  const own = { listZone: '2-1' };
  assert.strictEqual(fieldsToPatch({ ...configToFields(own), listZone: '2-' }, own).listZone, undefined);
});

test('окно настроек не показывает поля чужой системы', () => {
  assert.match(read('settings.html'), /filter\(\s*field => !field\.os \|\| field\.os === /);
});

test('на Alt+стрелки в окне с зоной страница объясняет отказ', () => {
  assert.match(read('sessions.html'),
    /invoke\('resize_picker', \{ dx: resize\[0\], dy: resize\[1\] \}\)\s*\.then\(\s*zoned => \{\s*if \(zoned\) showNotice\('Size is set by the window zone'\);/);
});
