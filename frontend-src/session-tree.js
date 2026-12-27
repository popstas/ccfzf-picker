// Loaded twice: as a <script> in sessions.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SessionTree = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Строки секции в порядке дерева head-сессий: дети стоят непосредственно
   * **после** родительской строки, внуки — после своего ребёнка.
   *
   * После, а не перед, — и это переделка. Сначала дети стояли перед
   * родителем, как просил владелец, но блок с отступом глаз приписывает
   * строке **над** ним: на nb «родителем» выглядел сосед сверху, и менялся он
   * вместе с сортировкой по активности. Владелец выбрал обычное дерево
   * (2026-11-11).
   *
   * Родитель ищется только среди строк той же секции и того же участка между
   * подзаголовками машин (`block-subhead`). Секция отвечает на свой вопрос —
   * живая, чужая машина, история, — и закрытый ребёнок, втянутый в «Active»
   * к живому родителю, сказал бы про себя неправду. Ребёнок без родителя на
   * участке — родитель закрыт, отфильтрован запросом или в другой секции —
   * стоит где стоял, с глубиной 0, и подпись `head:` у него остаётся: связь
   * всё ещё надо как-то показать.
   *
   * Сперва по `headId` — он переживает переименование родителя; затем по
   * `head` против имени строки (`title`, затем `windowTitle`). При тёзках
   * берётся первый в видимом порядке.
   *
   * Карточки одной сессии (по одной на окно) ходят вместе: дети встают после
   * последней из них. Группируются карточки по id сессии, а не по окну: у
   * вкладок Windows Terminal процесс, а значит и `window.pid`, общий. Строки без id (zellij-псевдосессии) — сами себе узлы.
   * Цикл в данных (A ребёнок B, B ребёнок A) разрывается: узел, чей предок
   * оказался им самим, остаётся корнем.
   *
   * Строки не мутируются: на выход идут копии с `treeDepth` — 0 у корня.
   * Строки, которые никуда не переехали, тоже копируются ради поля: читатель
   * спрашивает его у всякой строки и не должен гадать про `undefined`.
   */
  function nestByHead(rows) {
    return bySegment(rows, nestSegment);
  }

  /** Участки секции между подзаголовками: родство их не перешагивает. */
  function bySegment(rows, arrange) {
    const src = Array.isArray(rows) ? rows : [];
    const out = [];
    let segment = [];
    const flush = () => {
      for (const row of arrange(segment)) out.push(row);
      segment = [];
    };
    for (const row of src) {
      if (row && (row.kind === 'block-subhead' || row.kind === 'sublist-group')) {
        flush();
        out.push(row);
      } else {
        segment.push(row);
      }
    }
    flush();
    return out;
  }

  /**
   * Узлы дерева со связанными родителями — общая часть `nestSegment` и
   * `rootRowOf`. Правила родства живут только здесь: вторая их копия (для
   * группировки по типу) разошлась бы с деревом молча.
   */
  function linkNodes(rows) {
    // Узел — сессия целиком: id → карточки по порядку. Строка без id
    // становится узлом сама по себе, под своим номером.
    const nodes = [];
    const byId = new Map();
    for (const [i, row] of rows.entries()) {
      const id = row && typeof row.id === 'string' && row.id ? row.id : '';
      if (id && byId.has(id)) {
        byId.get(id).cards.push(row);
        continue;
      }
      const node = { key: id || `#${i}`, row, cards: [row], parent: null, children: [] };
      nodes.push(node);
      if (id) byId.set(id, node);
    }
    const byName = new Map();
    for (const node of nodes) {
      for (const name of [node.row && node.row.title, node.row && node.row.windowTitle]) {
        const n = typeof name === 'string' ? name.trim() : '';
        if (n && !byName.has(n)) byName.set(n, node);
      }
    }
    for (const node of nodes) {
      const r = node.row || {};
      const headId = typeof r.headId === 'string' ? r.headId.trim() : '';
      const head = typeof r.head === 'string' ? r.head.trim() : '';
      let parent = headId ? byId.get(headId) : undefined;
      if (!parent && head) parent = byName.get(head);
      if (parent && parent !== node) node.parent = parent;
    }
    // Разрыв циклов: поднимаемся по предкам, и встреча с собой значит, что
    // данные противоречат друг другу, — такой узел остаётся корнем.
    for (const node of nodes) {
      const seen = new Set([node]);
      for (let up = node.parent; up; up = up.parent) {
        if (seen.has(up)) { node.parent = null; break; }
        seen.add(up);
      }
    }
    return nodes;
  }

  /**
   * Корень дерева head для каждой карточки: `Map<строка, строка корня>`.
   *
   * Нужен группировке по типу проекта (`typeGroups` в session-groups.js):
   * ребёнок стоит в секции типа своего head, даже если тип его проекта другой
   * (решение Стаса 27.11.2026). Правила родства — те же, что у дерева
   * (`linkNodes`), по строкам, которые переданы, — то есть родителя вне их
   * нет, и строка без него сама себе корень.
   */
  function rootRowOf(rows) {
    const out = new Map();
    for (const node of linkNodes(Array.isArray(rows) ? rows : [])) {
      let top = node;
      while (top.parent) top = top.parent;
      for (const card of node.cards) out.set(card, top.row);
    }
    return out;
  }

  function nestSegment(rows) {
    const nodes = linkNodes(rows);
    for (const node of nodes) if (node.parent) node.parent.children.push(node);

    const out = [];
    const emit = (node, depth) => {
      for (const card of node.cards) out.push({ ...card, treeDepth: depth });
      for (const child of node.children) emit(child, depth + 1);
    };
    for (const node of nodes) if (!node.parent) emit(node, 0);
    return out;
  }

  /** Дети раскладываются по узлам; все потомки узла в порядке дерева. */
  function kidsOf(nodes) {
    for (const node of nodes) if (node.parent) node.parent.children.push(node);
    const under = node => node.children.flatMap(child => [child, ...under(child)]);
    return under;
  }

  /** Все потомки сессии `id`, по карточке на каждого, — кружки в шапке Answer. */
  function descendantsOf(rows, id) {
    const nodes = linkNodes(Array.isArray(rows) ? rows : []);
    const under = kidsOf(nodes);
    const node = nodes.find(n => n.key === id);
    return node ? under(node).map(n => n.row) : [];
  }

  /**
   * Режим `minimal`: все потомки корневого head уходят из строк участка, а
   * после последней карточки корня встаёт одна строка `child-strip` на всех.
   * `children` — по строке на сессию, в порядке дерева. Id корня из
   * `expanded` — под строкой следом стоят и сами карточки детей.
   */
  function foldByHead(rows, expanded) {
    return bySegment(rows, (segment) => {
      const nodes = linkNodes(segment);
      const under = kidsOf(nodes);
      const folded = new Set();
      const strips = new Map();
      for (const root of nodes) {
        if (root.parent || !root.children.length) continue;
        const kids = under(root);
        const key = root.row.id || root.row.title;
        const open = Boolean(expanded && expanded.has(key));
        const cards = kids.flatMap(kid => kid.cards);
        for (const card of cards) folded.add(card);
        strips.set(root.cards[root.cards.length - 1], [
          {
            kind: 'child-strip', key, head: root.row, children: kids.map(kid => kid.row),
            // По cwd гашение по проекту гасит строку вместе с head.
            cwd: root.row.cwd, collapsed: !open,
          },
          ...(open ? cards : []),
        ]);
      }
      const out = [];
      for (const row of segment) {
        if (folded.has(row)) continue;
        out.push(row, ...(strips.get(row) || []));
      }
      return out;
    });
  }

  return { nestByHead, foldByHead, rootRowOf, linkNodes, descendantsOf };
});
