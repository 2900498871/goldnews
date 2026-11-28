@echo off
chcp 65001 >nul
cd /d "%~dp0.."
set "PY=C:\SoftWare\Python38\venv-golddesk\Scripts\python.exe"
if not exist "%PY%" (
  echo BUILD FAILED: Python 3.8 打包环境不存在：%PY%
  pause
  exit /b 1
)
echo [1/2] Generating icon ...
"%PY%" -X utf8 desktop\make_icon.py
echo [2/2] Building 日常小助手.exe ...
"%PY%" -X utf8 -m PyInstaller --noconfirm --clean desktop\GoldDesk.spec
if errorlevel 1 (
  echo BUILD FAILED.
  pause
  exit /b 1
)
for %%I in (dist\日常小助手.exe) do set "SZ=%%~zI"
if %SZ% LSS 14000000 (
  echo BUILD FAILED: exe 只有 %SZ% 字节，pywebview 没打进去，窗口会退化。
  pause
  exit /b 1
)
echo.
echo DONE: dist\日常小助手.exe (%SZ% bytes)
echo Data folder will be created next to the exe on first run: dist\data
pause
