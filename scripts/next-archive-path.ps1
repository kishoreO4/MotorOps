function Get-NextCountedArchivePath {
  param(
    [Parameter(Mandatory = $true)]
    [string]$TargetDir,
    [int]$StartAt = 100
  )

  New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null

  $rootDir = Split-Path -Parent $PSScriptRoot
  $downloadsDir = Join-Path $env:USERPROFILE 'Downloads'
  $backupsDir = Join-Path $rootDir 'backups'

  $maxNum = $StartAt - 1
  foreach ($dir in @($downloadsDir, $backupsDir, $TargetDir) | Select-Object -Unique) {
    if (Test-Path $dir) {
      Get-ChildItem -Path $dir -Filter '*.zip' -File -ErrorAction SilentlyContinue | ForEach-Object {
        if ($_.BaseName -match '^(\d+)-\d{2}-\d{2}-\d{2}-') {
          $n = [int]$Matches[1]
          if ($n -gt $maxNum) { $maxNum = $n }
        }
      }
    }
  }

  $nextNum = $maxNum + 1
  $stamp = Get-Date -Format 'dd-MM-yy-h.mmtt'
  return Join-Path $TargetDir "$nextNum-$stamp.zip"
}
