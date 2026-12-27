const { test } = require('node:test');
const assert = require('node:assert');
const { nestByHead, rootRowOf, linkNodes, foldByHead, descendantsOf } = require('../frontend-src/session-tree');

const ids = rows => rows.map(r => r.id || r.key);
const depths = rows => rows.map(r => r.treeDepth);

test('дети стоят непосредственно после родителя, в своём порядке', () => {
  const rows = [
    { id: 'p', title: 'lead' },
    { id: 'x', title: 'other' },
    { id: 'c1', title: 'lead-a', head: 'lead', headId: 'p' },
    { id: 'c2', title: 'lead-b', head: 'lead', headId: 'p' },
  ];
  const out = nestByHead(rows);
  assert.deepStrictEqual(ids(out), ['p', 'c1', 'c2', 'x']);
  assert.deepStrictEqual(depths(out), [0, 1, 1, 0]);
});

test('родитель ищется по headId раньше имени: переименование его не сбивает', () => {
  const rows = [
    { id: 'p-old-name', title: 'lead' },
    { id: 'p', title: 'renamed' },
    { id: 'c', title: 'lead-a', head: 'lead', headId: 'p' },
  ];
  assert.deepStrictEqual(ids(nestByHead(rows)), ['p-old-name', 'p', 'c']);
});

test('без headId родитель ищется по имени строки и по имени окна', () => {
  const byTitle = nestByHead([{ id: 'p', title: 'lead' }, { id: 'c', head: 'lead' }]);
  assert.deepStrictEqual(ids(byTitle), ['p', 'c']);
  const byWindow = nestByHead([{ id: 'p', title: 'esm', windowTitle: 'lead' }, { id: 'c', head: 'lead' }]);
  assert.deepStrictEqual(ids(byWindow), ['p', 'c']);
  // headId назван, но такой строки нет — запасной ход по имени.
  const fallback = nestByHead([{ id: 'p', title: 'lead' }, { id: 'c', head: 'lead', headId: 'gone' }]);
  assert.deepStrictEqual(ids(fallback), ['p', 'c']);
});

test('ребёнок без родителя на участке стоит где стоял, с глубиной 0', () => {
  const rows = [{ id: 'a', title: 'a' }, { id: 'c', head: 'lead', headId: 'p' }, { id: 'b', title: 'b' }];
  const out = nestByHead(rows);
  assert.deepStrictEqual(ids(out), ['a', 'c', 'b']);
  assert.deepStrictEqual(depths(out), [0, 0, 0]);
});

test('внуки стоят после своего ребёнка, отступ на уровень', () => {
  const rows = [
    { id: 'p', title: 'lead' },
    { id: 'c', title: 'lead-a', headId: 'p' },
    { id: 'g', title: 'lead-a-x', headId: 'c' },
  ];
  const out = nestByHead(rows);
  assert.deepStrictEqual(ids(out), ['p', 'c', 'g']);
  assert.deepStrictEqual(depths(out), [0, 1, 2]);
});

test('карточки одной сессии ходят вместе, дети — после последней', () => {
  const rows = [
    { id: 'p', title: 'lead', window: { host: 'a' } },
    { id: 'x', title: 'other' },
    { id: 'p', title: 'lead', window: { host: 'b' } },
    { id: 'c', headId: 'p' },
  ];
  const out = nestByHead(rows);
  assert.deepStrictEqual(ids(out), ['p', 'p', 'c', 'x']);
  assert.deepStrictEqual(out.slice(0, 2).map(r => r.window.host), ['a', 'b']);
});

test('цикл в данных разрывается, а не теряет строки', () => {
  const out = nestByHead([{ id: 'a', headId: 'b' }, { id: 'b', headId: 'a' }]);
  assert.deepStrictEqual(ids(out).sort(), ['a', 'b']);
  // Сама на себя не ссылается: строка не может быть своим родителем.
  assert.deepStrictEqual(depths(nestByHead([{ id: 'a', headId: 'a' }])), [0]);
});

test('подзаголовок машины делит участки: родитель с другой машины не годится', () => {
  const rows = [
    { kind: 'block-subhead', key: 'sub:box-a' },
    { id: 'p', title: 'lead' },
    { kind: 'block-subhead', key: 'sub:box-b' },
    { id: 'c', headId: 'p' },
  ];
  const out = nestByHead(rows);
  assert.deepStrictEqual(ids(out), ['sub:box-a', 'p', 'sub:box-b', 'c']);
  assert.strictEqual(out[3].treeDepth, 0);
  // Подзаголовок проходит как есть, без поля глубины.
  assert.strictEqual(out[0], rows[0]);
});

test('строки не мутируются, строки без id остаются на месте', () => {
  const rows = [{ id: 'p', title: 'lead' }, { kind: 'zellij', title: 'home' }, { id: 'c', headId: 'p' }];
  const out = nestByHead(rows);
  assert.deepStrictEqual(ids(out).map(String), ['p', 'c', 'undefined']);
  assert.strictEqual(rows[0].treeDepth, undefined);
  assert.deepStrictEqual(nestByHead(null), []);
});

