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

test('обработчик blur спрашивает pin', () => {
  const handler = MAIN_RS.match(/WindowEvent::Focused\(false\) = event \{[\s\S]*?hide_window\(/);
  assert.ok(handler, 'обработчик Focused(false) не найден');
  assert.match(handler[0], /blur_hides\(hide_on_blur_now\(&handle\), pin_now\(&handle\)\)/);
});

test('apply_scrim спрашивает pin сам, а не полагается на вызывающих', () => {
  assert.match(fnBody('apply_scrim'), /scrim_shown\(scrim::scrim_wanted\([^)]*\), pin_now\(app\)/);
});

test('set_pin зарегистрирована и на видимом окне сразу пересчитывает подложку', () => {
  assert.match(MAIN_RS, /invoke_handler\(tauri::generate_handler!\[[\s\S]*?\bset_pin\b/);
  const body = fnBody('set_pin');
  assert.match(body, /pin_on_set\(mode, visible\)/);
  assert.match(body, /if visible \{\s*apply_scrim\(&app, current_fullscreen\(&app\)\)/);
});
