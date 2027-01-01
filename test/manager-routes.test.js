// Пути просьб живут в двух файлах на двух языках: `ROUTES` в
// `src-tauri/src/manager_http.rs` называет путь, `ROUTES` в
// `windows11-manager/src/http-server.js` его слушает. Общего источника правды
// нет, и согласие держит этот сторож.
//
// Ловит он тихий отказ: разошедшийся путь даёт 404, пикер показывает
// «менеджер отказал», и от лежащей службы это неотличимо.
//
// Соседний репозиторий может отсутствовать: сторож тогда пропускается, а не
// краснеет. Тест, который падает у того, кто склонировал один репозиторий,
// чинят удалением теста, а не разбором находки.
//
// А вот если сосед есть, но стоит на ветке без нужного маршрута, — сторож
// именно краснеет, и по причине, лежащей целиком в соседнем репозитории:
// смотреть в этом случае надо на его ветку, а не на код здесь.
//
// В CI этот сторож не работает никогда: у бегунка соседнего репозитория нет
// и не будет — оба клонируются раздельно, `windows11-manager` рядом с
// `ccfzf-picker` не появляется ни на одном прогоне. Согласие путей проверяет
// только машина разработчика, у которой оба репозитория лежат рядом на
// диске. Решение верное (заводить его в CI значило бы тянуть туда второй
// репозиторий целиком ради одного теста), но об этом стоит знать: зелёный CI
// не значит, что эта пара путей согласована.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const MANAGER_HTTP_RS = path.join(__dirname, '..', 'src-tauri', 'src', 'manager_http.rs');
const RECEIVER = path.join(
  __dirname, '..', '..', 'windows11-manager', 'src', 'http-server.js',
);

// Второй приёмник — трекер мака: путь там разбирает `route()`.
const MAC_RECEIVER = path.join(
  __dirname, '..', '..', 'macos-windows-manager', 'crates', 'mwm-core', 'src', 'request.rs',
);

/** Что мак обязан слушать: три просьбы и три набора, которые шлют всем трекерам. */
const MAC_ROUTES = [
  '/claude-wt/focus',
  '/claude-wt/session-unread',
  '/claude-wt/session-seen',
  '/claude-wt/place',
  '/claude-wt/cache-warn',
  '/claude-wt/taskbar-hide',
];

/** Пути из таблицы ROUTES в Rust. */
function ourRoutes() {
  const src = fs.readFileSync(MANAGER_HTTP_RS, 'utf8');
  const table = src.match(/pub const ROUTES[^=]*=\s*\[([\s\S]*?)\];/);
  assert.ok(table, 'таблица ROUTES не найдена в manager_http.rs');
  return [...table[1].matchAll(/"([^"]+)"/g)].map(m => ({ route: m[1] }));
}

/** Таблица вендоров приёмника; у менеджера прежней версии её нет. */
const VENDORS_JS = path.join(path.dirname(RECEIVER), 'claude-wt', 'vendors.js');

/**
 * Пути, которые слушает приёмник.
 *
 * Литерал `ROUTES` вычисляется, а не разбирается регэкспом: пути `*-new`
 * менеджер собирает из таблицы вендоров, и строками в тексте их нет. В область
 * видимости отданы настоящие функции его таблицы — появись в литерале новое
 * имя, тест упадёт `ReferenceError`, а не пропустит пути молча.
 */
async function receiverRoutes() {
  const src = fs.readFileSync(RECEIVER, 'utf8');
  const table = src.match(/const ROUTES\s*=\s*(\{[\s\S]*?\});/);
  assert.ok(table, 'таблица ROUTES не найдена в http-server.js');
  const vendors = fs.existsSync(VENDORS_JS) ? await import(pathToFileURL(VENDORS_JS)) : {};
  const { openNewVendors, newRoute, newCommandName } = vendors;
  const routes = new Function('openNewVendors', 'newRoute', 'newCommandName', `return ${table[1]}`)(
    openNewVendors, newRoute, newCommandName,
  );
  return new Set(Object.keys(routes));
}

