/**
 * ==============================================================================
 * LegalAI Pro - Desktop scanner bridge
 * ==============================================================================
 *
 * Two engines, tried in this order:
 *
 *   1) NAPS2 (https://www.naps2.com) — open-source scanner front-end. If its
 *      console executable is installed on the machine (or shipped next to the
 *      app in resources/scanner), we drive it with command-line flags. NAPS2
 *      handles TWAIN, WIA and ESCL devices and multi-page feeders well.
 *
 *   2) Windows WIA (built into Windows) — a small PowerShell script that talks
 *      to the same imaging devices through the WIA automation objects. Needs no
 *      extra download, but is plainer: it supports flatbed and feeder scans.
 *
 * Nothing here runs on macOS/Linux; on those platforms status() reports no
 * engine and the UI hides the scanner card.
 */

const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCAN_TIMEOUT_MS = 180000;
const LIST_TIMEOUT_MS = 60000;
const MAX_SCAN_PAGES = 40;

function runProcess(file, args, timeout) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          error,
          code: error && typeof error.code === 'number' ? error.code : 0,
          stdout: String(stdout || ''),
          stderr: String(stderr || ''),
        });
      }
    );
  });
}

function naps2Candidates() {
  const list = [];
  const add = (candidate) => {
    if (candidate && !list.includes(candidate)) list.push(candidate);
  };
  if (process.resourcesPath) add(path.join(process.resourcesPath, 'scanner', 'NAPS2.Console.exe'));
  if (process.resourcesPath) add(path.join(process.resourcesPath, 'scanner', 'App', 'NAPS2.Console.exe'));
  add(path.join(__dirname, '..', '..', 'build', 'scanner', 'App', 'NAPS2.Console.exe'));
  if (process.env.ProgramFiles) add(path.join(process.env.ProgramFiles, 'NAPS2', 'NAPS2.Console.exe'));
  if (process.env['ProgramFiles(x86)'])
    add(path.join(process.env['ProgramFiles(x86)'], 'NAPS2', 'NAPS2.Console.exe'));
  if (process.env.LOCALAPPDATA)
    add(path.join(process.env.LOCALAPPDATA, 'Programs', 'NAPS2', 'NAPS2.Console.exe'));
  return list;
}

function resolveNaps2() {
  for (const candidate of naps2Candidates()) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }
  return null;
}

function isWindows() {
  return process.platform === 'win32';
}

function powershellPath() {
  const root = process.env.SystemRoot || 'C:\\Windows';
  const full = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    if (fs.existsSync(full)) return full;
  } catch {}
  return 'powershell.exe';
}

const WIA_SCRIPT = String.raw`
param(
  [string]$Mode = 'list',
  [string]$OutputDir = '',
  [string]$DeviceId = '',
  [int]$Dpi = 300,
  [int]$MaxPages = 40
)
$ErrorActionPreference = 'Stop'
$result = @{ ok = $false; devices = @(); files = @(); error = '' }
try {
  $dm = New-Object -ComObject WIA.DeviceManager
  $infos = @($dm.DeviceInfos | Where-Object { $_.Type -eq 1 })
  if ($Mode -eq 'list') {
    $devices = @()
    foreach ($info in $infos) {
      $name = 'Scanner'
      try { $name = [string]$info.Properties.Item('Name').Value } catch { }
      $devices += @{ id = [string]$info.DeviceID; name = $name }
    }
    $result.ok = $true
    $result.devices = $devices
  } else {
    if (-not $OutputDir) { throw 'OUTPUT_DIR_REQUIRED' }
    if (-not (Test-Path $OutputDir)) { New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null }
    $target = $null
    if ($DeviceId) { $target = $infos | Where-Object { [string]$_.DeviceID -eq $DeviceId } | Select-Object -First 1 }
    if (-not $target -and $infos.Count -eq 1) { $target = $infos[0] }
    if (-not $target) { throw 'SCANNER_NOT_SELECTED' }
    $device = $target.Connect()
    try { $device.Properties.Item('6146').Value = $Dpi } catch { }
    try { $device.Properties.Item('6147').Value = $Dpi } catch { }
    $feeder = $false
    try { if ([int]$device.Properties.Item('3088').Value -eq 1) { $feeder = $true } } catch { }
    $items = $device.Items
    if ($items.Count -lt 1) { throw 'NO_PAGES' }
    $item = $items.Item(1)
    $format = '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}'
    $files = @()
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    for ($i = 1; $i -le $MaxPages; $i++) {
      $image = $null
      try {
        $image = $item.Transfer($format)
      } catch {
        if ($i -eq 1) { throw }
        break
      }
      $file = Join-Path $OutputDir ("scan-" + $stamp + "-" + $i + ".jpg")
      $image.SaveFile($file)
      $files += $file
      if (-not $feeder) { break }
    }
    if ($files.Count -eq 0) { throw 'NO_PAGES' }
    $result.ok = $true
    $result.files = $files
  }
} catch {
  $result.ok = $false
  $result.error = [string]$_.Exception.Message
}
$result | ConvertTo-Json -Depth 4 -Compress
`;

