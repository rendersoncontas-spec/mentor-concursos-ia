@echo off
cd /d "%~dp0"
set LOG=resultado-testes-p0.txt
echo Rodando... aguarde alguns minutos.
echo ===== npm test ===== > "%LOG%"
call npm test >> "%LOG%" 2>&1
echo Saida npm test: %ERRORLEVEL% >> "%LOG%"
echo ===== tsc ===== >> "%LOG%"
call npx tsc --noEmit >> "%LOG%" 2>&1
echo Saida tsc: %ERRORLEVEL% >> "%LOG%"
echo ===== lint ===== >> "%LOG%"
call npm run lint >> "%LOG%" 2>&1
echo Saida lint: %ERRORLEVEL% >> "%LOG%"
echo ===== build ===== >> "%LOG%"
call npm run build >> "%LOG%" 2>&1
echo Saida build: %ERRORLEVEL% >> "%LOG%"
echo Pronto! Avise o Muse no chat.
pause