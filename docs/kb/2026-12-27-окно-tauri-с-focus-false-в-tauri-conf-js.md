---
kind: fact
tags: [windows, tauri, focus]
by: bdbfc405-fc39-40e4-b39b-aa6427723627
date: 2026-12-27
source: ccfzf-picker#279
---
Окно Tauri с focus:false в tauri.conf.json на Windows (tao 0.35.3): метка MARKER_DONT_FOCUS не снимается, каждый show() - SW_SHOWNOACTIVATE, фокус дает только set_focus(). Без метки tao зовет SW_SHOW на любой смене флагов видимого окна, и это активация.
