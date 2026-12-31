// Что на странице является полем входа. Пикер выполняет этот файл в изолированном
// мире страницы (`login/cdp.rs`), поэтому здесь только объявления функций.

// Первое поле из `want` (`username`, `password`, `code`) получает фокус и
// выделяется целиком. `form` - есть ли на странице видимое поле пароля.
function ccfzfFindField(want) {
  const inputs = [...document.querySelectorAll('input')].filter(ccfzfShown);
  const passwords = inputs.filter((el) => ccfzfKind(el) === 'password');
  const form = passwords.length > 0;
  for (const kind of want) {
    // Два поля пароля - регистрация или смена пароля, а не вход.
    if (kind === 'password' && passwords.length !== 1) continue;
    const el = inputs.find((el) => !el.disabled && !el.readOnly && ccfzfKind(el) === kind);
    if (!el) continue;
    el.focus();
    el.select();
    window.ccfzfField = el;
    return { field: kind, form };
  }
  return { field: null, form };
}

// Ввод в найденное поле - одна операция: между проверками и текстом чужой скрипт
// не выполнится и переход не случится. `origins` - разрешённые адреса.
// Ответ: `filled`; `gone` - поле уже не то; `origin` - страница на чужом адресе;
// `action` - форма отправляет на чужой адрес.
function ccfzfFill(kind, text, origins) {
  const el = window.ccfzfField;
  if (!origins.includes(location.origin)) return 'origin';
  if (!el || !el.isConnected || ccfzfKind(el) !== kind || !ccfzfShown(el)) return 'gone';
  // Все три значения: логин в адресе или у чужого сайта - та же утечка.
  if (el.form) {
    // Enter нажимает первую кнопку отправки формы, и её `formaction` главнее.
    const submitter = [...document.querySelectorAll('button, input')].find((b) => b.form === el.form && (b.type === 'submit' || b.type === 'image'));
    if (!ccfzfSendsHere(el.form, submitter, origins)) return 'action';
  }
  el.focus();
  el.select();
  if (document.activeElement !== el) return 'gone';
  ccfzfGuardSubmit(origins);
  // `execCommand` пишет только в этот документ и даёт странице те же события, что набор.
  return document.execCommand('insertText', false, text) ? 'filled' : 'gone';
}

// Enter уходит туда, где фокус: перед ним фокус возвращается на заполненное поле.
function ccfzfRefocus() {
  const el = window.ccfzfField;
  if (!el || !el.isConnected) return false;
  el.focus();
  return document.activeElement === el;
}

// После неудачного входа. Событие `input` - чтобы и состояние скрипта страницы
// не держало пароль и не вернуло его в поле.
function ccfzfClear() {
  for (const el of document.querySelectorAll('input[type=password]')) {
    if (!el.value) continue;
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

// Атрибуты читаются через `getAttribute`: поле с именем `action` заслоняет свойство формы.
function ccfzfSendsHere(form, submitter, origins) {
  const action = submitter?.getAttribute('formaction') ?? form.getAttribute('action');
  if (!action) return true;
  const url = new URL(action, document.baseURI);
  return url.protocol === 'javascript:' || origins.includes(url.origin);
}

// Форму, которую страница не отправляет своим скриптом, браузер отправит сам:
// всё, кроме POST на свой адрес, положило бы введённое в адрес или унесло бы к
// чужим. Отмена - на захвате: обработчик страницы с `stopPropagation` до всплытия
// не допустил бы. Скрипт страницы, который шлёт форму сам, отмена не трогает.
function ccfzfGuardSubmit(origins) {
  if (window.ccfzfGuarded) return;
  window.ccfzfGuarded = true;
  addEventListener('submit', (event) => {
    // Негодное значение (`post ` с пробелом, пустое) браузер читает как GET.
    const method = (event.submitter?.getAttribute('formmethod') ?? event.target.getAttribute('method') ?? 'get').toLowerCase();
    if (method === 'dialog') return;
    if (method !== 'post' || !ccfzfSendsHere(event.target, event.submitter, origins)) event.preventDefault();
  }, true);
}

// Видит ли поле человек: скрытое и вынесенное за край - ловушка для роботов.
function ccfzfShown(el) {
  if (el.type === 'hidden' || el.tabIndex < 0 || el.closest('[aria-hidden="true"]')) return false;
  const css = { opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true };
  if (!el.checkVisibility(css)) return false;
  const box = el.getBoundingClientRect();
  return box.width > 1 && box.height > 1 && box.right + scrollX > 0 && box.bottom + scrollY > 0;
}

function ccfzfKind(el) {
  const auto = (el.getAttribute('autocomplete') || '').toLowerCase();
  if (auto.includes('one-time-code')) return 'code';
  if (el.type === 'password') return 'password';
  if (!['text', 'email', 'tel', 'number'].includes(el.type)) return null;
  const words = [el.name, el.id, el.placeholder, el.getAttribute('aria-label')].join(' ');
  if (/search|поиск/i.test(words)) return null;
  if (/otp|2fa|mfa|one.?time|verif|code|pin\b|token|код/i.test(words)) return 'code';
  if (el.type === 'number') return null;
  if (/username|email/.test(auto) || el.type === 'email') return 'username';
  if (/user|login|e-?mail|phone|account|identifier|логин|почт/i.test(words)) return 'username';
  return el.form && el.form.querySelector('input[type=password]') ? 'username' : null;
}
