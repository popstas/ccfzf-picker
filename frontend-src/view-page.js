// Loaded twice: as a <script> in view.html and as a module in the tests.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ViewPage = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /**
   * Окно View: чистые функции страницы `view.html`. Файл и тексты из него писал
   * агент, поэтому путь из md берётся только локальный.
   */

  /** Что это за файл — по расширению имени; список тот же, что в `view.rs`. */
  const IMAGE_TYPES = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp',
  };
  const extension = path => (/[^\\/]\.([A-Za-z]+)$/.exec(String(path || '')) || [])[1]?.toLowerCase();
  function kindOf(path) {
    const ext = extension(path);
    if (ext === 'md' || ext === 'markdown') return 'markdown';
    return Object.hasOwn(IMAGE_TYPES, ext ?? '') ? 'image' : null;
  }
  const imageType = path => IMAGE_TYPES[extension(path)] || '';

  const isWindowsPath = p => /^[A-Za-z]:[\\/]|^\\\\/.test(p);

  /**
   * Путь из md без `#раздел` и процентов; `null` — не локальный файл: схема,
   * два начальных разделителя (UNC — запрос на чужой хост), «диск без корня».
   */
  function cleanPath(src) {
    let p = String(src || '').replace(/(\.(?:md|markdown|png|jpe?g|gif|webp|svg|bmp))#[^\\/]*$/i, '$1');
    try { p = decodeURIComponent(p); } catch { /* `100%.png` — имя, а не код */ }
    if (!p || /[\u0000-\u001f\u007f]/.test(p) || /^[\\/]{2}/.test(p)) return null;
    if (/^[A-Za-z][\w+.-]+:/.test(p) || /^[A-Za-z]:(?![\\/])/.test(p)) return null;
    return p;
  }

  /** `dir` + `rel` с разбором `.` и `..`; выше корня (диск, шара, `/`) — `null`. */
  function join(mdPath, rel) {
    const win = isWindowsPath(mdPath);
    const sep = win ? '\\' : '/';
    const [root] = /^(?:[A-Za-z]:|\\\\[^\\/]+[\\/][^\\/]+)?/.exec(mdPath);
    const parts = s => s.split(/[\\/]+/).filter(Boolean);
    const out = /^[\\/]/.test(rel) ? [] : parts(mdPath.slice(root.length)).slice(0, -1);
    for (const part of parts(rel)) {
      if (part === '.') continue;
      if (part !== '..') out.push(part);
      else if (!out.length) return null;
      else out.pop();
    }
    return `${root}${sep}${out.join(sep)}`;
  }

  const hasDrive = p => /^[A-Za-z]:[\\/]/.test(p);
  const isRooted = p => /^(?:\/|~\/)/.test(p);
  const slashes = p => p.replace(/\//g, '\\');

  /** Путь к картинке или md рядом с файлом `mdPath`; прочее — `null`. */
  function resolveRelative(mdPath, src) {
    const p = cleanPath(src);
    if (!p || !kindOf(p)) return null;
    return hasDrive(p) ? slashes(p) : join(mdPath, p);
  }

  /**
   * Пути документа для `markdown`: `link(текст, явная)` → путь или `null` (ссылки,
   * код, голые пути), `image(адрес, подпись)` → `<img data-image>` или `null`.
   * Относительный путь явной ссылки — любой файл, в коде и тексте — только
   * картинка и md: иначе ссылкой стало бы всякое `a.b`.
   * `mapRooted` переводит `/…` и `~/…` машины агента в путь этой (`pathMap`).
   */
  function docLinks(mdPath, mapRooted) {
    function local(src, explicit) {
      // Номер строки за путём (`a.md:12`) — не часть имени.
      const p = cleanPath(String(src || '').replace(/(?::\d+)+(?:-\d+)?$/, ''));
      if (!p) return null;
      if (hasDrive(p)) return /\s(?:-\S|~?\/)/.test(p) ? null : slashes(p);
      // Один сегмент от корня — слэш-команда, а не файл.
      // `~/` раскрывает `pathMap`, какой бы ни была эта машина.
      if (isRooted(p)) return isWindowsPath(mdPath) || p[0] === '~' ? mapRooted(p) : (/^\/[^/]*$/.test(p) ? null : p);
      // Пробел в сыром тексте — это команда (`node x.md`); в адресе он `%20`.
      // `#раздел` без имени файла — не файл.
      return /\s/.test(src) || !(kindOf(p) || (explicit && p[0] !== '#')) ? null : join(mdPath, p);
    }
    function image(src, alt) {
      // `![a](<b c.png> "подпись")`: подпись и скобки — не часть пути.
      const bare = String(src).trim().replace(/\s+"[^"]*"$/, '').replace(/^<(.*)>$/, '$1');
      const p = cleanPath(bare);
      if (!p || kindOf(p) !== 'image') return null;
      const at = hasDrive(p) ? slashes(p) : isRooted(p) ? local(bare) : join(mdPath, p);
      return at ? `<img class="md-img" data-image="${esc(at)}" alt="${esc(alt)}">` : null;
    }
    return { link: local, image };
  }

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /** Frontmatter — только с первой строки файла. */
  function splitFrontmatter(text) {
    const m = /^---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
    return m ? { front: m[1] || '', body: text.slice(m[0].length) } : { front: '', body: text };
  }

  /** Масштаб картинки в процентах от вписанной: шаг ×1,25, ноль — сброс. */
  function zoomStep(percent, dir) {
    if (!dir) return 100;
    return Math.min(800, Math.max(10, Math.round(percent * 1.25 ** dir)));
  }

  /**
   * Картинки документа: по одной, вместе не больше `budget` байт (md с сотней
   * снимков иначе съел бы память), и только пока документ на экране.
   * `take(item, байты | null, ошибка)`.
   */
  async function loadEach(items, load, take, budget, fresh) {
    let total = 0;
    for (const item of items) {
      if (!fresh()) return;
      if (total > budget) { take(item, null, `too many pictures: over ${size(budget)} together`); continue; }
      let data;
      try { data = await load(item); } catch (e) { take(item, null, e); continue; }
      if (!fresh()) return;
      total += data.byteLength;
      if (total > budget) take(item, null, `too many pictures: over ${size(budget)} together`);
      else take(item, data);
    }
  }
  const size = bytes => (bytes >= 1 << 20 ? `${bytes >> 20} MB` : `${bytes} bytes`);

  /**
   * Открытие файлов по одному: на экран идёт только последний просимый, даже
   * если прошлый (сетевой диск) дочитался позже. `cancel` — окно погасили.
   * `apply` получает `fresh()`: после своих ожиданий он обязан спросить снова.
   */
  function latest(load, apply) {
    let seq = 0;
    return {
      async open(path) {
        const mine = ++seq;
        let result;
        try { result = { data: await load(path) }; } catch (e) { result = { error: String(e) }; }
        const fresh = () => mine === seq;
        if (fresh()) await apply(path, result, fresh);
      },
      cancel() { seq++; },
    };
  }

  return { kindOf, imageType, resolveRelative, docLinks, splitFrontmatter, zoomStep, loadEach, latest };
});
