@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title INCONCHAT - servidor local

rem ---- 1) procura Node.js 20+ (instalado ou portatil) ----
set "NODE_PORTABLE=C:\Users\aluno.lauro\AppData\Local\Temp\opencode\node22\node-v22.14.0-win-x64"
set "NODEMAJOR=0"

where node >nul 2>nul
if errorlevel 1 goto :tentar_portatil
for /f "tokens=1 delims=." %%a in ('node -v') do set "NODEMAJOR=%%a"
set "NODEMAJOR=%NODEMAJOR:v=%"
if %NODEMAJOR% GEQ 20 goto :temnode

:tentar_portatil
if exist "%NODE_PORTABLE%\node.exe" (
  set "PATH=%NODE_PORTABLE%;%PATH%"
  goto :temnode
)
echo.
echo [ERRO] Node.js 20 ou mais novo nao encontrado.
echo Instale em: https://nodejs.org/pt-br  (marque "Add to PATH")
echo.
pause
exit /b 1

:temnode
for /f "delims=" %%v in ('node -v') do set "NODEVER=%%v"
echo Node %%NODEVER%% encontrado.

rem ---- 2) dependencias ----
if not exist "node_modules" (
  echo.
  echo Instalando dependencias (so na primeira vez, pode levar 3-5 min)...
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :erro
)

rem ---- 3) build do site (se ainda nao existir) ----
if not exist "dist\index.html" (
  echo.
  echo Compilando o site...
  call npm run build
  if errorlevel 1 goto :erro
)

rem ---- 4) arquivo de configuracao ----
if not exist ".env" copy ".env.example" ".env" >nul

rem ---- 5) sobe tudo ----
set "NODE_ENV=production"
set "PORT=3000"
echo.
echo ============================================
echo   INCONCHAT no ar em: http://localhost:3000
echo   Para parar: feche esta janela ou Ctrl+C
echo ============================================
start "" "http://localhost:3000"
node node_modules\tsx\dist\cli.mjs server.ts
goto :fim

:erro
echo.
echo [ERRO] Algo falhou acima. Copie a mensagem e peca ajuda.
pause
exit /b 1

:fim
pause
