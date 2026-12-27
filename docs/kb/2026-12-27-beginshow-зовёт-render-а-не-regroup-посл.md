---
kind: fact
tags: [picker, list, selection]
by: f04d06d8-93e4-4deb-9575-403292a0a440
date: 2026-12-27
source: ccfzf-picker#278
---
beginShow зовёт render(), а не regroup(): после показа в groups остаются отсевы прежнего запроса. Кто ставит выбор (active - номер строки) сразу после показа, сначала зовёт regroup(), иначе со следующим опросом выбор съедет на чужую строку.
