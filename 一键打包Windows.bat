@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title Ella 安装包打包工具 (Windows x64)

echo.
echo  ============================================================
echo    Ella 安装包打包工具  ^|  Windows x64  ^|  NSIS 安装包 (.exe)
echo  ============================================================
echo.

cd /d "%~dp0"

REM ---- 1. 检查 Node.js ----
where node >nul 2>nul
if errorlevel 1 (
  echo  [错误] 未检测到 Node.js。
  echo  请先安装 Node.js 20 或 22 的 x64 版本： https://nodejs.org/
  echo  安装后重新双击本脚本。
  echo.
  pause
  exit /b 1
)
for /f "tokens=*" %%v in ('node -v') do set NODEVER=%%v
echo  [OK] Node.js 版本: !NODEVER!

REM ---- 2. 检查是否 64 位 Node ----
node -e "if(process.arch!=='x64')process.exit(1)"
if errorlevel 1 (
  echo  [错误] 当前 Node.js 不是 x64 版本，Windows 打包仅支持 x64。
  echo  请安装 64 位 (x64) 的 Node.js 后重试。
  echo.
  pause
  exit /b 1
)
echo  [OK] Node.js 架构: x64

REM ---- 3. 检查 node_modules ----
if not exist "node_modules\electron-builder\cli.js" (
  echo.
  echo  [准备] 未发现依赖，正在安装项目依赖（首次可能需要几分钟）...
  call npm install
  if errorlevel 1 (
    echo  [错误] 依赖安装失败，请检查网络后重试。
    pause
    exit /b 1
  )
) else (
  echo  [OK] 依赖已存在。
)

REM ---- 4. 重新构建 Windows 原生依赖 ----
REM   Linux 上打的包里 better-sqlite3 等是 Linux 二进制，Windows 必须重建。
echo.
echo  [准备] 正在重建 Windows 原生依赖 (better-sqlite3)...
call npx electron-rebuild -f -w better-sqlite3 -v 33.4.11
if errorlevel 1 (
  echo  [警告] 原生依赖重建出现警告，打包脚本会再尝试一次。
)

REM ---- 5. 执行打包 ----
echo.
echo  ============================================================
echo    开始打包，请耐心等待（约 3-10 分钟）...
echo  ============================================================
echo.
call npm run build:win:unsigned
set BUILD_RC=%errorlevel%

echo.
if %BUILD_RC% neq 0 (
  echo  [错误] 打包失败，错误码 %BUILD_RC%。
  echo  常见原因：
  echo    - 网络问题导致 electron/nsis 下载失败（可重试）
  echo    - 杀毒软件拦截了打包进程
  echo    - 磁盘空间不足
  echo.
  pause
  exit /b %BUILD_RC%
)

REM ---- 6. 完成 ----
echo  ============================================================
echo    打包完成！
echo  ============================================================
echo.
echo  安装包位置：
for %%f in ("dist\Ella-Setup-*.exe") do echo    %%~ff
echo.
echo  正在打开输出目录 dist ...
start "" "%CD%\dist"
echo.
pause
