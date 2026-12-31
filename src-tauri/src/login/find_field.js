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

// Перед самым вводом: фокус всё ещё на найденном поле, и оно того же вида -
// пароль пишется только в `type=password`.
function ccfzfStillThere(kind) {
  const el = window.ccfzfField;
  return !!el && el.isConnected && document.activeElement === el && ccfzfKind(el) === kind;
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