test('каждый путь пикера слушает приёмник', async (t) => {
  if (!fs.existsSync(RECEIVER)) {
    t.skip('windows11-manager рядом нет — сверять не с чем');
    return;
  }
  const listened = await receiverRoutes();
  for (const { route } of ourRoutes()) {
    assert.ok(
      listened.has(route),
      `путь ${route} приёмник не слушает; известные: ${[...listened].join(', ')}`,
    );
  }
});

test('тринадцать просьб — тринадцать путей, и все разные', () => {
  const routes = ourRoutes();
  assert.equal(routes.length, 13, 'просьб к менеджеру тринадцать');
  assert.equal(new Set(routes.map(r => r.route)).size, 13, 'две просьбы уехали на один путь');
});

/** Путь вопроса о терминале — отдельной константой: это вопрос с ответом. */
function ourTerminalRoute() {
  const src = fs.readFileSync(MANAGER_HTTP_RS, 'utf8');
  const m = src.match(/pub const TERMINAL_ROUTE: &str = "([^"]+)";/);
  assert.ok(m, 'TERMINAL_ROUTE не найден в manager_http.rs');
  return m[1];
}

test('вопрос о терминале приёмник слушает', async (t) => {
  // Разойдись путь — менеджер ответил бы 404, и пикер молча остался бы на
  // пресете: окно открылось бы, только не тем терминалом, что выбран в
  // `claudeWt.terminal`.
  const route = ourTerminalRoute();
  assert.strictEqual(route, '/claude-wt/terminal');
  assert.ok(!ourRoutes().some(r => r.route === route), 'вопрос о терминале — не просьба из ROUTES');
  if (!fs.existsSync(RECEIVER)) {
    t.skip('windows11-manager рядом нет — сверять не с чем');
    return;
  }
  assert.ok((await receiverRoutes()).has(route), `путь ${route} приёмник не слушает`);
});

const MANAGER_ANSWERS_RS = path.join(__dirname, '..', 'src-tauri', 'src', 'manager_answers.rs');

/** Пути режима ответов — константы `*_ROUTE` в manager_answers.rs. */
function ourAnswersRoutes() {
  const src = fs.readFileSync(MANAGER_ANSWERS_RS, 'utf8');
  const routes = {};
  for (const m of src.matchAll(/pub const (FRAME|PRESS|WAITING|WINDOW)_ROUTE: &str = "([^"]+)";/g)) {
    routes[m[1]] = m[2];
  }
  assert.ok(routes.FRAME, 'FRAME_ROUTE не найден в manager_answers.rs');
  assert.ok(routes.PRESS, 'PRESS_ROUTE не найден в manager_answers.rs');
  assert.ok(routes.WAITING, 'WAITING_ROUTE не найден в manager_answers.rs');
  assert.ok(routes.WINDOW, 'WINDOW_ROUTE не найден в manager_answers.rs');
  return { frame: routes.FRAME, press: routes.PRESS, waiting: routes.WAITING, window: routes.WINDOW };
}

test('путь вида Answer приёмник слушает', (t) => {
  const { window } = ourAnswersRoutes();
  const src = fs.existsSync(RECEIVER) ? fs.readFileSync(RECEIVER, 'utf8') : '';
  // Менеджер без доски в Answer — не поломка: вид ему не нужен, 404 молчит.
  if (!src.includes('answer-window')) {
    t.skip('windows11-manager рядом нет или он без answer-window — сверять не с чем');
    return;
  }
  assert.ok(src.includes(`'${window}'`), `путь ${window} приёмник не слушает`);
});

