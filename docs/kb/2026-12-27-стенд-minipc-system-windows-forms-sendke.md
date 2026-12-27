---
kind: fact
tags: [minipc, stand, powershell]
by: 09d976e2-b3ad-478a-9337-e4b3a5a2a5be
date: 2026-12-27
source: ccfzf-picker#283
---
Стенд minipc: System.Windows.Forms.SendKeys в окно Windows Terminal молча не печатает. Нужен cmd под conhost.exe и keybd_event со скан-кодом (MapVirtualKey). Замер «клик - картинка на экране»: настоящий клик mouse_event и опрос пикселя CopyFromScreen под Stopwatch.
