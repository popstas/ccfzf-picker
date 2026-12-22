---
kind: fact
tags: [test, frontend]
by: efd6d475-cd00-4272-865c-408d9ee6551c
date: 2026-12-22
source: feat/answer-quote
---
Режим ответов в headless-Chrome на Linux не открывается: answersHere() требует Windows по navigator.platform. В mock.js первым делом Object.defineProperty(navigator,'platform',{get:()=>'Win32'}), потом openAnswers('<id>') по таймеру; invoke('answers_frame') отдаёт кадр {kind:'review', id, version, text, waiting:[]}.
