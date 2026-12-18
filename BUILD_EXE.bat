@echo off
chcp 65001 > nul
title صانع الملف التنفيذي - المحامي الرقمي LegalAI Pro (EXE Builder)
color 0B

echo ==============================================================================
echo       نظام إدارة مكاتب المحاماة الرقمي - LegalAI Pro
echo       صانع برنامج سطح المكتب لويندوز (Windows .EXE Builder)
echo ==============================================================================
echo.

echo [1/4] فحص بيئة Node.js...
where node >nul 2>nul
if %errorlevel% neq 0 (
    color 0C
    echo [خطأ] Node.js غير مثبت على جهازك!
    echo يرجى تنصيب Node.js من الموقع الرسمي https://nodejs.org ثم إعادة تشغيل هذا الملف.
    echo.
    pause
    exit /b
)
echo      تم العثور على Node.js بنجاح.

echo.
echo [2/4] تثبيت حزم سطح المكتب (Electron و Electron-Builder)...
call npm install --save-dev electron electron-builder
if %errorlevel% neq 0 (
    color 0C
    echo [خطأ] فشل تثبيت الحزم المطلوبة. تأكد من اتصال الإنترنت وحاول مجدداً.
    pause
    exit /b
)

echo.
echo [3/4] جاري بناء وتجهيز واجهات النظام (Vite Build)...
call npx vite build
if %errorlevel% neq 0 (
    color 0C
    echo [خطأ] فشل في بناء واجهة التطبيق.
    pause
    exit /b
)

echo.
echo [4/4] جاري تحويل وحزم البرنامج إلى ملف تنفيذي EXE...
:: أمان: التحميل من المصدر الرسمي افتراضياً. لاستخدام مرآة عند بطء الاتصال، عرّف USE_MIRROR=1 قبل التشغيل (ولا تستخدمها إلا إذا وثقت بها).
if "%USE_MIRROR%"=="1" (
    set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
    set ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
)
call npx electron-builder --win --config electron-builder.json
if %errorlevel% neq 0 (
    color 0C
    echo [خطأ] حدث خطأ أثناء تجميع ملف الـ EXE.
    pause
    exit /b
)

echo.
echo ==============================================================================
echo [تم بنجاح!] تم إنشاء ملف الـ EXE الخاص ببرنامج المحامي الرقمي!
echo.
echo ستجد الملفات التنفيذية جاهزة داخل مجلد:
echo   -> dist-electron\
echo.
echo وتشمل:
echo   1. ملف التنصيب التلقائي (Setup Installer .exe) مع أيقونة على سطح المكتب.
echo   2. ملف محمول (Portable .exe) يعمل مباشرة بنقرة واحدة بدون تنصيب.
echo ==============================================================================
echo.

explorer.exe dist-electron
pause
