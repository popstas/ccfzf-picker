// Настоящий headless Chromium для тестов страниц, без npm-зависимостей: CDP по
// встроенному WebSocket. Браузера нет - тест падает, а не пропускается.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

// Подкаталоги по маске `<prefix>*`, новые версии первыми.
function versions(root, prefix) {
  try {
    return fs.readdirSync(root).filter((n) => n.startsWith(prefix)).sort().reverse().map((n) => path.join(root, n));
  } catch {
    return [];
  }
}

// Порядок тот же, что у `find_chromium` в `src-tauri/src/login/browser_tests.rs`.
function findChromium() {
  if (process.env.CCFZF_CHROME) return process.env.CCFZF_CHROME;
  const home = os.homedir();
  const found = [];
  for (const cache of [path.join(home, '.cache/ms-playwright'), path.join(home, 'Library/Caches/ms-playwright'), path.join(home, 'AppData/Local/ms-playwright')]) {
    for (const dir of versions(cache, 'chromium_headless_shell-')) {
      for (const sub of versions(dir, 'chrome-')) {
        found.push(path.join(sub, 'chrome-headless-shell'), path.join(sub, 'headless_shell'), path.join(sub, 'chrome-headless-shell.exe'), path.join(sub, 'headless_shell.exe'));
      }
    }
  }
  found.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium', '/usr/bin/google-chrome');
  for (const [root, file] of [['ProgramFiles', 'Google/Chrome/Application/chrome.exe'], ['ProgramFiles(x86)', 'Microsoft/Edge/Application/msedge.exe']]) {
    if (process.env[root]) found.push(path.join(process.env[root], file));
  }
  const browser = found.find((file) => fs.existsSync(file));
  if (!browser) throw new Error('no Chromium found: install Chrome or set CCFZF_CHROME');
  return browser;
}

async function until(check, what, ms = 15000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

// Одна вкладка: `show(html)`, `run(выражение)` в изолированном мире, как пикер, и
// `main(выражение)` в мире страницы.
async function openPage() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ccfzf-chromium-'));
  const browser = spawn(findChromium(), [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    // Ubuntu с AppArmor не даёт песочницу; страницы здесь только свои.
    ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    'about:blank',
  ], { stdio: 'ignore' });
  const port = await until(() => {
    try {
      return fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
    } catch {
      return null;
    }
  }, 'Chromium to listen');
  const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page'), 'a tab');
  const socket = new WebSocket(`ws://127.0.0.1:${port}/devtools/page/${target.id}`);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  const waiting = new Map();
  let id = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    const done = waiting.get(message.id);
    if (!done) return;
    waiting.delete(message.id);
    message.error ? done.reject(new Error(message.error.message)) : done.resolve(message.result);
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    id += 1;
    waiting.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  let context;
  const run = async (expression) => {
    const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, contextId: context, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  // Мир самой страницы: переменные её скриптов.
  const main = async (expression) => (await call('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const show = async (html) => {
    // Свежий документ: скрипты прошлого показа объявили бы свои `const` дважды.
    const { loaderId } = await call('Page.navigate', { url: 'about:blank' });
    await until(async () => {
      const { frameTree } = await call('Page.getFrameTree');
      return frameTree.frame.loaderId === loaderId;
    }, 'a blank page');
    const { frameTree } = await call('Page.getFrameTree');
    await call('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
    context = (await call('Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: 'test' })).executionContextId;
  };
  const close = async () => {
    socket.close();
    const gone = new Promise((resolve) => browser.once('exit', resolve));
    browser.kill();
    await gone;
    fs.rmSync(profile, { recursive: true, force: true });
  };
  return { show, run, main, call, close };
}

module.exports = { openPage };
