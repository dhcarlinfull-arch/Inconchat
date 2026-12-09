@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title INCONCHAT - Docker

where docker >nul 2>nul
if not %errorlevel%==0 (
  echo [ERRO] Docker nao encontrado. Instale o Docker Desktop e abra ele antes.
  pause
  exit /b 1
)

if not exist ".env.production" copy ".env.production.example" ".env.production" >nul

echo Subindo INCONCHAT com Docker...
docker compose up -d --build
if errorlevel 1 (
  echo [ERRO] Falha no docker compose. Veja as mensagens acima.
  pause
  exit /b 1
)

echo.
echo Aguardando o servidor responder...
set /a tent=0
:espera
set /a tent+=1
curl -s -o nul http://localhost:3000/api/health
if not errorlevel 1 goto :ok
if %tent% GEQ 30 goto :timeout
ping -n 3 127.0.0.1 >nul
goto :espera

:ok
echo.
echo ============================================
echo   INCONCHAT no ar em: http://localhost:3000
echo   Parar: docker compose down
echo ============================================
start "" "http://localhost:3000"
pause
exit /b 0

:timeout
echo O servidor ainda nao respondeu. Rode: docker compose logs
pause
exit /b 1
