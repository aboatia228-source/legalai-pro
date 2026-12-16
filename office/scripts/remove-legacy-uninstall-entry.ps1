<#
  بيشيل سطر «Legal AI Pro» القديم من «البرامج والميزات».
  ريجستري بس: مابيلمسش أي ملف ولا أي بيانات مكتب ولا سطر النسخة الحالية.

  الاستخدام (من غير حذف — عرض بس):
    powershell -ExecutionPolicy Bypass -File remove-legacy-uninstall-entry.ps1

  وبعد ما تشوف السطر القديم ورقم نسخته:
    powershell -ExecutionPolicy Bypass -File remove-legacy-uninstall-entry.ps1 -RemoveVersion 1.2.19 -KeepVersion 1.2.26 -Confirm
#>
param(
  [string]$DisplayName = 'Legal AI Pro',
  [string]$RemoveVersion = '',
  [string]$KeepVersion = '',
  [switch]$Confirm
)

$paths = @(
  'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall',
  'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'
)

$rows = foreach ($p in $paths) {
  if (Test-Path $p) {
    Get-ChildItem $p -ErrorAction SilentlyContinue | ForEach-Object {
      $props = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
      if ($props.DisplayName -eq $DisplayName) {
        [pscustomobject]@{
          Path     = $_.PSPath
          Version  = [string]$props.DisplayVersion
          Location = [string]$props.InstallLocation
        }
      }
    }
  }
}

if (-not $rows) { Write-Host "مفيش سطر باسم $DisplayName في البرامج والميزات."; exit 0 }
$rows | Format-Table -AutoSize | Out-String | Write-Host

if (-not $RemoveVersion) {
  Write-Host "لسه ماحذفناش حاجة. شغّل تاني ومعاك -RemoveVersion <رقم النسخة القديمة>."
  exit 0
}

$targets = $rows | Where-Object { $_.Version -eq $RemoveVersion -and ($KeepVersion -eq '' -or $_.Version -ne $KeepVersion) }
if (-not $targets) { Write-Host "مفيش سطر بالنسخة $RemoveVersion."; exit 0 }

foreach ($t in $targets) {
  if (-not $Confirm) { Write-Host "هيتشال (بدون تنفيذ): $($t.Path) [$($t.Version)]"; continue }
  try {
    Remove-Item -Path $t.Path -Recurse -Force -ErrorAction Stop
    Write-Host "اتشال: $($t.Path) [$($t.Version)]"
  } catch {
    Write-Host "مقدرناش نشيله: $($t.Path) — $($_.Exception.Message). جرّب PowerShell كمسؤول."
  }
}
Write-Host "خلصنا. النسخة الحالية ($KeepVersion) ماتلمستش."