function wiaScriptPath() {
  const dir = path.join(os.tmpdir(), 'legalai-scanner');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'wia-scan.ps1');
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== WIA_SCRIPT) {
    fs.writeFileSync(file, WIA_SCRIPT, 'utf8');
  }
  return file;
}

/** آخر سطر JSON في مخرجات PowerShell — مختلف عن تحليل رد الموديل. */
function parsePowerShellJson(stdout) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].startsWith('{')) {
      try {
        return JSON.parse(lines[i]);
      } catch {}
    }
  }
  return null;
}

async function runWia(args) {
  const res = await runProcess(
    powershellPath(),
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', wiaScriptPath(), ...args],
    LIST_TIMEOUT_MS
  );
  const parsed = parsePowerShellJson(res.stdout);
  if (parsed) return parsed;
  const reason = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-3).join(' ');
  return { ok: false, devices: [], files: [], error: reason || 'WIA_FAILED' };
}

function parseNaps2Devices(stdout) {
  const devices = [];
  for (const rawLine of String(stdout || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^(no devices|driver|scanning|device)/i.test(line)) continue;
    if (line.startsWith('-')) continue;
    devices.push({ id: line, name: line });
  }
  return devices;
}

function status() {
  const naps2 = isWindows() ? resolveNaps2() : null;
  return {
    platform: process.platform,
    supported: isWindows(),
    engine: naps2 ? 'NAPS2' : isWindows() ? 'WIA' : '',
    naps2Path: naps2 || '',
  };
}

async function listNaps2Devices(naps2Path) {
  const collected = [];
  for (const driver of ['wia', 'twain', 'escl']) {
    const res = await runProcess(
      naps2Path,
      ['--listdevices', '--driver', driver],
      LIST_TIMEOUT_MS
    );
    const devices = parseNaps2Devices(res.stdout);
    for (const device of devices) {
      if (!collected.some((entry) => entry.name === device.name)) {
        collected.push({ id: device.id, name: device.name, driver });
      }
    }
    if (collected.length > 0) break;
  }
  return collected;
}

async function listDevices() {
  if (!isWindows()) {
    return { success: false, engine: '', devices: [], error: 'المسح الضوئي متاح على نسخة ويندوز فقط.' };
  }
  const naps2 = resolveNaps2();
  if (naps2) {
    try {
      const devices = await listNaps2Devices(naps2);
      if (devices.length > 0) {
        return { success: true, engine: 'NAPS2', devices };
      }
    } catch {}
  }
  const wia = await runWia(['-Mode', 'list']);
  if (wia && wia.ok) {
    const devices = Array.isArray(wia.devices) ? wia.devices : [];
    if (devices.length > 0) {
      return { success: true, engine: 'WIA', devices };
    }
  }
  return {
    success: false,
    engine: naps2 ? 'NAPS2' : 'WIA',
    devices: [],
    error: 'لم يتم العثور على ماسح ضوئي متصل بالجهاز.',
  };
}

