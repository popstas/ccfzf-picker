// Проводка pin в Rust. Чистые функции (`pin_after_hide`, `scrim_shown`,
// `blur_hides`) проверяет `cargo test`, а ломается здесь проводка — и молча:
// забытый вызов не роняет ни сборку, ни тесты, окно просто гаснет по blur или
// показывает подложку при включённом pin. Поведением этого не проверить без
// окна, поэтому сторож читает текст `main.rs`.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const MAIN_RS = fs.readFileSync(path.join(__dirname, '..', 'src-tauri', 'src', 'main.rs'), 'utf8');

/** Тело функции верхнего уровня: от `fn name(` до первой `}` в начале строки. */
function fnBody(name) {
  const m = MAIN_RS.match(new RegExp(`\\nfn ${name}\\([\\s\\S]*?\\n\\}\\n`));
  assert.ok(m, `fn ${name} не найдена в main.rs — сторож сторожит не то`);
  return m[0];
}

test('hide_window снимает once раньше, чем шлёт picker-hidden', () => {
  // Страница на picker-hidden перерисует кнопку в off; Rust к этому моменту
  // обязан уже быть в off, иначе следующий показ шёл бы без подложки.
  const body = fnBody('hide_window');
  const reset = body.indexOf('pin_after_hide(');
  const emit = body.indexOf('"picker-hidden"');
  assert.ok(reset > 0, 'hide_window не снимает once');
  assert.ok(emit > 0, 'hide_window не шлёт picker-hidden');
  assert.ok(reset < emit, 'once снимается после picker-hidden');
  // И после проверки видимости: повторное гашение (blur от собственного
  // hide) обязано упереться в ранний return, а не сбрасывать pin ещё раз.
  assert.ok(body.indexOf('is_visible') < reset);
});

test('обработчик blur ждёт фокуса соседа и спрашивает pin', () => {
  // На Windows blur приходит раньше фокуса соседнего окна пикера.
  assert.match(MAIN_RS, /WindowEvent::Focused\(focused\) =>[\s\S]*?blur_later\(&handle, win\)/);
  const body = fnBody('blur_later');
  assert.match(body, /sleep\(Duration::from_millis\(50\)\)/);
  // Свой уход на служебное окно (`input_focus.rs`) - не потеря фокуса.
  assert.match(body, /while input_focus::busy\(\)/);
  assert.match(body, /input_focus::is_front\(&w\)[\s\S]*?return;[\s\S]*blur_hides/);
  assert.match(body, /run_on_main_thread/);
  assert.match(body, /blur_hides\(hide_on_blur_now\(&main\), pin_now\(&main\), own_focused\(&main\)\)/);
  // Окно, погашенное нами же (Esc, Enter), остальные за собой не уводит.
  assert.match(body, /win\.visible\(&main\) && blur_hides/);
  assert.match(body, /hide_all\(&main\)/);
});

test('Alt+F4 прячет окно, а не уничтожает', () => {
  assert.match(MAIN_RS, /CloseRequested \{ api, \.\. \} => \{\s*api\.prevent_close\(\);\s*dismiss_window\(&handle, win\);/);
});

test('apply_scrim спрашивает pin сам, а не полагается на вызывающих', () => {
  assert.match(fnBody('apply_scrim'), /scrim_shown\(scrim::scrim_wanted\([^)]*\), pin_now\(app\)/);
});

test('set_pin зарегистрирована и на видимом окне сразу пересчитывает подложку', () => {
  assert.match(MAIN_RS, /invoke_handler\(tauri::generate_handler!\[[\s\S]*?\bset_pin\b/);
  const body = fnBody('set_pin');
  assert.match(body, /pin_on_set\(mode, visible\)/);
  assert.match(body, /if visible \{\s*apply_scrim\(&app, current_fullscreen\(&app\)\)/);
  // Кнопка pin есть в каждом окне — новую позицию получают все.
  assert.match(body, /app\.emit\("pin-changed"/);
});

test('alwaysOnTop следует за pin: set_pin и сброс once в hide_window', () => {
  // Запиненное окно не поверх всех (Стас 12.12). Снимает и возвращает Rust:
  // в set_pin — до подложки (при снятии pin подложка встаёт под пикер,
  // который уже снова topmost), в hide_window — вместе со сбросом once.
  const setPin = fnBody('set_pin');
  assert.ok(setPin.indexOf('apply_on_top(') > 0, 'set_pin не трогает alwaysOnTop');
  assert.ok(setPin.indexOf('apply_on_top(') < setPin.indexOf('apply_scrim('),
    'alwaysOnTop после подложки — при снятии pin подложка легла бы поверх пикера');
  const hide = fnBody('hide_window');
  assert.ok(hide.indexOf('apply_on_top(') > hide.indexOf('pin_after_hide('),
    'hide_window не возвращает alwaysOnTop после сброса once');
  assert.match(fnBody('apply_on_top'), /on_top\(pin_now\(app\)\)[\s\S]*for win in Win::ALL[\s\S]*set_always_on_top\(top\)/);
});

test('хоткей решает по toggle_action и по своему учёту фокуса', () => {
  const body = fnBody('toggle_window');
  assert.match(body, /toggle_action\(/);
  assert.match(body, /window_focused\(/);
  assert.match(fnBody('window_focused'), /seen_focused\(/);
  // Фокус ведёт обработчик событий окна — те же Focused, по которым гаснет
  // blur, а не `is_focused()` tao: на Windows тот считает фокус по
  // WM_SETFOCUS/WM_KILLFOCUS верхнего окна, а клавиатурный фокус живёт в
  // дочернем окне WebView2.
  assert.match(MAIN_RS, /WindowEvent::Focused\(focused\) =>[\s\S]{0,400}?PickerFocus/);
  assert.doesNotMatch(body, /is_focused\(/);
});

test('скрытие не в фокусе запоминается, показ и событие фокуса чинят переключение языка', () => {
  assert.match(fnBody('hide_window'), /input_focus::hiding\(&window\);\s*let _ = window\.hide\(\)/);
  // Скрытое окно Windows иногда активирует без `Focused(true)`: одного события мало.
  const [loud, quiet] = fnBody('show_window').split(/\n {4}if focus \{/)[1].split('} else {');
  assert.match(loud, /set_focus\(\);\s*input_focus::active\(&window\)/);
  assert.doesNotMatch(quiet, /input_focus/);
  assert.match(MAIN_RS, /WindowEvent::Focused\(focused\) =>[\s\S]*?\} else \{[\s\S]{0,200}?input_focus::active\(&window\)/);
});
