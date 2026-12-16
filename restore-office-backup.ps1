# استعادة مخزن المكتب من نسخة احتياطية — سكربت واحد
#
# بيقرا النسخ اللي البرنامج بيعملها في %APPDATA%\LegalAIPro-Main\.office_sync_backups،
# ويعرضها بعدد الموكلين والقضايا والأجهزة في كل نسخة، ويرجّع أحدث نسخة سليمة
# مكان المخزن الحالي — بعد ما يحفظ الحالة الحالية جانبًا.
#
# التشغيل (لازم البرنامج يكون مقفول):
#   powershell -ExecutionPolicy Bypass -File .\restore-office-backup.ps1
#   powershell -ExecutionPolicy Bypass -File .\restore-office-backup.ps1 -ListOnly
#   powershell -ExecutionPolicy Bypass -File .\restore-office-backup.ps1 -FileName "backup_....json"
#
# مفيش كتابة على أي ملف قبل ما تتأكد إن النسخة المختارة فيها سجلات.

param(
  [switch]$ListOnly,
  [string]$FileName = ''
)

$ErrorActionPreference = 'Stop'

function Stop-WithMessage($text) {
  Write-Host ''
  Write-Host "توقف: $text" -ForegroundColor Red
  exit 1
}

$dataDir = Join-Path $env:APPDATA 'LegalAIPro-Main'
if (-not (Test-Path $dataDir)) { Stop-WithMessage "مش لاقي مجلد بيانات البرنامج: $dataDir" }

$storePath = Join-Path $dataDir '.office_sync_db.json'
$backupDirs = @()
$backupsRoot = Join-Path $dataDir '.office_sync_backups'
if (Test-Path $backupsRoot) { $backupDirs += $backupsRoot }

# لو المستخدم اختار مجلد نسخ تاني، اسمه محفوظ في المخزن نفسه.
if (Test-Path $storePath) {
  try {
    $store = Get-Content $storePath -Raw -Encoding UTF8 | ConvertFrom-Json
    $chosen = $store.meshConfig.backupDirectory
    if ($chosen -and (Test-Path $chosen) -and ($backupDirs -notcontains $chosen)) { $backupDirs += $chosen }
  } catch { }
}

if (-not $backupDirs.Count) { Stop-WithMessage "مفيش مجلد نسخ احتياطية في $dataDir" }

$rows = @()
foreach ($dir in $backupDirs) {
  foreach ($file in Get-ChildItem -Path $dir -Filter 'backup_*.json' -File | Sort-Object LastWriteTime -Descending) {
    try {
      $parsed = Get-Content $file.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
      $data = $parsed.data
      if (-not $data) { continue }
      $live = { param($list) if ($null -eq $list) { 0 } else { @($list | Where-Object { -not $_.isDeleted -and -not $_.is_deleted }).Count } }
      $rows += [pscustomobject]@{
        File       = $file.Name
        Dir        = $dir
        CreatedAt  = if ($parsed.createdAt) { $parsed.createdAt } else { $file.LastWriteTime.ToString('s') }
        Label      = $parsed.label
        Clients    = & $live $data.clients
        Cases      = & $live $data.cases
        Sessions   = & $live $data.sessions
        Devices    = if ($data.lawyerDevices) { @($data.lawyerDevices).Count } else { 0 }
        OfficeId   = $data.officeId
        SizeKB     = [math]::Round($file.Length / 1KB)
        Path       = $file.FullName
      }
    } catch {
      Write-Host "نسخة ما اتفكّتش (هنتخطاها): $($file.Name)" -ForegroundColor Yellow
    }
  }
}

if (-not $rows.Count) { Stop-WithMessage 'مفيش نسخة احتياطية سليمة في المجلدات دي.' }

