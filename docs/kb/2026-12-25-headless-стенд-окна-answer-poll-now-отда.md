---
kind: fact
tags: [answers, screenshot, test-stand]
by: 4cdb5b81-679a-4554-94e8-493d6b01bbf8
date: 2026-12-25
source: ccfzf-picker#224
---
Headless-стенд окна Answer: poll_now отдаёт { state: {generated, sessions, projects} }, а не само состояние; чтобы @имя сессии стало ссылкой (и появился щит «разрешить»), нужны CONFIG mqtt.host + mqtt.base в load_config и подменённый window.SessionWindows.canFocusRow = () => true.
