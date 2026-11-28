param(
  [Parameter(Mandatory)][string]$ArtifactDirectory,
  [switch]$AllowLocalDSH
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $ArtifactDirectory).Path
$metadata = Get-Content -LiteralPath (Join-Path $root 'source.json') -Raw | ConvertFrom-Json
$setupName = "SelfDesignWorkDesktop-$($metadata.version)-windows-x64-setup.exe"
$asset = $metadata.assets | Where-Object name -eq $setupName
if (!$asset -or !$metadata.commit) { throw 'Expected a release build bound to a commit.' }
$package = Get-Content -LiteralPath (Join-Path $PSScriptRoot '../../package.json') -Raw | ConvertFrom-Json
$shortcutName = $package.build.nsis.shortcutName
$target = Join-Path $env:LOCALAPPDATA 'Programs/SelfDesignWorkDesktop'
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) "$shortcutName.lnk"
$guid = $package.build.nsis.guid
$installKey = "HKCU:/Software/$guid"
$uninstallKey = "HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/$guid"
$uninstaller = Join-Path $target 'Uninstall SelfDesignWorkDesktop.exe'
$exe = Join-Path $target 'SelfDesignWorkDesktop.exe'
$dsh = @((Join-Path $env:LOCALAPPDATA 'Programs/DeepSeek Harness/DeepSeek Harness.exe'),
  (Join-Path $env:ProgramFiles 'DeepSeek Harness/DeepSeek Harness.exe'), 'D:/DSHDesktop/Official/DeepSeek Harness.exe')
$dshPresent = [bool]($dsh | Where-Object { Test-Path -LiteralPath $_ })
if ($dshPresent -and !$AllowLocalDSH) { throw 'Use a clean Windows machine without a DSH runtime.' }

function Get-InstallResidue() {
  $target,$shortcut,$installKey,$uninstallKey | Where-Object { Test-Path -LiteralPath $_ }
}
function Sha([string]$File) { (Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant() }
function Run([string]$File, [string]$Arguments, [hashtable]$Environment = @{}) {
  $info = [Diagnostics.ProcessStartInfo]::new()
  $info.FileName = $File
  $info.Arguments = $Arguments
  $info.WorkingDirectory = Split-Path -Parent $File
  $info.UseShellExecute = $false
  $info.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
  $info.Environment['TEMP'] = $scratch
  $info.Environment['TMP'] = $scratch
  foreach ($key in $Environment.Keys) { $info.Environment[$key] = $Environment[$key] }
  $process = [Diagnostics.Process]::Start($info)
  if (!$process.WaitForExit(90000)) { throw "Process is still running (PID $($process.Id))." }
  if ($process.ExitCode -ne 0) { throw "$File exited with code $($process.ExitCode)." }
}
function Uninstall-Release() {
  # NSIS normally spawns a temporary copy and exits. Run a byte-identical
  # copy with _?= so WaitForExit observes the actual uninstaller.
  $copy = Join-Path $scratch (([IO.Path]::GetRandomFileName()) + '-uninstall.exe')
  [IO.File]::Copy($uninstaller, $copy, $false)
  if ((Sha $copy) -ne (Sha $uninstaller)) { throw 'Temporary uninstaller SHA-256 mismatch.' }
  Run $copy "/S /currentuser _?=$target"

  $deadline = (Get-Date).AddSeconds(20)
  $remaining = @(Get-InstallResidue)
  while ($remaining.Count -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 250
    $remaining = @(Get-InstallResidue)
  }
  if ($remaining.Count) { throw "Uninstall left installation records: $($remaining -join ', ')" }
}

$existing = @(Get-InstallResidue)
if ($existing.Count) { throw "Release is already installed: $($existing -join ', ')" }
$scratch = Join-Path $env:TEMP ([IO.Path]::GetRandomFileName() + '-workdesktop-release')
$null = New-Item -ItemType Directory -Path $scratch
$setup = Join-Path $scratch $setupName
[IO.File]::Copy((Join-Path $root $setupName), $setup, $false)
if ((Sha $setup) -ne $asset.sha256) { throw 'Installer SHA-256 mismatch.' }
$result = [ordered]@{ pass=$false; version=$metadata.version; commit=$metadata.commit; setupSHA256=$asset.sha256; dshPresent=$dshPresent }
$installed = $false
try {
  Run $setup "/S /currentuser /D=$target"
  $installed = $true
  $registration = Get-ItemProperty -LiteralPath $installKey
  if ((Get-ItemProperty -LiteralPath $uninstallKey).DisplayVersion -ne $metadata.version -or
      $registration.InstallLocation -ne $target) { throw 'Installer registration does not match.' }
  foreach ($file in 'SelfDesignWorkDesktop.exe','resources/app.asar') {
    if ((Sha (Join-Path $target $file)) -ne (Sha (Join-Path $root "win-unpacked/$file"))) { throw "Installed bytes differ: $file" }
  }
  $notices = Join-Path $target 'resources/THIRD_PARTY_NOTICES.txt'
  if ((Sha $notices) -ne (Sha (Join-Path $root 'win-unpacked/resources/THIRD_PARTY_NOTICES.txt'))) { throw 'Third-party notices differ.' }
  $exists = Test-Path -LiteralPath $shortcut -PathType Leaf
  $link = if ($exists) { (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut) }
  $result.shortcut = [ordered]@{ expectedName=$shortcutName; registeredName=$registration.ShortcutName;
    exists=$exists; targetMatches=($link.TargetPath -eq $exe); hasArguments=[bool]$link.Arguments }
  if ($registration.ShortcutName -ne $shortcutName -or !$exists -or !$result.shortcut.targetMatches -or $result.shortcut.hasArguments) {
    throw ('Start menu shortcut is missing or invalid: ' + ($result.shortcut | ConvertTo-Json -Compress))
  }
  $smoke = Join-Path $scratch 'smoke.json'
  $profile = Join-Path $scratch 'profile'
  Run $exe '' @{ P2_SMOKE_OUT=$smoke; P3_USER_DATA=$profile; DSH_HOME=(Join-Path $scratch 'empty-dsh') }
  $verification = Get-Content -LiteralPath $smoke -Raw | ConvertFrom-Json
  if (!$verification.pass -or $verification.mode -ne 'packaged' -or $verification.appVersion -ne $metadata.version) { throw 'Packaged app smoke test failed.' }
  $result.app = $verification.smokes
  Uninstall-Release
  $installed = $false
  $result.uninstalled = $true
  $result.pass = $true
} catch {
  $result.error = $_.Exception.Message
  throw
} finally {
  try {
    if ($installed -and (Test-Path -LiteralPath $uninstaller) -and !(Get-Process -Name 'SelfDesignWorkDesktop' -ErrorAction SilentlyContinue)) {
      Uninstall-Release
    }
  } finally {
    $destination = Join-Path $root ('windows-install-check-' + [DateTimeOffset]::Now.ToUnixTimeMilliseconds() + '.json')
    $result | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $destination -Encoding utf8
    Write-Output $destination
  }
}