$rows = $rows | Sort-Object { [datetime]$_.CreatedAt } -Descending
Write-Host ''
Write-Host 'النسخ المتاحة (الأحدث الأول):' -ForegroundColor Cyan
$i = 1
foreach ($r in $rows) {
  Write-Host ("[{0}] {1}  — موكلين {2} / قضايا {3} / جلسات {4} / أجهزة {5} — {6} كيلو — مكتب {7}" -f $i, $r.CreatedAt, $r.Clients, $r.Cases, $r.Sessions, $r.Devices, $r.SizeKB, $r.OfficeId)
  $i += 1
}

if ($ListOnly) { Write-Host ''; Write-Host 'قائمة فقط — مفيش تغيير اتعمل.'; exit 0 }

$target = $null
if ($FileName) {
  $target = $rows | Where-Object { $_.File -eq $FileName } | Select-Object -First 1
  if (-not $target) { Stop-WithMessage "مفيش نسخة بالاسم ده: $FileName" }
} else {
  # أحدث نسخة فيها موكلين أو قضايا فعلًا
  $target = $rows | Where-Object { $_.Clients -gt 0 -or $_.Cases -gt 0 } | Select-Object -First 1
  if (-not $target) { Stop-WithMessage 'مفيش نسخة فيها سجلات. حدد واحدة بالاسم لو متأكد.' }
}

# البرنامج لازم يكون مقفول: الكتابة والبرنامج شغال بتضيع.
$running = Get-Process -Name 'Legal AI Pro', 'LegalAIPro-Main', 'electron' -ErrorAction SilentlyContinue
if ($running) {
  Stop-WithMessage 'البرنامج شغال دلوقتي. اقفله تمامًا (من الشريط أو Task Manager) وبعدين شغّل السكربت تاني.'
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$safety = Join-Path $dataDir "recovery-$stamp"
New-Item -ItemType Directory -Path $safety | Out-Null
foreach ($dir in $backupDirs) {
  $dest = Join-Path $safety (Split-Path $dir -Leaf)
  if (-not (Test-Path $dest)) { New-Item -ItemType Directory -Path $dest | Out-Null }
  Copy-Item -Path (Join-Path $dir '*.json') -Destination $dest -ErrorAction SilentlyContinue
}
if (Test-Path $storePath) { Copy-Item $storePath (Join-Path $safety '.office_sync_db.json') -ErrorAction SilentlyContinue }
if (Test-Path "$storePath.bak") { Copy-Item "$storePath.bak" (Join-Path $safety '.office_sync_db.json.bak') -ErrorAction SilentlyContinue }
Write-Host ''
Write-Host "الحالة الحالية اتحفظت في: $safety" -ForegroundColor DarkGray

$parsedTarget = Get-Content $target.Path -Raw -Encoding UTF8 | ConvertFrom-Json
$payload = $parsedTarget.data | ConvertTo-Json -Depth 100
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($storePath, $payload, $utf8NoBom)
[System.IO.File]::WriteAllText("$storePath.bak", $payload, $utf8NoBom)

$check = Get-Content $storePath -Raw -Encoding UTF8 | ConvertFrom-Json
$liveCount = { param($list) if ($null -eq $list) { 0 } else { @($list | Where-Object { -not $_.isDeleted -and -not $_.is_deleted }).Count } }
Write-Host ''
Write-Host 'تمت الاستعادة.' -ForegroundColor Green
Write-Host ("من النسخة: {0} ({1})" -f $target.File, $target.CreatedAt)
Write-Host ("اللي اتكتب على القرص: موكلين {0} / قضايا {1} / جلسات {2} / أجهزة {3} — مكتب {4}" -f (& $liveCount $check.clients), (& $liveCount $check.cases), (& $liveCount $check.sessions), (if ($check.lawyerDevices) { @($check.lawyerDevices).Count } else { 0 }), $check.officeId)
Write-Host ''
Write-Host 'افتح البرنامج دلوقتي، وبص على سطر [store] boot في hub.log: لازم يقول source":"loaded" والأعداد اللي فوق.'
