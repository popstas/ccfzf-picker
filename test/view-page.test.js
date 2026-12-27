'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ViewPage = require('../frontend-src/view-page');
const { markdown } = require('../frontend-src/picker-answers');
const { mapTextPath } = require('../frontend-src/path-map');
const UiState = require('../frontend-src/ui-state');

const MD = 'x:\\d\\n.md';
const PATH_MAP = { remote: '/srv/agent', local: 'y:\\h' };
const rooted = p => mapTextPath(p, null, PATH_MAP);
const links = ViewPage.docLinks(MD, rooted);

test('вид файла — тот же список расширений, что в view.rs', () => {
  assert.strictEqual(ViewPage.kindOf('x:\\a b.PNG'), 'image');
  assert.strictEqual(ViewPage.kindOf('/a/b.markdown'), 'markdown');
  for (const name of ['x:\\a.md.exe', 'x:\\png', 'x:\\.md', 'x:\\a.png\\b', 'a.pdf', '']) {
    assert.strictEqual(ViewPage.kindOf(name), null, name);
  }
  const rust = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'src', 'view.rs'), 'utf8');
  const exts = [...rust.matchAll(/((?:"[a-z]+"(?: \| )?)+) => Some\(Kind::(\w+)\)/g)]
    .flatMap(([, list, kind]) => [...list.matchAll(/"([a-z]+)"/g)].map(m => [m[1], kind.toLowerCase()]));
  assert.strictEqual(exts.length, 9);
  for (const [ext, kind] of exts) assert.strictEqual(ViewPage.kindOf(`a.${ext}`), kind, ext);
});

test('путь в md считается от каталога файла', () => {
  assert.strictEqual(ViewPage.resolveRelative(MD, 'img/a b.png'), 'x:\\d\\img\\a b.png');
  assert.strictEqual(ViewPage.resolveRelative(MD, '../a.png'), 'x:\\a.png');
  assert.strictEqual(ViewPage.resolveRelative(MD, './%D0%B0.png'), 'x:\\d\\а.png');
  assert.strictEqual(ViewPage.resolveRelative(MD, 'a%23b%20100%.png'), 'x:\\d\\a%23b%20100%.png');
  assert.strictEqual(ViewPage.resolveRelative(MD, 'a%23b%20c.png'), 'x:\\d\\a#b c.png');
  assert.strictEqual(ViewPage.resolveRelative(MD, 'other.md#part'), 'x:\\d\\other.md');
  assert.strictEqual(ViewPage.resolveRelative(MD, 'shot#2.png'), 'x:\\d\\shot#2.png');
  assert.strictEqual(ViewPage.resolveRelative(MD, 'y:/z/a.png'), 'y:\\z\\a.png');
  assert.strictEqual(ViewPage.resolveRelative('/d/n.md', '../a.png'), '/a.png');
  assert.strictEqual(ViewPage.resolveRelative('\\\\nas\\s\\d\\n.md', 'a.png'), '\\\\nas\\s\\d\\a.png');
});

test('чужой хост, схемы, чужое расширение и выход за корень — не путь', () => {
  for (const src of [
    'http://h/a.png', 'https://h/a.png', '//h/a.png', '\\\\h\\a.png', '/\\h\\a.png', '%2F%2Fh%2Fa.png',
    'data:image/png;base64,AAAA', 'file:///x/a.png', 'x:a.png', 'a.exe', '../../a.png', '', 'a\u0000.png',
  ]) {
    assert.strictEqual(ViewPage.resolveRelative(MD, src), null, src);
  }
  assert.strictEqual(ViewPage.resolveRelative('\\\\nas\\s\\n.md', '../a.png'), null, 'выше шары');
});

