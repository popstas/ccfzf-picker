---
kind: fact
tags: [windows, http]
by: d400e879-a546-46e2-84c8-b76450da36f9
date: 2026-12-21
source: ccfzf-picker#175
---
Таймаут чтения ureq на Windows приходит системным текстом (os error 10060, на языке системы), а не "timed out": по строке ошибки его не узнать. manager_http::refusal ставит "timed out" сам по ErrorKind, и окно ввода задачи по этому слову не предлагает повторить запуск.
