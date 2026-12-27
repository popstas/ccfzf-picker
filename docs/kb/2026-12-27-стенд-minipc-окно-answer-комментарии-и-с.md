---
kind: fact
tags: []
by: a9c670fc-25c3-4ac5-a405-f8d26ee15448
date: 2026-12-27
source: ccfzf-picker#291
---
Стенд minipc, окно Answer: комментарии и свой ответ там проверяются в настоящей сессии - у кадра choices сессии с окном wezterm notesOk: true (27.12, прежняя заметка из #283 об обратном устарела). Клики мышью - mouse_event по координатам из CDP: начало клиентской области окна + CSS px * devicePixelRatio; окно закрепить invoke('set_pin',{mode:'once'}), тогда шаги можно делать отдельными запусками it.sh.
