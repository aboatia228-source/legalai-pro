﻿# Legal AI Pro - بناء ملف التثبيت للويندوز من جهازك
#
# بيتشغل مرة واحدة على جهاز ويندوز: بيجهز كل حاجة ويطلع ملف التثبيت.
# لو أي حاجة ناقصة بيقول اسمها ويقف، مش بيكمل نص الطريق.
#
# طريقة التشغيل (PowerShell):
#   cd المسار\اللي\فيه\المستودع
#   powershell -ExecutionPolicy Bypass -File .\build-windows.ps1
#
# الناتج: office\release\LegalAI-Pro-Setup-1.2.30.exe
# والنسخة اللي هيبتدي منها الرقم في office\package.json.

$ErrorActionPreference = 'Stop'

function Stop-WithMessage($text) {
  Write-Host ''
  Write-Host "توقف البناء: $text" -ForegroundColor Red
  Write-Host ''
  exit 1
}

Write-Host '=== 1/6 فحص المتطلبات ===' -ForegroundColor Cyan

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { Stop-WithMessage 'Node.js مش متثبت. نزّل نسخة LTS (22) من https://nodejs.org ثم أقفل النافذة وافتحها تاني.' }

$nodeVersion = (& node --version).Trim()
$major = [int](($nodeVersion -replace '^v', '') -split '\.')[0]
Write-Host "Node.js: $nodeVersion"
if ($major -lt 20) { Stop-WithMessage "نسخة Node.js قديمة ($nodeVersion). المطلوب 20 أو أحدث (المستحسن 22)." }

$npm = Get-Command npm -ErrorAction SilentlyContinue
if (-not $npm) { Stop-WithMessage 'npm مش موجود مع Node.js. أعد تثبيت Node.js من الموقع الرسمي واختار الخيار اللي بيضيف npm.' }

$repoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path

# السكربت بيقرا الكود بس. لو المجلد اللي هو فيه جوّه مجلد بيانات البرنامج
# (%APPDATA%) بيقف — مش بنبني ولا بنكتب جوّه بياناتك.
$appDataRoot = $env:APPDATA
if ($appDataRoot -and $repoRoot.StartsWith($appDataRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
  Stop-WithMessage "المجلد ده جوّه مجلد بيانات البرنامج ($appDataRoot). فك ضغط المستودع في مجلد تاني (مثلًا Desktop\legalai) وشغّل السكربت منه."
}
Write-Host "هيتبني من: $repoRoot"
Write-Host 'السكربت مابيلمسش بياناتك: مابيقراش ولا بيكتب في مجلد بيانات البرنامج.'
$officeDir = Join-Path $repoRoot 'office'
if (-not (Test-Path (Join-Path $officeDir 'package.json'))) {
  Stop-WithMessage "مش لاقي مجلد office جانب السكربت. شغّل السكربت من جذر المستودع بعد ما تفك الضغط عنه."
}

$free = (Get-PSDrive -Name ((Get-Item $officeDir).PSDrive.Name)).Free
if ($free -lt 6GB) { Stop-WithMessage ("مساحة القرص قليلة: المتاح {0:N1} جيجا والمطلوب 6 جيجا على الأقل." -f ($free / 1GB)) }
Write-Host ("مساحة متاحة: {0:N1} جيجا" -f ($free / 1GB))

Write-Host '=== 2/6 فحص الاتصال بالإنترنت ===' -ForegroundColor Cyan
try {
  $null = Invoke-WebRequest -Uri 'https://registry.npmjs.org' -Method Head -TimeoutSec 20 -UseBasicParsing
} catch {
  Stop-WithMessage 'مفيش اتصال بالإنترنت. البناء محتاج إنترنت لتنزيل الحزم ومحرك المساعد.'
}

Set-Location $officeDir

Write-Host '=== 3/6 تنزيل حزم المشروع ===' -ForegroundColor Cyan
& npm ci
if ($LASTEXITCODE -ne 0) {
  Write-Host 'npm ci فشل - بنجرب npm install' -ForegroundColor Yellow
  & npm install
  if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'تنزيل الحزم فشل. ابعت آخر رسالة ظهرت هنا.' }
}

Write-Host '=== 4/6 بناء التطبيق وتجهيز محرك المساعد ===' -ForegroundColor Cyan
& npm run build
if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'خطوة npm run build فشلت. ابعت آخر رسالة ظهرت هنا.' }

$runtimeExe = Join-Path $officeDir 'build\ai-runtime\llama-server.exe'
if (-not (Test-Path $runtimeExe)) {
  Stop-WithMessage "محرك المساعد مش موجود في build\ai-runtime. البناء من غيره بيطلع نسخة ناقصة، فمش بنكمل. جرّب تشغّل: node scripts\prepare-ai-runtime.cjs"
}
Write-Host 'محرك المساعد: موجود'

$editionFile = Join-Path $officeDir 'build\edition-main.json'
if (-not (Test-Path $editionFile)) { Stop-WithMessage 'ملف build\edition-main.json مش موجود، والنسخة بتطلع بلا هوية. أوقفنا البناء.' }

Write-Host '=== 5/6 بناء ملف التثبيت ===' -ForegroundColor Cyan
& npx electron-builder --win nsis --config.compression=normal
if ($LASTEXITCODE -ne 0) { Stop-WithMessage 'electron-builder فشل. ابعت آخر 30 سطر من الرسائل.' }

Write-Host '=== 6/6 الناتج ===' -ForegroundColor Cyan
$exe = Get-ChildItem -Path (Join-Path $officeDir 'release') -Filter 'LegalAI-Pro-Setup-*.exe' -File |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $exe) { Stop-WithMessage 'البناء قال تم، بس مفيش ملف .exe في مجلد release.' }

if ($exe.Length -lt 50MB) {
  Stop-WithMessage ("ملف التثبيت حجمه {0:N0} بايت بس — ده أقل من المتوقع بكتير، غالبًا البناء ما اكتملش. مش بنقول إنه جاهز." -f $exe.Length)
}
$pkg = Get-Content (Join-Path $officeDir 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$hash = (Get-FileHash -Path $exe.FullName -Algorithm MD5).Hash.ToLower()
Write-Host ''
Write-Host 'تم. ملف التثبيت جاهز:' -ForegroundColor Green
Write-Host ("المسار: {0}" -f $exe.FullName)
Write-Host ("الحجم: {0:N0} بايت" -f $exe.Length)
Write-Host ("MD5: {0}" -f $hash)
Write-Host ''
Write-Host ("نسخة البرنامج: {0}" -f $pkg.version)
Write-Host 'ابعت التلاتة دول (المسار والحجم وMD5) زي ما هما.'
Write-Host ''
Write-Host 'ملاحظة: لتشغيل الملف، اقفل البرنامج القديم الأول (من الشريط وTask Manager) عشان الملف مايتعارضش مع نسخة شغالة.'
