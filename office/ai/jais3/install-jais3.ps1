# تثبيت Jais-3-3.7B في Ollama — خطوة واحدة.
# شغّله من جذر المشروع:  powershell -ExecutionPolicy Bypass -File ai\jais3\install-jais3.ps1
$ErrorActionPreference = 'Stop'

$minVersion = [version]'0.40.4'
$modelName  = 'jais3-3.7b'

if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
  Write-Host 'مش لاقي Ollama على الجهاز. نزّله من https://ollama.com/download الأول، وبعدها شغّل الخطوة دي تاني.' -ForegroundColor Red
  exit 1
}

$raw = (& ollama -v) 2>&1 | Out-String
$match = [regex]::Match($raw, '(\d+)\.(\d+)\.(\d+)')
if (-not $match.Success) {
  Write-Host "مقدرتش أقرأ نسخة Ollama من اللي رجع: $raw" -ForegroundColor Red
  exit 1
}
$current = [version]$match.Value

if ($current -lt $minVersion) {
  Write-Host "نسخة Ollama عندك $current، والموديل ده محتاج $minVersion أو أحدث." -ForegroundColor Red
  Write-Host 'النسخة القديمة بترفض الموديل برسالة «unknown model architecture: k2-horizon»، فالتحميل بيفشل.' -ForegroundColor Yellow
  Write-Host 'حدّث Ollama من https://ollama.com/download وبعدها شغّل الخطوة دي تاني.' -ForegroundColor Yellow
  exit 1
}

Write-Host "نسخة Ollama $current — تمام. بنحمّل الموديل ونسجّله باسم $modelName (حوالي 3.2 جيجا، مرة واحدة)." -ForegroundColor Green

$modelfile = Join-Path $PSScriptRoot 'Modelfile'
if (-not (Test-Path $modelfile)) {
  Write-Host "مش لاقي ملف Modelfile جنب السكربت: $modelfile" -ForegroundColor Red
  exit 1
}

& ollama create $modelName -f $modelfile
if ($LASTEXITCODE -ne 0) {
  Write-Host 'التسجيل فشل. أبسط سبب: نسخة Ollama قديمة أو النت قطع أثناء التحميل. شغّل الخطوة تاني بعد التحديث.' -ForegroundColor Red
  exit 1
}

Write-Host "تم. الموديل $modelName جاهز، والبرنامج بيستخدمه لوحده." -ForegroundColor Green
