param(
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

function Test-PortOpen([int]$Port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try {
    $iar = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(300, $false)
    if ($ok -and $client.Connected) {
      $client.EndConnect($iar)
      return $true
    }
    return $false
  } catch {
    return $false
  } finally {
    $client.Close()
  }
}

# 1. Ensure production bundles exist if first run
if (-not (Test-Path (Join-Path $RootDir 'dist\index.html'))) {
  Write-Host '[MotorOps] Building frontend production bundle...'
  & npm.cmd run build
}
if (-not (Test-Path (Join-Path $RootDir 'backend\dist\server.js'))) {
  Write-Host '[MotorOps] Building backend TypeScript bundle...'
  & npm.cmd run build:backend
}

# 2. Start Backend + Unified UI Server on port 4000 if not already listening
if (-not (Test-PortOpen 4000)) {
  Write-Host '[MotorOps] Starting Backend server on http://localhost:4000 ...'
  Start-Process -FilePath 'node' `
    -ArgumentList 'dist/server.js' `
    -WorkingDirectory (Join-Path $RootDir 'backend') `
    -WindowStyle Hidden
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 300
    if (Test-PortOpen 4000) { break }
  }
} else {
  Write-Host '[MotorOps] Backend already running on http://localhost:4000'
}

# 3. Start Frontend Preview Server on port 5173 if not already listening
if (-not (Test-PortOpen 5173)) {
  Write-Host '[MotorOps] Starting Frontend server on http://localhost:5173 ...'
  Start-Process -FilePath 'cmd.exe' `
    -ArgumentList '/c', 'npx vite preview --host --port 5173 --strictPort' `
    -WorkingDirectory $RootDir `
    -WindowStyle Hidden
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 300
    if (Test-PortOpen 5173) { break }
  }
} else {
  Write-Host '[MotorOps] Frontend already running on http://localhost:5173'
}

if (-not $NoBrowser) {
  $targetUrl = if (Test-PortOpen 5173) { 'http://localhost:5173' } else { 'http://localhost:4000' }
  Write-Host "[MotorOps] Opening $targetUrl"
  Start-Process $targetUrl
}