test('пути режима ответов приёмник слушает', (t) => {
  // Разойдись путь — менеджер ответил бы 404, и пикер написал бы «менеджер
  // не знает режим ответов — обновите windows11-manager» менеджеру, который
  // его знает. В `ROUTES` менеджера этих путей нет: их держат константы
  // `SESSION_ANSWERS*`, и сверяются здесь литералы. Пути нажатия и списка
  // заданы шаблонной строкой от пути кадра — её не вычисляем, иначе регэксп
  // стал бы маленьким интерпретатором JS: проверяем, что шаблон именно
  // `${SESSION_ANSWERS}/press` (`/waiting`), а наш путь — путь кадра и хвост.
  const { frame, press, waiting } = ourAnswersRoutes();
  assert.strictEqual(frame, '/claude-wt/session-answers');
  assert.strictEqual(press, `${frame}/press`);
  assert.strictEqual(waiting, `${frame}/waiting`);
  for (const route of [frame, press, waiting]) {
    assert.ok(!ourRoutes().some(r => r.route === route), `${route} — не просьба из ROUTES`);
  }
  if (!fs.existsSync(RECEIVER)) {
    t.skip('windows11-manager рядом нет — сверять не с чем');
    return;
  }
  const src = fs.readFileSync(RECEIVER, 'utf8');
  assert.ok(
    src.includes(`const SESSION_ANSWERS = '${frame}';`),
    `путь кадра ${frame} приёмник не слушает: нет const SESSION_ANSWERS = '${frame}'`,
  );
  assert.ok(
    src.includes('const SESSION_ANSWERS_PRESS = `${SESSION_ANSWERS}/press`;'),
    `путь выбора ${press} приёмник не слушает: SESSION_ANSWERS_PRESS не равен \`\${SESSION_ANSWERS}/press\``,
  );
  assert.ok(
    src.includes('const SESSION_ANSWERS_WAITING = `${SESSION_ANSWERS}/waiting`;'),
    `путь списка ${waiting} приёмник не слушает: SESSION_ANSWERS_WAITING не равен \`\${SESSION_ANSWERS}/waiting\``,
  );
});

test('путь зоны окна приёмник слушает', (t) => {
  const rs = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'src', 'window_zones.rs'), 'utf8');
  const route = rs.match(/pub const ZONE_ROUTE: &str = "([^"]+)";/);
  assert.ok(route, 'ZONE_ROUTE не найден в window_zones.rs');
  const src = fs.existsSync(RECEIVER) ? fs.readFileSync(RECEIVER, 'utf8') : '';
  // Менеджер без зон — не поломка: окно открывается, как без них.
  if (!src.includes('ZONE_RECT')) {
    t.skip('windows11-manager рядом нет или он без zone-rect — сверять не с чем');
    return;
  }
  assert.ok(src.includes(`const ZONE_RECT = '${route[1]}';`), `путь ${route[1]} приёмник не слушает`);
  // По этой фразе пикер отличает отключённый монитор от несуществующей зоны.
  const phrase = rs.match(/const NOT_CONNECTED: &str = "([^"]+)";/);
  assert.ok(phrase, 'NOT_CONNECTED не найден в window_zones.rs');
  const zones = fs.readFileSync(path.join(path.dirname(RECEIVER), 'claude-wt', 'head-zones.js'), 'utf8');
  assert.ok(zones.includes(`monitor \${monitor} ${phrase[1]} or unknown`), `менеджер не отвечает «${phrase[1]}»`);
});

test('пути трекера мака совпадают с нашими', (t) => {
  const ours = new Set(ourRoutes().map(r => r.route));
  for (const route of MAC_ROUTES) assert.ok(ours.has(route), `${route} пикер не шлёт`);
  if (!fs.existsSync(MAC_RECEIVER)) {
    t.skip('macos-windows-manager рядом нет — сверять не с чем');
    return;
  }
  const body = fs.readFileSync(MAC_RECEIVER, 'utf8').match(/pub fn route\([\s\S]*?\n}\n/);
  assert.ok(body, 'route() не найдена в request.rs: репозиторий мака на ветке без http-сервера?');
  const listened = [...body[0].matchAll(/"(\/claude-wt\/[^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(listened.sort(), [...MAC_ROUTES].sort(), 'пути мака разошлись');
});
