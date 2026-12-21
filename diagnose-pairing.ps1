# تشخيص إصدار رمز الربط — بيقرا بس، ومابيكتبش حاجة إلا لو طلبت -Mint صراحة
#
# بيجاوب على سؤال واحد: ليه زر «إصدار رمز ربط» بيرجع برسالة عامة؟
# بيقرا مخزن المكتب (هوية المكتب وعدد المستخدمين)، وبينادي نفس المسار اللي
# الشاشة بتناديه، وبيطبع رد المكتب بالحرف (الحالة + الكود + الرسالة).
#
# التشغيل:
#   powershell -ExecutionPolicy Bypass -File .\diagnose-pairing.ps1
#   powershell -ExecutionPolicy Bypass -File .\diagnose-pairing.ps1 -MintIdentity   (البرنامج مقفول)
#
# -MintIdentity بيشتغل بس لو المخزن فيه ملف ومفيهوش هوية: بيكتب هوية واحدة
# صريحة ويطبعها. مفيش اختراع تلقائي في أي حالة تانية.

param(
  [switch]$MintIdentity,
  [int]$Port = 3000
)

$ErrorActionPreference = 'Stop'
$dataRoot = Join-Path $env:APPDATA 'LegalAIPro-Main'
$storePath = Join-Path $dataRoot '.office_sync_db.json'
$logPath = Join-Path $dataRoot 'hub.log'

function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color }

Say "== 1) ملف المخزن ==" Cyan
if (-not (Test-Path $storePath)) {
  Say "مفيش ملف مخزن على المسار: $storePath" Red
} else {
  $size = (Get-Item $storePath).Length
  $store = Get-Content $storePath -Raw -Encoding UTF8 | ConvertFrom-Json
  $users = @($store.users | Where-Object { $_ })
  $devices = @($store.lawyerDevices | Where-Object { $_ })
  Say ("المسار: {0}" -f $storePath)
  Say ("الحجم: {0:N0} بايت" -f $size)
  Say ("هوية المكتب (officeId): {0}" -f (if ($store.officeId) { $store.officeId } else { 'مش موجودة' }))
  Say ("عدد المستخدمين: {0} — عدد الأجهزة المربوطة: {1}" -f $users.Count, $devices.Count)
  Say ("موكلين: {0} — قضايا: {1}" -f @($store.clients | Where-Object { $_ }).Count, @($store.cases | Where-Object { $_ }).Count)

  if ($MintIdentity) {
    if ($store.officeId) {
      Say "المخزن فيه هوية بالفعل — مش هغيّرها." Yellow
    } else {
      $running = Get-Process -Name 'Legal AI Pro', 'LegalAIPro-Main', 'electron' -ErrorAction SilentlyContinue
      if ($running) { Say 'البرنامج شغال. اقفله تمامًا وبعدين شغّل الأمر تاني.' Red; exit 1 }
      $bytes = New-Object 'System.Byte[]' 6
      [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
      $newId = 'office_' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
      $store | Add-Member -NotePropertyName officeId -NotePropertyValue $newId -Force
      $json = $store | ConvertTo-Json -Depth 100
      $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
      [System.IO.File]::WriteAllText($storePath, $json, $utf8NoBom)
      [System.IO.File]::WriteAllText("$storePath.bak", $json, $utf8NoBom)
      Say ("اتكتبت هوية المكتب: {0}" -f $newId) Green
      Say 'افتح البرنامج وجرّب إصدار رمز الربط تاني.'
    }
  }
}

Say ''
Say "== 2) آخر 15 سطر من hub.log ==" Cyan
if (Test-Path $logPath) { Get-Content $logPath -Tail 15 } else { Say "مفيش ملف لوج: $logPath" Yellow }

Say ''
Say "== 3) نداء مسار رمز الربط زي الشاشة بالحرف ==" Cyan
foreach ($body in @('{}', '{"role":"assistant_lawyer","branchId":"main"}')) {
  try {
    $res = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/access/pairing-token" -Method Post -ContentType 'application/json; charset=utf-8' -Body ([System.Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 10 -UseBasicParsing
    Say ("الطلب: {0} → {1}" -f $body, $res.StatusCode) Green
    $parsed = $res.Content | ConvertFrom-Json
    if ($parsed.pairing) { Say ("  نجح: كود {0} — الدور {1}" -f $parsed.pairing.code, $parsed.pairing.role) Green }
    else { Say ("  الرد: " + $res.Content) Yellow }
  } catch {
    $status = $null; $text = $_.Exception.Message
    if ($_.Exception.Response) {
      $status = [int]$_.Exception.Response.StatusCode
      try {
        $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
        $text = $reader.ReadToEnd()
      } catch { }
    }
    Say ("الطلب: {0} → الحالة {1}" -f $body, $(if ($status) { $status } else { 'بدون' })) Red
    Say ("  الرد: " + $text) Red
  }
}

Say ''
Say 'اقرا سطر «الرد»: هو ده السبب الحقيقي اللي الشاشة بتستبدله برسالة عامة.'
