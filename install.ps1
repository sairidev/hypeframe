# hypeframe installer for Windows (PowerShell 5.1+):
#   irm https://raw.githubusercontent.com/sairidev/hypeframe/main/install.ps1 | iex
# Checks Node.js (20.3+), installs the npm package globally, then shows how to start.
$ErrorActionPreference = 'Stop'

$esc = [char]27
$useColor = -not $env:NO_COLOR -and $Host.UI.RawUI -and [Environment]::UserInteractive
function Paint([string]$rgb, [string]$text) {
  if ($useColor) { return "$esc[38;2;${rgb}m$text$esc[39m" } else { return $text }
}
$teal = '61;214;195'; $green = '74;222;128'; $yellow = '250;204;21'; $red = '248;113;113'; $violet = '180;156;255'
# symbols built from code points: this file stays ASCII, so Windows PowerShell 5.1 reads it the same in any code page
$dot = [string][char]0x25CF; $check = [string][char]0x2714; $tri = [string][char]0x25B2; $cross = [string][char]0x2716
$diamond = [string][char]0x25C6; $spark = [string][char]0x2726
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
function Info([string]$m) { Write-Host "$(Paint $teal $dot) $m" }
function Ok([string]$m) { Write-Host "$(Paint $green $check) $m" }
function Warn([string]$m) { Write-Host "$(Paint $yellow $tri) $m" }

Write-Host ''
Write-Host "  $(Paint $teal $diamond) hypeframe installer"
Write-Host ''

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Warn 'Node.js is not installed.'
  Write-Host '  Install Node.js 20.3 or newer from https://nodejs.org, then run this again.'
  Write-Host '  With winget: winget install OpenJS.NodeJS.LTS'
  return
}

$version = (& node -p 'process.versions.node').Trim()
$parts = $version.Split('.')
if ([int]$parts[0] -lt 20 -or ([int]$parts[0] -eq 20 -and [int]$parts[1] -lt 3)) {
  Write-Host (Paint $red "$cross Node.js $version is too old. hypeframe needs 20.3 or newer (https://nodejs.org).")
  return
}
Ok "Node.js $version"

Info 'Installing hypeframe with npm...'
& npm install -g hypeframe@latest --no-fund --no-audit
if ($LASTEXITCODE -ne 0) {
  Warn 'Global install failed. You can still run it without installing: npx hypeframe'
  return
}

$installed = ''
try { $installed = (& hypeframe --version).Trim() } catch { }
if ($installed) { Ok "hypeframe $installed" } else { Ok 'hypeframe installed (open a new terminal if the command is not found yet)' }
Write-Host ''
Write-Host '  Run hypeframe to open the menu, or hypeframe start to start the engine.'
Write-Host "  $(Paint $violet "$spark HypeFrame Web: https://hype-frame.com")"
Write-Host ''
