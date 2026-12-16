# استعادة الشاشة من مخزن المكتب اللي على القرص — من غير أي بناء جديد
#
# ليه السكربت ده موجود: البرنامج عنده مخزنين. الشاشة بتقرا من
#   %APPDATA%\LegalAIPro-Main\LegalAIPro_MasterStorage\legal_office_database.json
# والتليفون بيسحب من
#   %APPDATA%\LegalAIPro-Main\.office_sync_db.json
# لو الأول بقى فاضي والتاني فيه البيانات، السكربت ده بياخد التاني ويحوّله
# لصيغة «نسخة احتياطية» اللي البرنامج نفسه بيعرف يستعيدها، ويحطها في مجلد
# النسخ بتاعه. بعدها بتعمل استعادة من شاشة النسخ الاحتياطي فيظهر السجل.
#
# التشغيل (البرنامج مقفول):
#   powershell -ExecutionPolicy Bypass -File .\recover-office-from-hub.ps1
#   (وبعدين استعادة من مسار خارجي من شاشة النسخ الاحتياطي، واختار الملف اللي على سطح المكتب)
#
# السكربت **مابيلمسش** ملف قاعدة البيانات الحالي ولا بيحذف أي نسخة. بيكتب ملف
# جديد واحد في مجلد Backups، ولو الملف موجود بنفس الاسم بيقف.

param(
  [string]$HubStore = '',
  [string]$OutDir = ''
)

$ErrorActionPreference = 'Stop'

function Stop-WithMessage($text) {
  Write-Host ''
  Write-Host "توقف: $text" -ForegroundColor Red
  exit 1
}

$dataRoot = Join-Path $env:APPDATA 'LegalAIPro-Main'
if (-not $HubStore) { $HubStore = Join-Path $dataRoot '.office_sync_db.json' }
# الملف بيتكتب على سطح المكتب، مش في مجلد نسخ البرنامج: البرنامج بيحتفظ
# بأحدث نسختين بس (MAX_LOCAL_BACKUPS = 2) وبيحذف الباقي في أول نسخة تلقائية،
# فملف في مجلد النسخ ممكن يتمسح قبل ما تستعيده.
if (-not $OutDir) { $OutDir = [Environment]::GetFolderPath('Desktop') }

if (-not (Test-Path $HubStore)) { Stop-WithMessage "مش لاقي مخزن المكتب: $HubStore" }
if (-not (Test-Path $OutDir)) {
  try { New-Item -ItemType Directory -Path $OutDir -Force | Out-Null } catch { Stop-WithMessage "مش قادر أعمل مجلد النسخ: $OutDir" }
}

$running = Get-Process -Name 'Legal AI Pro', 'LegalAIPro-Main', 'electron' -ErrorAction SilentlyContinue
if ($running) { Stop-WithMessage 'البرنامج شغال. اقفله تمامًا (Task Manager كمان) وبعدين شغّل السكربت تاني.' }

Write-Host "بقرا: $HubStore"
$store = Get-Content $HubStore -Raw -Encoding UTF8 | ConvertFrom-Json
if (-not $store) { Stop-WithMessage 'الملف اتفك بس طلع فاضي.' }

# الصيغة اللي البرنامج بيقراها: كل مجموعة عبارة عن كائن مفتاحه id، مش مصفوفة.
function Convert-ToIdMap($list) {
  $map = @{}
  if ($null -eq $list) { return $map }
  foreach ($row in @($list)) {
    if ($null -eq $row) { continue }
    $id = $null
    if ($row.PSObject.Properties.Name -contains 'id') { $id = [string]$row.id }
    if (-not $id -and ($row.PSObject.Properties.Name -contains 'uuid')) { $id = [string]$row.uuid }
    if (-not $id) { continue }
    $map[$id] = $row
  }
  return $map
}

$data = [ordered]@{
  cases               = Convert-ToIdMap $store.cases
  sessions            = Convert-ToIdMap $store.sessions
  clients             = Convert-ToIdMap $store.clients
  archive             = Convert-ToIdMap $store.archive
  documents           = Convert-ToIdMap $store.documents
  poa_documents       = @{}
  finance_transactions = Convert-ToIdMap $store.financeTransactions
  executions          = Convert-ToIdMap $store.executions
  borrowings          = Convert-ToIdMap $store.borrowings
  notes               = Convert-ToIdMap $store.notes
  audio_notes         = Convert-ToIdMap $store.audio_notes
  review_cases        = Convert-ToIdMap $store.reviewCases
  tombstones          = if ($store.tombstones) { $store.tombstones } else { @{} }
  trusted_devices     = @($store.lawyerDevices | Where-Object { $_ })
  pending_approvals   = @($store.pendingApprovals | Where-Object { $_ })
}

$live = { param($map) @($map.Keys).Count }
$clientsCount = $live.Invoke($data.clients)
$casesCount = $live.Invoke($data.cases)
$sessionsCount = $live.Invoke($data.sessions)

if (($clientsCount + $casesCount + $sessionsCount) -eq 0) {
  Stop-WithMessage 'المخزن اللي قريته مفيهوش موكلين ولا قضايا ولا جلسات. مش هعمل نسخة فاضية.'
}

$stamp = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH-mm-ss-fffZ')
$fileName = "backup_${stamp}_from-hub.json"
$outPath = Join-Path $OutDir $fileName
if (Test-Path $outPath) { Stop-WithMessage "الملف موجود بالفعل: $outPath" }

$snapshot = [ordered]@{
  version    = 'legalai-mesh-backup-v1'
  backupType = 'full'
  label      = 'from_hub'
  createdAt  = (Get-Date).ToUniversalTime().ToString('o')
  data       = $data
}

$json = $snapshot | ConvertTo-Json -Depth 100
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($outPath, $json, $utf8NoBom)

Write-Host ''
Write-Host 'تم إنشاء ملف استعادة من مخزن المكتب:' -ForegroundColor Green
Write-Host "المسار: $outPath"
Write-Host ("الحجم: {0:N0} بايت" -f (Get-Item $outPath).Length)
Write-Host ("اللي جواه: موكلين {0} / قضايا {1} / جلسات {2} / أجهزة مربوطة {3}" -f $clientsCount, $casesCount, $sessionsCount, $data.trusted_devices.Count)
Write-Host ''
Write-Host 'الخطوة الجاية: افتح البرنامج → الإعدادات → «الربط الشبكي والمزامنة» → القسم 4 «النسخ الاحتياطي المحلي» → «افتح شاشة النسخ الاحتياطي» → زر الاستعادة من ملف (مسار خارجي) → اختار الملف اللي فوق → افحصه → استعادة.'
Write-Host 'البيانات هتظهر في الشاشة في نفس اللحظة، والبرنامج بياخد نسخة أمان قبل الاستعادة من نفسه.'
