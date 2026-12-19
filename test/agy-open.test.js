const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const { vendorNewCommand, inDir, q } = require('../frontend-src/open-strategy');
const { availableActions } = require('../frontend-src/session-actions');
const { buildProjectList } = require('../frontend-src/project-list');

const SESSIONS_HTML = fs.readFileSync(path.join(__dirname, '..', 'sessions.html'), 'utf8');
const ids = (row, opts) => availableActions(row, {}, opts).map(a => a.id);

const sshSession = (extra = {}) => ({
  kind: 'interactive',
  id: 'f8ef5e26-24b7-47f7-822c-812a5c25002a',
  cwd: '/home/user/projects/x',
  source: 'remote-host',
  live: false,
  ...extra,
});

test('новый agy в каталоге: ccfzf --agy-new через интерактивный шелл, путь с ; — отказ', () => {
  assert.strictEqual(
    vendorNewCommand('agy', '/home/user/projects/x/'),
    inDir('/home/user/projects/x', `ccfzf --agy-new ${q('/home/user/projects/x')} --kiosk`),
  );
  assert.strictEqual(
    vendorNewCommand('agy', "/home/user/it's"),
    inDir("/home/user/it's", `ccfzf --agy-new ${q("/home/user/it's")} --kiosk`),
  );
  assert.strictEqual(vendorNewCommand('agy', '/home/user/a;b'), '');
  assert.strictEqual(vendorNewCommand('agy', ''), '');
  assert.ok(!vendorNewCommand('agy', '/home/user/projects/x').includes(';'));
});

test('Open in Antigravity — у проекта и у всех ssh-сессий (Claude, Codex, живой и закрытый agy)', () => {
  const expected = { id: 'agy-new', label: 'Open in Antigravity' };
  const claude = availableActions(sshSession(), {});
  assert.deepStrictEqual(claude.find(a => a.id === 'agy-new'), expected);

  const codex = availableActions(sshSession({ vendor: 'codex', live: true, pid: 42 }), {});
  assert.deepStrictEqual(codex.find(a => a.id === 'agy-new'), expected);

  const liveAgy = availableActions(sshSession({ vendor: 'agy', live: true, pid: 42 }), {});
  assert.deepStrictEqual(liveAgy.find(a => a.id === 'agy-new'), expected);

  const closedAgy = availableActions(sshSession({ vendor: 'agy', live: false }), {});
  assert.deepStrictEqual(closedAgy.find(a => a.id === 'agy-new'), expected);

  const state = {
    projects: [
      { path: '/home/user/projects/x', name: 'x', sessions: 1, live: 0, mtime: 1, source: 'remote-host' },
      { path: '/home/user/projects/y', name: 'y', sessions: 1, live: 0, mtime: 1, source: 'local' },
    ],
  };
  const byPath = Object.fromEntries(buildProjectList(state, '').map(r => [r.cwd, r]));
  assert.ok(ids(byPath['/home/user/projects/x']).includes('agy-new'));
  assert.ok(!ids(byPath['/home/user/projects/y']).includes('agy-new'));
});

test('у локальных строк и без cwd пункта Open in Antigravity нет ни на одной системе', () => {
  for (const os of [undefined, 'windows', 'macos', 'linux']) {
    assert.ok(!ids(sshSession({ source: 'local' }), { os }).includes('agy-new'), `сессия, os=${os}`);
    assert.ok(!ids(sshSession({ vendor: 'agy', source: 'local' }), { os }).includes('agy-new'), `сессия agy, os=${os}`);
    const project = { kind: 'project', id: '/p', cwd: '/p', source: 'local' };
    assert.ok(!ids(project, { os }).includes('agy-new'), `проект, os=${os}`);
  }
  assert.ok(!ids(sshSession({ cwd: '' })).includes('agy-new'));
  assert.ok(!ids(sshSession({ vendor: 'agy', cwd: '' })).includes('agy-new'));
  assert.ok(!ids(sshSession({ source: '' })).includes('agy-new'));
});

test('runAction разбирает agy-new и вызывает agyNewHere', () => {
  const src = SESSIONS_HTML.match(/\n {2}function runAction\(row, id\) \{[\s\S]*?\n {2}\}\n/);
  assert.ok(src, 'runAction не найден');
  assert.ok(src[0].includes("id === 'agy-new'"), 'пункт agy-new не разобран в runAction');
});
