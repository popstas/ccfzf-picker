---
kind: fact
tags: []
by: d04a601c-ef15-4255-a4fc-7b63d4774193
date: 2026-12-22
source: ccfzf-picker#189
---
Режим ответов в headless Chrome: страница включает его только на Windows (PICKER_OS из navigator.platform), на Linux picker-mode answers молча пишет '/a' в поиск. До Page.navigate по CDP: Emulation.setUserAgentOverride {userAgent: '...Windows NT 10.0...', platform: 'Win32'}. Подставному __TAURI__ достаточно load_config {sshHost, theme}, answers_frame {id} -> кадр, poll_now -> {state:{generated, sessions}}; режим открыть событием picker-mode с payload 'answers', клавиши слать Input.dispatchKeyEvent с code и windowsVirtualKeyCode.