// Вкладки Windows Terminal делят один процесс, и `window.pid` у сессий разных
// вкладок общий. Родитель — строго строка с id == headId, где бы она ни стояла
// и с кем бы ни делила процесс; окно в поиске не участвует вовсе.
test('сессии одного процесса терминала не путаются: родитель — по id, не по окну', () => {
  const tab = pid => ({ host: 'box-a', pid, desktop: 1 });
  const rows = [
    { id: 'n1', title: 'neighbour-a', window: tab(30956) },
    { id: 'p', title: 'lead', window: tab(30956) },
    { id: 'n2', title: 'neighbour-b', window: tab(30956) },
    { id: 'c1', title: 'kid-a', headId: 'p', window: tab(30956) },
    { id: 'c2', title: 'kid-b', headId: 'p', window: tab(30956) },
  ];
  const out = nestByHead(rows);
  assert.deepStrictEqual(ids(out), ['n1', 'p', 'c1', 'c2', 'n2']);
  assert.deepStrictEqual(depths(out), [0, 0, 1, 1, 0]);
});

// rootRowOf — корень дерева для каждой карточки, по тем же правилам родства,
// что и nestByHead: второй копии правил не заводим, разошлись бы молча.
test('rootRowOf: корень у каждой карточки, по headId и по имени', () => {
  const root = { id: 'r', title: 'lead' };
  const kid = { id: 'k', title: 'kid', headId: 'r' };
  const grand = { id: 'g', title: 'grand', head: 'kid' };
  const alone = { id: 'x', title: 'x', headId: 'nobody' };
  const roots = rootRowOf([grand, kid, root, alone]);
  assert.strictEqual(roots.get(root), root);
  assert.strictEqual(roots.get(kid), root);
  assert.strictEqual(roots.get(grand), root);
  assert.strictEqual(roots.get(alone), alone);
});

test('rootRowOf: цикл разорван там же, где у nestByHead', () => {
  const a = { id: 'a', headId: 'b' };
  const b = { id: 'b', headId: 'a' };
  const roots = rootRowOf([a, b]);
  assert.strictEqual(roots.get(a), a);
  assert.strictEqual(roots.get(b), a);
  assert.deepStrictEqual(nestByHead([a, b]).map(r => [r.id, r.treeDepth]), [['a', 0], ['b', 1]]);
});

test('sublist-group делит участки: дерево над ним и внутри него не смешивается', () => {
  const rows = [
    { id: 'p', title: 'lead' },
    { kind: 'sublist-group', key: 'snoozed', label: 'Snoozed', count: 2, collapsed: false },
    { id: 'c', title: 'kid', headId: 'p' },
    { id: 'g', title: 'grand', headId: 'c' },
  ];
  const out = nestByHead(rows);
  assert.deepStrictEqual(ids(out), ['p', 'snoozed', 'c', 'g']);
  assert.deepStrictEqual(out.map(r => r.treeDepth), [0, undefined, 0, 1]);
  assert.strictEqual(typeof linkNodes, 'function');
});


test('foldByHead: карточки одной сессии — один ребёнок, участки не смешиваются', () => {
  const rows = [
    { id: 'h', title: 'head' },
    { id: 'c', title: 'child', headId: 'h' },
    { id: 'c', title: 'child', headId: 'h' },
    { kind: 'block-subhead', key: 'sub:mac' },
    { id: 'm', title: 'remote-child', headId: 'h' },
  ];
  const folded = foldByHead(rows, new Set());
  assert.deepStrictEqual(folded.map(r => r.kind || r.id), ['h', 'child-strip', 'block-subhead', 'm']);
  assert.deepStrictEqual(folded[1].children.map(r => r.id), ['c']);
  assert.deepStrictEqual(foldByHead(rows, new Set(['h'])).map(r => r.kind || r.id),
    ['h', 'child-strip', 'c', 'c', 'block-subhead', 'm']);
});

test('descendantsOf: все потомки по карточке на сессию, в порядке дерева; чужие и без детей — мимо', () => {
  const rows = [
    { id: 'h', title: 'head' },
    { id: 'co', title: 'co', headId: 'h' },
    { id: 'x', title: 'stranger' },
    { id: 'xc', title: 'stranger-child', headId: 'x' },
    { id: 'gc', title: 'grandchild', headId: 'co' },
    { id: 'co', title: 'co', headId: 'h' },
    { id: 'c2', title: 'second', head: 'head' },
  ];
  assert.deepStrictEqual(ids(descendantsOf(rows, 'h')), ['co', 'gc', 'c2']);
  assert.deepStrictEqual(descendantsOf(rows, 'c2'), []);
  assert.deepStrictEqual(descendantsOf(rows, 'nobody'), []);
  assert.deepStrictEqual(descendantsOf(undefined, 'h'), []);
});

test('descendantsOf: цикл в данных не зацикливает', () => {
  const rows = [{ id: 'a', headId: 'b' }, { id: 'b', headId: 'a' }];
  assert.deepStrictEqual(ids(descendantsOf(rows, 'a')), ['b']);
  assert.deepStrictEqual(descendantsOf(rows, 'b'), []);
});
