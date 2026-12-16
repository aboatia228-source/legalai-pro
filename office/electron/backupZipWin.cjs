'use strict';

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const run = promisify(execFile);
const fs = require('node:fs');

const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
const PRELUDE = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.IO.Compression',
  'Add-Type -AssemblyName System.IO.Compression.FileSystem',
];

async function powerShell(lines) {
  const script = [...PRELUDE, ...lines].join('\n');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
    timeout: 45 * 60 * 1000, windowsHide: true, maxBuffer: 1024 * 1024,
  });
}

async function zipFromDirectory(source, output) {
  // Unlike Compress-Archive, this doesn't discard hidden dotfiles or hidden directories.
  await powerShell([
    `[IO.Compression.ZipFile]::CreateFromDirectory(${quote(source)}, ${quote(output)}, [IO.Compression.CompressionLevel]::Optimal, $false)`,
  ]);
  return fs.statSync(output).size;
}

async function expandZipSafely(input, emptyDirectory) {
  if (fs.readdirSync(emptyDirectory).length) throw new Error('مجلد فحص النسخة مش فاضي.');
  await powerShell([
    `$source = ${quote(input)}`,
    `$dest = [IO.Path]::GetFullPath(${quote(emptyDirectory)})`,
    '$prefix = $dest.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar',
    '$z = [IO.Compression.ZipFile]::OpenRead($source)',
    'try {',
    '  if ($z.Entries.Count -gt 500000) { throw "Too many archive entries" }',
    '  $paths = New-Object "System.Collections.Generic.HashSet[string]" ([StringComparer]::OrdinalIgnoreCase)',
    '  [long]$total = 0',
    '  foreach ($e in $z.Entries) {',
    '    $name = $e.FullName.Replace([char]92, [char]47)',
    '    if ($name.StartsWith("/") -or $name.Contains(":")) { throw "Invalid archive path" }',
    '    $parts = $name.TrimEnd("/").Split("/")',
    '    foreach ($part in $parts) {',
    '      if (!$part -or $part -eq "." -or $part -eq ".." -or $part -ne $part.TrimEnd([char[]]@([char]32,[char]46)) -or $part -match "^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\\.|$)") { throw "Invalid archive path segment" }',
    '    }',
    '    if (($e.ExternalAttributes -band 1024) -or (($e.ExternalAttributes -shr 16 -band 61440) -eq 40960)) { throw "Archive link rejected" }',
    '    $target = [IO.Path]::GetFullPath([IO.Path]::Combine($dest, $name))',
    '    if (!$target.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) -or !$paths.Add($target.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar))) { throw "Duplicate or unsafe archive path" }',
    '    $total += $e.Length',
    '    if ($total -gt 107374182400) { throw "Archive exceeds verification limit" }',
    '  }',
    '  foreach ($e in $z.Entries) {',
    '    $name = $e.FullName.Replace([char]92, [char]47)',
    '    $target = [IO.Path]::GetFullPath([IO.Path]::Combine($dest, $name))',
    '    if ($name.EndsWith("/")) { [IO.Directory]::CreateDirectory($target) | Out-Null }',
    '    else {',
    '      [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null',
    '      [IO.Compression.ZipFileExtensions]::ExtractToFile($e, $target, $false)',
    '    }',
    '  }',
    '} finally { $z.Dispose() }',
  ]);
}

module.exports = { zipFromDirectory, expandZipSafely };