test('картинки и ссылки md: абсолютный путь другой машины переводится по pathMap', () => {
  assert.match(links.image('img/a.png', 'alt "q"'), /data-image="x:\\d\\img\\a\.png" alt="alt &quot;q&quot;"/);
  assert.match(links.image('/srv/agent/s/a.png', ''), /data-image="y:\\h\\s\\a\.png"/);
  assert.match(links.image('<my pics/a.png> "title"', ''), /data-image="x:\\d\\my pics\\a\.png"/);
  assert.strictEqual(links.image('https://h/a.png', ''), null);
  assert.strictEqual(links.image('//h/a.png', ''), null);
  assert.strictEqual(links.image('n.md', ''), null, 'не картинка');
  // Ссылка: абсолютный путь — любой файл, относительный — только картинка и md.
  assert.strictEqual(links.link('x:\\log\\a.txt'), 'x:\\log\\a.txt');
  assert.strictEqual(links.link('/srv/agent/a.txt'), 'y:\\h\\a.txt');
  assert.strictEqual(links.link('b.md:12'), 'x:\\d\\b.md');
  assert.strictEqual(links.link('a.b'), null);
  assert.strictEqual(links.link('node scripts/x.md'), null, 'команда, а не путь');
  assert.strictEqual(links.link('//h/a.md'), null);
  assert.strictEqual(links.link('/help'), null);
});

test('frontmatter — только с первой строки', () => {
  assert.deepStrictEqual(ViewPage.splitFrontmatter('---\na: 1\n---\nТекст'), { front: 'a: 1', body: 'Текст' });
  assert.deepStrictEqual(ViewPage.splitFrontmatter('---\r\na: 1\r\n---\r\nТекст'), { front: 'a: 1', body: 'Текст' });
  assert.deepStrictEqual(ViewPage.splitFrontmatter('---\n---\nТ'), { front: '', body: 'Т' });
  for (const text of ['\n---\na: 1\n---\n', 'Текст\n---\na\n---\n', '---\na: 1\n', '---\na: x---\nТ']) {
    assert.deepStrictEqual(ViewPage.splitFrontmatter(text), { front: '', body: text }, JSON.stringify(text));
  }
});

test('markdown без imageOf выводит то же, что и до окна View', () => {
  assert.strictEqual(markdown('![a](b.png)'), '<p>!<span class="md-link" title="b.png">a</span></p>');
  assert.strictEqual(markdown('# T'), '<div class="md-h">T</div>');
});

test('markdown документа: картинки, заголовки по уровням, HTML не выполняется', () => {
  const html = markdown('# A\n## B\n#### C\n\n![x](i.png) и `b.md` и [y](c.md)\n\n```\n![no](i.png)\n```',
    links.link, null, null, links.image);
  assert.match(html, /md-h md-h1">A/);
  assert.match(html, /md-h md-h2">B/);
  assert.match(html, /md-h md-h3">C/);
  assert.match(html, /<img class="md-img" data-image="x:\\d\\i\.png" alt="x">/);
  assert.match(html, /data-path="x:\\d\\b\.md"/);
  assert.match(html, /data-path="x:\\d\\c\.md"/);
  assert.match(html, /<code>!\[no\]\(i\.png\)<\/code>/, 'в блоке кода картинки нет');
  assert.ok(!markdown('<img src=x onerror=1>', links.link, null, null, links.image).includes('<img'));
  assert.match(markdown('![a](http://h/a.png)', links.link, null, null, links.image), /data-url="http:\/\/h\/a\.png"/);
  // Картинка в таблице и в цитате — тем же путём.
  const deep = markdown('> ![q](i.png)\n\n| a |\n|---|\n| ![t](i.png) |', links.link, null, null, links.image);
  assert.strictEqual(deep.match(/<img /g).length, 2);
});

test('тысячи пробелов после `![](` не вешают разбор', () => {
  const started = Date.now();
  markdown(`![a](${' '.repeat(100000)}`, links.link, null, null, links.image);
  assert.ok(Date.now() - started < 1000);
});

test('медленный первый файл не затирает второй', async () => {
  const waiting = new Map();
  const shown = [];
  const loader = ViewPage.latest(
    p => new Promise((resolve, reject) => waiting.set(p, { resolve, reject })),
    (p, result) => shown.push([p, result.data ?? result.error]),
  );
  const first = loader.open('a');
  const second = loader.open('b');
  waiting.get('b').resolve('B');
  waiting.get('a').resolve('A');
  await Promise.all([first, second]);
  assert.deepStrictEqual(shown, [['b', 'B']]);
  const failed = loader.open('c');
  waiting.get('c').reject('not found: c');
  await failed;
  assert.deepStrictEqual(shown.at(-1), ['c', 'not found: c']);
  // Окно погасили, пока файл читался: на экран он уже не ложится.
  const late = loader.open('d');
  loader.cancel();
  waiting.get('d').resolve('D');
  await late;
  assert.strictEqual(shown.length, 2);
});

test('масштаб картинки: шаги, сброс и границы', () => {
  assert.strictEqual(ViewPage.zoomStep(100, 1), 125);
  assert.strictEqual(ViewPage.zoomStep(125, -1), 100);
  assert.strictEqual(ViewPage.zoomStep(640, 0), 100);
  assert.strictEqual(ViewPage.zoomStep(800, 1), 800);
  assert.strictEqual(ViewPage.zoomStep(10, -1), 10);
});

test('размер шрифта md живёт в ui.json и пишется только окном View', () => {
  const ui = UiState.normalizeUiState({ view: { zoom: 134 } }, {});
  assert.deepStrictEqual(ui.view, { zoom: 130 });
  assert.deepStrictEqual(UiState.normalizeUiState({ view: 'мусор' }, {}).view, { zoom: 100 });
  assert.deepStrictEqual(UiState.ownedUi('view', ui), { view: { zoom: 130 } });
  assert.ok(!('view' in UiState.ownedUi('picker', ui)));
  assert.ok(!('view' in UiState.ownedUi('settings', ui)));
});

test('страница View грузит только то, что копируется в frontend/', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'view.html'), 'utf8');
  const prepare = fs.readFileSync(path.join(root, 'scripts/prepare-frontend.js'), 'utf8');
  const files = [...html.matchAll(/<script src="([^"]+)"|<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1] || m[2]);
  assert.ok(files.length >= 5, files.join());
  for (const file of files) assert.ok(prepare.includes(`'frontend-src/${file}'`), file);
  assert.ok(prepare.includes("'view.html'"), 'view.html не копируется');
  // Подписка только на своё окно: общий listen получал бы и чужой emit_to.
  assert.ok(!html.includes('__TAURI__.event.listen'));
});

