@echo off
chcp 65001 >nul
title بناء مثبّت LegalAI Pro للويندوز
cd /d "%~dp0.."

echo ==========================================================
echo   بناء مثبّت الويندوز (NSIS Setup) — المحامي الرقمي
echo ==========================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [خطأ] Node.js غير مثبت على الجهاز.
  echo نزّل نسخة LTS من https://nodejs.org ثم شغّل الملف ده تاني.
  pause
  exit /b 1
)

echo [1/4] تثبيت الحزم لو لزم الأمر...
if not exist "node_modules" (
  call npm ci
  if errorlevel 1 goto :fail
) else (
  echo       موجودة بالفعل — تخطي.
)

echo [2/4] بناء واجهة التطبيق (Vite)...
call npm run build
if errorlevel 1 goto :fail

echo [3/4] بناء المثبّت (electron-builder / NSIS)...
call npx electron-builder --win nsis --x64 --publish never
if errorlevel 1 goto :fail

echo [4/4] فتح مجلد الناتج...
if exist "release" start "" "release"
echo.
echo تم. الملف اسمه: release\LegalAI-Pro-Setup-1.1.0.exe
echo.
pause
exit /b 0

:fail
echo.
echo [فشل] حصل خطأ في الخطوة السابقة. انسخ آخر رسالة خطأ وابعتها.
pause
exit /b 1
