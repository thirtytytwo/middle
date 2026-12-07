@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 (
  echo 未检测到 Node.js，请先安装 Node.js。
  pause
  exit /b 1
)
echo 正在启动 Vibe剪映 客户端...
node "%~dp0scripts\desktop.mjs"
if errorlevel 1 pause
