---
kind: fact
tags: [stand, answers]
by: 941c12dd-cdcb-42de-a591-0e76805245de
date: 2027-01-02
source: https://github.com/popstas/ccfzf-picker/pull/371
---
Стенд popstas-pc: у закрытой сессии от `claude -p` Answer отдаёт кадр kind none, карточек сообщений нет. Клавиши карточек проверяются подстановкой кадра review в answersState и render() одним выражением через popstas-pc/cdp.mjs (до следующего опроса), нажатия - KeyboardEvent на activeElement, defaultPrevented виден сразу.
