@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [Tela Canvas] 未检测到 Node.js，请先安装 Node.js ^(推荐 v20+^): https://nodejs.org/
  pause
  exit /b 1
)
if not exist "node_modules\mammoth" (
  echo [Tela Canvas] 首次启动，正在安装运行依赖...
  call npm ci --omit=dev
)
start "" http://127.0.0.1:5178/
node server/index.mjs
pause
