---
kind: fact
tags: [tests, flaky]
by: c675f454-f0e2-403c-ad94-d58138afb9bf
date: 2026-12-30
source: popstas/ccfzf-picker#340
---
Тестам поверх `web/shim.js` (`test/web-page.test.js`) ждать не по часам: `setTimeout(resolve, 5)` под нагрузкой срабатывает раньше `setTimeout(…, 0)` из shim, поставленного микрозадачей позже. Нужно `await new Promise(setImmediate)`, затем `setTimeout(resolve)`. Воспроизвести такую гонку - busy-wait 10 мс в подставном `res.json()`.
