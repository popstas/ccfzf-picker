---
kind: fact
tags: [windows, peek]
by: 1fa0bb2d-1fb1-44ce-a867-00be51a4dfca
date: 2026-12-22
source: ccfzf-picker#186
---
PowerToys.Peek.UI.exe принимает путь файла аргументом и показывает окно без раннера PowerToys (ветка Cli в OnLaunched, Peek.UI/PeekXAML/App.xaml.cs, ветка main). Проверено по исходнику, не вживую: старая версия PowerToys аргумент может не понять, и пикер этого не заметит - он проверяет только наличие exe.
