param(
  [string]$Notes = "MotorOps Stage 7 OTA release",
  [string]$GitHubRepo = "kishoreO4/MotorOps",
  [string]$SiteName = "motorops",
  [switch]$SkipCompile,
  [switch]$SkipZip
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $PSScriptRoot
$SketchDir = Join-Path $RootDir 'firmware\motorops_esp32_stage7'
$SketchFile = Join-Path $SketchDir 'motorops_esp32_stage7.ino'
$OtaDir = Join-Path $RootDir 'firmware\ota\stage7'
$TempBuildDir = Join-Path $env:TEMP 'motorops_ota_build'

New-Item -ItemType Directory -Force -Path $OtaDir | Out-Null
New-Item -ItemType Directory -Force -Path $TempBuildDir | Out-Null

$sketchText = Get-Content -Raw $SketchFile
$m = [regex]::Match($sketchText, '#define\s+STAGE7_FW_VERSION\s+"([^"]+)"')
$version = if ($m.Success) { $m.Groups[1].Value } else { '7.1.0' }

if (-not $SkipCompile) {
  Write-Host "[OTA] Compiling Stage 7 v$version..."
  & arduino-cli compile --fqbn esp32:esp32:esp32 $SketchDir --output-dir $TempBuildDir
  if ($LASTEXITCODE -ne 0) {
    throw "arduino-cli compile failed with exit code $LASTEXITCODE"
  }
  Copy-Item -Force (Join-Path $TempBuildDir 'motorops_esp32_stage7.ino.bin') (Join-Path $OtaDir 'motorops_esp32_stage7.bin')
} else {
  $existingCompiled = Join-Path $OtaDir 'motorops_esp32_stage7.ino.bin'
  if (Test-Path $existingCompiled) {
    Copy-Item -Force $existingCompiled (Join-Path $OtaDir 'motorops_esp32_stage7.bin')
  }
}

$binPath = Join-Path $OtaDir 'motorops_esp32_stage7.bin'
if (-not (Test-Path $binPath)) {
  throw "Missing compiled binary at $binPath"
}

$sha = (Get-FileHash -Path $binPath -Algorithm SHA256).Hash.ToLowerInvariant()
$size = (Get-Item $binPath).Length
$now = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')

$manifest = [ordered]@{
  version = $version
  boardType = 'ESP32'
  binUrl = "https://vcs.gsvee.in/sites/$SiteName/firmware/motorops_esp32_stage7.bin"
  githubReleaseUrl = "https://github.com/$GitHubRepo/releases/download/v$version/motorops_esp32_stage7.bin"
  githubRawUrl = "https://raw.githubusercontent.com/$GitHubRepo/main/firmware/ota/stage7/motorops_esp32_stage7.bin"
  sha256 = $sha
  sizeBytes = $size
  publishedAt = $now
  notes = $Notes
}

$manifestPath = Join-Path $OtaDir 'version.json'
$manifestJson = ($manifest | ConvertTo-Json -Depth 4) + "`n"
[System.IO.File]::WriteAllText($manifestPath, $manifestJson, [System.Text.UTF8Encoding]::new($false))
Write-Host "[OTA] Wrote $manifestPath (v$version, $size bytes, sha256=$sha)"

if (Get-Command vcs -ErrorAction SilentlyContinue) {
  Write-Host "[OTA] Uploading firmware bundle to VCS site '$SiteName/firmware'..."
  & vcs sites mkdir $SiteName firmware 2>$null | Out-Null
  & vcs sites upload $SiteName $manifestPath --folder firmware
  & vcs sites upload $SiteName $binPath --folder firmware
  Write-Host "[OTA] Published to https://vcs.gsvee.in/sites/$SiteName/firmware/version.json"
}

if (-not $SkipZip) {
  $zipScript = Join-Path $PSScriptRoot 'save-firmware-zip.ps1'
  if (Test-Path $zipScript) {
    $savedZip = & $zipScript
    if ($savedZip) {
      Write-Host "[OTA] Saved counted firmware zip: $($savedZip.FullName)"
    }
  }
}
