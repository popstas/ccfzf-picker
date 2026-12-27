---
kind: fact
tags: []
by: a9c670fc-25c3-4ac5-a405-f8d26ee15448
date: 2026-12-27
source: ccfzf-picker#291
---
Chrome/WebView2: textarea.focus() прокручивает контейнер так, что поле встаёт по центру; следующий scrollIntoView({block:'nearest'}) уже ничего не делает, и в низком окне вопрос над полем уезжает за край. Фокусировать с preventScroll и прокручивать самому.
