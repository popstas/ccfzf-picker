// Что на странице является полем входа. Пикер выполняет этот файл в изолированном
// мире страницы (`login/cdp.rs`), поэтому здесь только объявления функций.

// Первое поле из `want` (`username`, `password`, `code`) получает фокус и
// выделяется целиком. `form` - есть ли на странице видимое поле пароля.
function ccfzfFindField(want) {
  const inputs = [...document.querySelectorAll('input')].filter(ccfzfShown);
  const passwords = inputs.filter((el) => ccfzfKind(el) === 'password');
  const form = passwords.length > 0;
  // Рядом с паролем логин и код берутся только из его формы: выше по странице
  // может стоять подписка на рассылку.
  const password = passwords.length === 1 ? passwords[0] : null;
  for (const kind of want) {
    // Два поля пароля - регистрация или смена пароля, а не вход.
    if (kind === 'password' && passwords.length !== 1) continue;
    let fit = inputs.filter((el) => !el.disabled && !el.readOnly && ccfzfKind(el) === kind && (kind === 'password' || !password || el.form === password.form));
    // Без формы пароля два логина не различить - кроме названного самой страницей.
    if (kind === 'username' && !password?.form && fit.length > 1) {
      const named = fit.filter((el) => (el.getAttribute('autocomplete') || '').includes('username'));
      fit = named.length === 1 ? named : [];
    }
    const el = fit[0];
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
  // До ввода: страница может отправить форму или пересоздать поле прямо из
  // обработчика `input`. `maxlength` режет ввод, отсюда `sent`.
  const sent = el.maxLength < 0 ? text : text.slice(0, el.maxLength);
  const typed = { el, text, values: new Set([text, sent]), typing: true };
  // Ввод кода пароль не вытесняет.
  if (kind === 'password') window.ccfzfTyped = typed;
  ccfzfGuardSubmit(typed, origins);
  // `execCommand` пишет только в этот документ и даёт странице те же события, что набор.
  const filled = document.execCommand('insertText', false, text);
  // Что легло в поле; страница могла переписать набранное по-своему.
  typed.values.add(el.value);
  typed.values.delete('');
  typed.typing = false;
  return filled ? 'filled' : 'gone';
}

// Enter уходит туда, где фокус: перед ним фокус возвращается на заполненное поле.
function ccfzfRefocus() {
  const el = window.ccfzfField;
  if (!el || !el.isConnected) return false;
  el.focus();
  return document.activeElement === el;
}

// Приметы поля без `name`: по ним его узнают и под новым `id`.
function ccfzfLooks(el) {
  return [el.type, el.getAttribute('placeholder') || '', el.getAttribute('aria-label') || ''].join('\n');
}

// Пароля в записи нет: поле, куда ввели логин, потом узнаётся по `id` и `name`.
function ccfzfMark() {
  const el = window.ccfzfField;
  return [el.id, el.getAttribute('name') || '', ccfzfLooks(el)];
}

// Просит ли страница то, чего без пароля нет: видимое поле пароля или кода, пусть и
// запертое.
function ccfzfAsked() {
  return [...document.querySelectorAll('input')].some((el) => ccfzfShown(el) && ['password', 'code'].includes(ccfzfKind(el)));
}

// После отправки такого логина: `person` - страница просит пароль или код,
// `login` - поле логина на месте, null - его не стало. Окно «подтвердите на
// телефоне» закрывает фон `aria-hidden` и `tabindex`, а поле под ним на месте:
// здесь хватает того, что оно нарисовано.
function ccfzfAfterLogin([id, name, looks]) {
  const inputs = [...document.querySelectorAll('input')];
  if (ccfzfAsked()) return 'person';
  // Без `name` страница вправе пересоздать поле с новым `id` - тогда по приметам.
  const same = (el) => (id !== '' && el.id === id) || (name !== '' ? el.getAttribute('name') === name : ccfzfKind(el) === 'username' && ccfzfLooks(el) === looks) || (el.getAttribute('autocomplete') || '').includes('username');
  return inputs.some((el) => same(el) && ccfzfDrawn(el)) ? 'login' : null;
}

// После неудачного входа, в мире ввода пароля: убрать набранное этой попыткой - и
// из того поля, и из пересозданных скриптом страницы. Обрезанный пароль короток и
// может совпасть с чужим значением, поэтому он ищется только в своём поле, в полях
// паролей и в тёзках по `id` или `name`. Событие `input` - чтобы скрипт страницы
// не вернул пароль в поле.
function ccfzfClear() {
  const typed = window.ccfzfTyped;
  if (!typed) return;
  const { el, text, values } = typed;
  const replaces = (input) => input === el || input.type === 'password' || (el.id !== '' && input.id === el.id) || (el.name !== '' && input.name === el.name);
  for (const input of new Set([el, ...document.querySelectorAll('input')])) {
    if (input.value !== text && !(values.has(input.value) && replaces(input))) continue;
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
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
function ccfzfGuardSubmit(typed, origins) {
  addEventListener('submit', (event) => {
    // Смотрится то, что в отправляемой форме сейчас: страница может перенести
    // поле или пересоздать форму. Прочие формы - дело человека.
    // Во время ввода значение своего поля ещё неизвестно: страница могла его переписать.
    const carries = [...document.querySelectorAll('input, textarea')].some(
      (input) => input.form === event.target && input.value !== '' && (typed.values.has(input.value) || (typed.typing && input === typed.el)),
    );
    if (!carries) return;
    // Негодное значение (`post ` с пробелом, пустое) браузер читает как GET.
    const method = (event.submitter?.getAttribute('formmethod') ?? event.target.getAttribute('method') ?? 'get').toLowerCase();
    if (method === 'dialog') return;
    if (method !== 'post' || !ccfzfSendsHere(event.target, event.submitter, origins)) event.preventDefault();
  }, true);
}

function ccfzfDrawn(el) {
  const css = { opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true };
  return el.type !== 'hidden' && el.checkVisibility(css);
}

// Видит ли поле человек: скрытое и вынесенное за край - ловушка для роботов.
function ccfzfShown(el) {
  if (el.tabIndex < 0 || el.closest('[aria-hidden="true"]') || !ccfzfDrawn(el)) return false;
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
  // Промокод, индекс и код страны - не второй фактор.
  if (/promo|coupon|discount|voucher|gift|referr|invite|zip|post|country|area|промо|купон|скид|индекс|стран/i.test(words)) return null;
  if (/otp|2fa|mfa|one.?time|verif|code|pin\b|token|код/i.test(words)) return 'code';
  if (el.type === 'number') return null;
  if (/username|email/.test(auto) || el.type === 'email') return 'username';
  if (/user|login|e-?mail|phone|account|identifier|логин|почт/i.test(words)) return 'username';
  return el.form && el.form.querySelector('input[type=password]') ? 'username' : null;
}
