// Окна списка и Answer после перезапуска (`listReopen`, `answersReopen`): настройки
// и сигнал страницы о готовности. Что открыть и когда — тесты `reopen.rs`.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { normalizeConfig } = require('../frontend-src/config-shape.js');
const { PAGES } = require('../frontend-src/settings-form.js');

const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');

const GALKI = [['general', 'listReopen', 'listPersistent'], ['answers', 'answersReopen', 'answersPersistent']];

for (const [page, key, persistent] of GALKI) {
  test(`${key}: умолчание выключено, включает только true`, () => {
    assert.strictEqual(normalizeConfig(null)[key], false);
    assert.strictEqual(normalizeConfig({ [key]: true })[key], true);
    for (const junk of ['true', 1, {}, null]) {
      assert.strictEqual(normalizeConfig({ [key]: junk })[key], false, String(junk));
    }
  });

  test(`${key}: галка под ${persistent}, и подсказка называет эту зависимость`, () => {
    const fields = PAGES.find(p => p.id === page).fields;
    const at = fields.findIndex(f => f.id === persistent);
    const field = fields[at + 1];
    assert.strictEqual(field.id, key);
    assert.strictEqual(field.label, 'Reopen after restart');
    assert.strictEqual(field.type, 'bool');
    assert.strictEqual(field.default, false);
    assert.ok(field.hint.includes(fields[at].label), field.hint);
    assert.strictEqual(field.os, undefined, 'и мак тоже');
  });
}

test('страница говорит о готовности после подписок и своего pin', () => {
  const html = read('sessions.html');
  const ready = html.indexOf("invoke('page_ready')");
  assert.ok(ready > 0, 'page_ready никто не зовёт');
  // Раньше подписки событие показа пропало бы, раньше pin — `once` затёрся бы `off`.
  for (const before of ["listen('answers-open'", "listen('picker-shown'", "if (ROLE === 'picker') sendPin();"]) {
    const at = html.indexOf(before);
    assert.ok(at > 0 && at < ready, before);
  }
});

test('телефон page_ready не исполняет', () => {
  assert.match(read('web', 'shim.js'), /'page_ready'/);
});