function fileToDataUrl(filePath) {
  const buffer = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === '.png' ? 'image/png' : ext === '.tif' || ext === '.tiff' ? 'image/tiff' : 'image/jpeg';
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

function collectImageFiles(dir) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return names
    .filter((name) => /\.(jpe?g|png|tif{1,2})$/i.test(name))
    .sort((a, b) => {
      const na = Number((a.match(/-(\d+)\.\w+$/) || [])[1] || 0);
      const nb = Number((b.match(/-(\d+)\.\w+$/) || [])[1] || 0);
      return na - nb;
    })
    .map((name) => path.join(dir, name));
}

async function scanWithNaps2(naps2Path, deviceId, dpi) {
  const dir = path.join(os.tmpdir(), 'legalai-scanner', `run-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, 'scan-1.jpg');
  const args = ['-o', target, '--noprofile', '--driver', 'wia', '--dpi', String(dpi), '--pagesize', 'a4'];
  if (deviceId) args.push('--device', deviceId);
  const res = await runProcess(naps2Path, args, SCAN_TIMEOUT_MS);
  let files = collectImageFiles(dir);
  if (files.length === 0 && deviceId) {
    const retryArgs = ['-o', target, '--noprofile', '--dpi', String(dpi), '--pagesize', 'a4', '--device', deviceId];
    await runProcess(naps2Path, retryArgs, SCAN_TIMEOUT_MS);
    files = collectImageFiles(dir);
  }
  if (files.length === 0) {
    const reason = (res.stderr || res.stdout || '').trim().split(/\r?\n/).slice(-3).join(' ');
    return { success: false, error: reason || 'NAPS2_SCAN_FAILED' };
  }
  return {
    success: true,
    engine: 'NAPS2',
    files,
    pages: files.map((file) => fileToDataUrl(file)),
  };
}

async function scanWithWia(deviceId, dpi) {
  const dir = path.join(os.tmpdir(), 'legalai-scanner', `run-${Date.now()}`);
  fs.mkdirSync(dir, { recursive: true });
  const res = await runWia([
    '-Mode',
    'scan',
    '-OutputDir',
    dir,
    '-Dpi',
    String(dpi),
    '-MaxPages',
    String(MAX_SCAN_PAGES),
    ...(deviceId ? ['-DeviceId', deviceId] : []),
  ]);
  if (!res || !res.ok) {
    return { success: false, error: (res && res.error) || 'WIA_SCAN_FAILED' };
  }
  const files = (Array.isArray(res.files) ? res.files : []).filter((file) => {
    try {
      return fs.existsSync(file);
    } catch {
      return false;
    }
  });
  if (files.length === 0) {
    return { success: false, error: 'WIA_SCAN_EMPTY' };
  }
  return {
    success: true,
    engine: 'WIA',
    files,
    pages: files.map((file) => fileToDataUrl(file)),
  };
}

async function scan(options = {}) {
  if (!isWindows()) {
    return { success: false, pages: [], error: 'المسح الضوئي متاح على نسخة ويندوز فقط.' };
  }
  const deviceId = typeof options.deviceId === 'string' ? options.deviceId.trim() : '';
  const dpi = Number.isFinite(Number(options.dpi)) && Number(options.dpi) >= 100 ? Number(options.dpi) : 300;

  const naps2 = resolveNaps2();
  if (naps2) {
    try {
      const result = await scanWithNaps2(naps2, deviceId, dpi);
      if (result.success) return result;
    } catch {}
  }
  const wia = await scanWithWia(deviceId, dpi);
  if (wia.success) return wia;
  return {
    success: false,
    pages: [],
    error:
      (wia && wia.error) ||
      'تعذر المسح. تأكد أن الماسح موصول ومشغّل، وأن الورقة موضوعة على الزجاج أو في وحدة التغذية.',
  };
}

module.exports = { status, listDevices, scan };
