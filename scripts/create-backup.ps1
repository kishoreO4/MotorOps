param(
  [string]$OutDir = (Join-Path (Split-Path -Parent $PSScriptRoot) 'backups')
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null

. (Join-Path $PSScriptRoot 'next-archive-path.ps1')
$zipPath = Get-NextCountedArchivePath -TargetDir $OutDir
$stageDir = Join-Path ([System.IO.Path]::GetTempPath()) "motorops-backup-stage-$PID"

if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

try {
  $excludeDirs = @('node_modules', '.git', '.venv', 'dist', 'backups', '__pycache__', '.pytest_cache')
  $items = Get-ChildItem -Path $RootDir -Force | Where-Object { $excludeDirs -notcontains $_.Name }

  foreach ($item in $items) {
    $dest = Join-Path $stageDir $item.Name
    if ($item.PSIsContainer) {
      $null = robocopy $item.FullName $dest /E /XD node_modules .venv .git dist __pycache__ .pytest_cache ota_releases /NFL /NDL /NJH /NJS /NC /NS
    } else {
      Copy-Item -Path $item.FullName -Destination $dest -Force
    }
  }

  Compress-Archive -Path (Join-Path $stageDir '*') -DestinationPath $zipPath -Force
  Get-Item $zipPath | Select-Object FullName, Length, LastWriteTime
} finally {
  if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
}
