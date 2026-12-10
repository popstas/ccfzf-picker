// Строка «N sessions waiting» и её клавиша — то, что видно только на странице.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');

test('^R входит в режим ответов без id и не перезагружает страницу', () => {
  const branch = SESSIONS_HTML.match(/if \(plainCtrl && e\.code === 'KeyR'\) \{[\s\S]*?\n {4}\}\n/);
  assert.ok(branch, 'ветки ^R нет');
  // preventDefault раньше проверки системы: иначе на маке webview перезагрузился бы.
  assert.match(branch[0], /e\.preventDefault\(\);[\s\S]*if \(answersHere\(\)\) openAnswers\(\);/);
  // От панели `waiting` клавиша не зависит: её можно спрятать в настройках.
  assert.doesNotMatch(branch[0], /panel|section|waitingCount/i);
});
