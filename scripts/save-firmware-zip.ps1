param(
  [string]$OutDir = (Join-Path $env:USERPROFILE 'Downloads'),
  [string]$FirmwareDir = (Join-Path (Split-Path -Parent $PSScriptRoot) 'firmware'),
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

. (Join-Path $PSScriptRoot 'next-archive-path.ps1')

$destPath = Get-NextCountedArchivePath -TargetDir $OutDir

if ($DryRun) {
  Write-Output $destPath
  exit 0
}

$inoPath = Join-Path $FirmwareDir 'motorops_esp32_stage7\motorops_esp32_stage7.ino'
$binPath = Join-Path $FirmwareDir 'ota\stage7\motorops_esp32_stage7.bin'
$verPath = Join-Path $FirmwareDir 'ota\stage7\version.json'

foreach ($req in @($inoPath, $binPath, $verPath)) {
  if (-not (Test-Path $req)) {
    throw "Required firmware file missing: $req"
  }
}

if (Test-Path $destPath) { Remove-Item $destPath -Force }
$zip = [System.IO.Compression.ZipFile]::Open($destPath, [System.IO.Compression.ZipArchiveMode]::Create)
try {
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $inoPath, 'motorops_esp32_stage7\motorops_esp32_stage7.ino', [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $binPath, 'ota\motorops_esp32_stage7.bin', [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
  [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $verPath, 'ota\version.json', [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
} finally {
  $zip.Dispose()
}

Get-Item $destPath | Select-Object FullName, Length, LastWriteTime