test('показ узнаёт, что его обогнали, и после своих ожиданий молчит', async () => {
  const shown = [];
  let slow;
  const loader = ViewPage.latest(
    async p => p,
    async (p, result, fresh) => {
      if (p === 'a') await new Promise(resolve => { slow = resolve; });
      if (fresh()) shown.push(p);
    },
  );
  const first = loader.open('a');
  while (!slow) await new Promise(setImmediate);
  await loader.open('b');
  slow();
  await first;
  assert.deepStrictEqual(shown, ['b']);
});

test('картинки md грузятся по одной, в общем пределе и только для текущего файла', async () => {
  const put = [];
  let running = 0;
  const load = async (item) => {
    assert.strictEqual(running++, 0, 'две загрузки разом');
    await new Promise(setImmediate);
    running--;
    if (item === 'bad') throw new Error('not found: bad');
    return { byteLength: 40 };
  };
  const take = (item, data, error) => put.push([item, error ? String(error) : data.byteLength]);
  await ViewPage.loadEach(['a', 'bad', 'b', 'c', 'd'], load, take, 100, () => true);
  assert.deepStrictEqual(put, [
    ['a', 40], ['bad', 'Error: not found: bad'], ['b', 40],
    ['c', 'too many pictures: over 100 bytes together'], ['d', 'too many pictures: over 100 bytes together'],
  ]);
  // Открыли другой файл: следующих уже не просят.
  put.length = 0;
  let alive = true;
  await ViewPage.loadEach(['a', 'b'], load, (...args) => { take(...args); alive = false; }, 100, () => alive);
  assert.deepStrictEqual(put, [['a', 40]]);
});

test('`~/` из md переводится по pathMap и у не-windows файла', () => {
  const unix = ViewPage.docLinks('/d/n.md', p => `/mapped${p.slice(1)}`);
  assert.strictEqual(unix.link('~/a.md'), '/mapped/a.md');
  assert.match(unix.image('~/a.png', ''), /data-image="\/mapped\/a\.png"/);
  assert.strictEqual(unix.link('/srv/a.md'), '/srv/a.md');
});

test('явная ссылка открывает любой файл рядом с md, код и голые пути — по-прежнему только картинку и md', () => {
  const html = require('../frontend-src/picker-answers.js').markdown(
    '[log](build.log) [up](../a.txt:3) `b.log` [top](#top) [s](//h/a.log) [m](mailto:a@b.c)', links.link, null, null, links.image);
  const paths = [...html.matchAll(/data-path="([^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(paths, ['x:\\d\\build.log', 'x:\\a.txt']);
});
