# hypeframe installer for Windows (Windows PowerShell 5.1 or PowerShell 7):
#
#   irm https://hype-frame.com/install.ps1 | iex
#
# Downloads the standalone hypeframe.exe (no Node.js needed) from GitHub Releases, checks its sha256, installs it to
# %USERPROFILE%\.hypeframe\bin and adds that folder to the user PATH.
#
# Options (environment variables, set before running):
#   $env:HYPEFRAME_VERSION = '0.3.0'       a specific version instead of the latest
#   $env:HYPEFRAME_INSTALL_DIR = 'C:\...'  install somewhere else
#   $env:HYPEFRAME_NO_MODIFY_PATH = '1'    leave PATH alone
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # the PS 5.1 progress bar makes downloads many times slower
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

$repo = 'sairidev/hypeframe'
$version = "$env:HYPEFRAME_VERSION".TrimStart('v')
$installDir = if ($env:HYPEFRAME_INSTALL_DIR) { $env:HYPEFRAME_INSTALL_DIR } else { Join-Path $HOME '.hypeframe\bin' }
$baseOverride = $env:HYPEFRAME_DOWNLOAD_BASE # tests only

$esc = [char]27
$useColor = -not $env:NO_COLOR
function Paint([string]$rgb, [string]$text) { if ($useColor) { "$esc[38;2;${rgb}m$text$esc[39m" } else { $text } }
# symbols built from code points: this file stays ASCII, so Windows PowerShell 5.1 reads it the same in any code page
$dot = [string][char]0x25CF; $check = [string][char]0x2714; $tri = [string][char]0x25B2; $cross = [string][char]0x2716
$diamond = [string][char]0x25C6; $spark = [string][char]0x2726; $arrow = [string][char]0x21B3
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
function Info([string]$m) { Write-Host "$(Paint '61;214;195' $dot) $m" }
function Ok([string]$m) { Write-Host "$(Paint '74;222;128' $check) $m" }
function Warn([string]$m) { Write-Host "$(Paint '250;204;21' $tri) $m" }
function Detail([string]$m) { Write-Host "  $arrow $m" -ForegroundColor DarkGray }
function Fail([string]$m) { throw "$cross $m" }

function Install-Hypeframe {
  Write-Host ''
  Write-Host "  $(Paint '61;214;195' $diamond) hypeframe installer"
  Write-Host ''

  if (-not [Environment]::Is64BitOperatingSystem) { Fail 'hypeframe needs 64-bit Windows.' }
  # AVX2 (feature 40): the regular build; older CPUs get the baseline build. ARM64 Windows runs the x64 build.
  $avx2 = $false
  try {
    $cpu = 'HypeFrame.Cpu' -as [type]
    if (-not $cpu) {
      $cpu = Add-Type -Namespace HypeFrame -Name Cpu -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool IsProcessorFeaturePresent(uint feature);'
    }
    $avx2 = [bool]$cpu::IsProcessorFeaturePresent(40)
  } catch { }
  $target = if ($avx2 -and $env:PROCESSOR_ARCHITECTURE -eq 'AMD64') { 'windows-x64' } else { 'windows-x64-baseline' }
  $asset = "hypeframe-$target.zip"

  $base = if ($baseOverride) { $baseOverride.TrimEnd('/') }
          elseif ($version) { "https://github.com/$repo/releases/download/v$version" }
          else { "https://github.com/$repo/releases/latest/download" }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("hypeframe-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory -Force $tmp | Out-Null
  try {
    $label = if ($version) { $version } else { 'latest' }
    Info "Downloading hypeframe $label for $target..."
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$asset" -OutFile (Join-Path $tmp $asset)
    Invoke-WebRequest -UseBasicParsing -Uri "$base/SHA256SUMS" -OutFile (Join-Path $tmp 'SHA256SUMS')

    $line = Get-Content (Join-Path $tmp 'SHA256SUMS') | Where-Object { $_ -match "\s\*?$([regex]::Escape($asset))$" } | Select-Object -First 1
    if (-not $line) { Fail "$asset is not listed in SHA256SUMS." }
    $expected = ($line -split '\s+')[0].ToLower()
    $actual = (Get-FileHash -Algorithm SHA256 (Join-Path $tmp $asset)).Hash.ToLower()
    if ($actual -ne $expected) { Fail "Checksum mismatch for ${asset}: the download is damaged or was changed. Nothing was installed." }
    Ok 'Checksum verified'

    Expand-Archive -Path (Join-Path $tmp $asset) -DestinationPath (Join-Path $tmp 'x') -Force
    $newExe = Join-Path $tmp 'x\hypeframe.exe'
    if (-not (Test-Path $newExe)) { Fail 'The archive has no hypeframe.exe.' }

    New-Item -ItemType Directory -Force $installDir | Out-Null
    $exe = Join-Path $installDir 'hypeframe.exe'
    $old = "$exe.old"
    if (Test-Path $old) { Remove-Item $old -Force -ErrorAction SilentlyContinue }
    # a running hypeframe.exe cannot be overwritten, but it can be renamed; it keeps running until it exits
    if (Test-Path $exe) { Move-Item $exe $old -Force }
    Copy-Item $newExe $exe -Force
    $installed = (& $exe --version | Out-String).Trim()
    if (-not $installed) { Fail 'The installed hypeframe.exe does not start.' }
    Ok "hypeframe $installed installed to $installDir"
  } finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }

  if (-not $env:HYPEFRAME_NO_MODIFY_PATH) {
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $parts = @($userPath -split ';' | Where-Object { $_ })
    if ($parts -notcontains $installDir) {
      [Environment]::SetEnvironmentVariable('Path', (@($installDir) + $parts) -join ';', 'User')
      Detail "Added $installDir to your user PATH"
    }
    if (($env:Path -split ';') -notcontains $installDir) { $env:Path = "$installDir;$env:Path" }
  }
  if ($env:GITHUB_PATH) { Add-Content -Path $env:GITHUB_PATH -Value $installDir }

  $first = Get-Command hypeframe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($first -and $first.Source -and ($first.Source -ne (Join-Path $installDir 'hypeframe.exe'))) {
    Warn "Another hypeframe comes first on PATH: $($first.Source)"
    Detail "Remove it (npm rm -g hypeframe) or move $installDir up in PATH."
  }

  Write-Host ''
  Write-Host '  Run hypeframe to open the menu, or hypeframe start to start the engine.'
  Write-Host '  (Other terminal windows that were already open need to be reopened.)'
  Write-Host "  $(Paint '180;156;255' "$spark HypeFrame Web: https://hype-frame.com")"
  Write-Host ''
}

try {
  Install-Hypeframe
} catch {
  Write-Host (Paint '248;113;113' "$($_.Exception.Message)")
  if (Get-Command node -ErrorAction SilentlyContinue) { Write-Host '  You can also run it with Node.js: npx hypeframe' }
  # `irm | iex` runs in the caller's own window, so never `exit` there; CI needs a failing exit code
  if ($env:CI) { exit 1 }
}
