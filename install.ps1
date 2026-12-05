# Ludo installer for Windows (PowerShell 5.1+).
#
#   irm https://raw.githubusercontent.com/arifamir/ludo-game/main/install.ps1 | iex
#
# Set $env:LUDO_VERSION = "1.0.0" first to install a specific release.

$ErrorActionPreference = 'Stop'
$Repo = 'arifamir/ludo-game'

if ($env:LUDO_VERSION) {
  $api = "https://api.github.com/repos/$Repo/releases/tags/v$($env:LUDO_VERSION.TrimStart('v'))"
} else {
  $api = "https://api.github.com/repos/$Repo/releases/latest"
}

Write-Host "> Looking up the release of Ludo..." -ForegroundColor Yellow
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$release = Invoke-RestMethod -Uri $api -Headers @{ Accept = 'application/vnd.github+json' }

$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
$asset = $release.assets | Where-Object { $_.name -like "*-$arch-win.exe" } | Select-Object -First 1
if (-not $asset) {
  $asset = $release.assets | Where-Object { $_.name -like '*-x64-win.exe' } | Select-Object -First 1
}
if (-not $asset) { throw "No Windows installer found in release $($release.tag_name)." }

$dest = Join-Path $env:TEMP $asset.name
Write-Host "> Downloading $($asset.name)..." -ForegroundColor Yellow
$ProgressPreference = 'SilentlyContinue' # much faster downloads
Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $dest

# Verify against SHA256SUMS.txt when the release has one.
$sums = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1
if ($sums) {
  $lines = (Invoke-WebRequest -Uri $sums.browser_download_url -UseBasicParsing).Content -split "`n"
  $line = $lines | Where-Object { $_ -match "\s$([regex]::Escape($asset.name))\s*$" } | Select-Object -First 1
  if ($line) {
    $expected = ($line -split '\s+')[0].ToLower()
    $actual = (Get-FileHash -Algorithm SHA256 $dest).Hash.ToLower()
    if ($expected -ne $actual) { throw "Checksum mismatch for $($asset.name). Aborting." }
    Write-Host "OK Checksum verified" -ForegroundColor Green
  }
}

Write-Host "> Starting the installer..." -ForegroundColor Yellow
Write-Host "  The app isn't code-signed yet: if SmartScreen appears, choose 'More info' > 'Run anyway'."
Start-Process -FilePath $dest -Wait
Remove-Item $dest -ErrorAction SilentlyContinue
Write-Host "OK Ludo $($release.tag_name) installed. Find it in the Start menu." -ForegroundColor Green
