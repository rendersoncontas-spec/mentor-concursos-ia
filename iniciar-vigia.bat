@echo off
cd /d "%~dp0"
title Vigia de testes - Mentor Concursos IA
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0vigia-testes.ps1"
echo.
echo Vigia encerrado. Aperte qualquer tecla para fechar.
pause >nul
