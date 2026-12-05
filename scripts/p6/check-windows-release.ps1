param(
  [Parameter(Mandatory)][string]$ArtifactDirectory,
  [string]$BaselineSetup,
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

function Assert-Registration([string]$Version) {
  $reg = Get-ItemProperty -LiteralPath $installKey
  if ((Get-ItemProperty -LiteralPath $uninstallKey).DisplayVersion -ne $Version -or $reg.InstallLocation -ne $target) {
    throw "Installer registration does not match $Version."
  }
  return $reg
}
function Assert-CandidateInstall {
  $reg = Assert-Registration $metadata.version
  foreach ($file in 'SelfDesignWorkDesktop.exe','resources/app.asar','resources/THIRD_PARTY_NOTICES.txt') {
    if ((Sha (Join-Path $target $file)) -ne (Sha (Join-Path $root "win-unpacked/$file"))) { throw "Installed bytes differ: $file" }
  }
  $exists = Test-Path -LiteralPath $shortcut -PathType Leaf
  $link = if ($exists) { (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut) }
  $status = [ordered]@{ expectedName=$shortcutName; registeredName=$reg.ShortcutName;
    exists=$exists; targetMatches=($link.TargetPath -eq $exe); hasArguments=[bool]$link.Arguments }
  if ($reg.ShortcutName -ne $shortcutName -or !$exists -or !$status.targetMatches -or $status.hasArguments) {
    throw ('Start menu shortcut is missing or invalid: ' + ($status | ConvertTo-Json -Compress))
  }
  return $status
}
function Check-UpgradeProfile([string]$Phase, [string]$Version) {
  & node (Join-Path $PSScriptRoot 'check-upgrade-profile.cjs') $Phase $exe $scratch $Version
  if ($LASTEXITCODE -ne 0) { throw "Upgrade profile $Phase failed (exit $LASTEXITCODE)." }
}

$existing = @(Get-InstallResidue)
if ($existing.Count) { throw "Release is already installed: $($existing -join ', ')" }
$scratch = Join-Path $env:TEMP ([IO.Path]::GetRandomFileName() + '-workdesktop-release')
$null = New-Item -ItemType Directory -Path $scratch
$setup = Join-Path $scratch $setupName
[IO.File]::Copy((Join-Path $root $setupName), $setup, $false)
if ((Sha $setup) -ne $asset.sha256) { throw 'Installer SHA-256 mismatch.' }
$baselineHash = '64de467e1bc64e738118de297a39d3d864735715fe57a4d74f9ed0803930c17d'
if ($BaselineSetup) {
  $baseline = Join-Path $scratch 'SelfDesignWorkDesktop-0.1.0-windows-x64-setup.exe'
  [IO.File]::Copy((Resolve-Path -LiteralPath $BaselineSetup).Path, $baseline, $false)
  if ((Sha $baseline) -ne $baselineHash) { throw 'Baseline setup differs from the published v0.1.0 installer.' }
}
$result = [ordered]@{ pass=$false; version=$metadata.version; commit=$metadata.commit; setupSHA256=$asset.sha256; dshPresent=$dshPresent }
$installed = $false
try {
  Run $setup "/S /currentuser /D=$target"
  $installed = $true
  $result.shortcut = Assert-CandidateInstall
  $smoke = Join-Path $scratch 'smoke.json'
  $profile = Join-Path $scratch 'profile'
  Run $exe '' @{ P2_SMOKE_OUT=$smoke; P3_USER_DATA=$profile; DSH_HOME=(Join-Path $scratch 'empty-dsh') }
  $verification = Get-Content -LiteralPath $smoke -Raw | ConvertFrom-Json
  if (!$verification.pass -or $verification.mode -ne 'packaged' -or $verification.appVersion -ne $metadata.version) { throw 'Packaged app smoke test failed.' }
  $result.app = $verification.smokes
  Uninstall-Release
  $installed = $false
  $result.uninstalled = $true

  if ($BaselineSetup) {
    $result.upgrade = [ordered]@{ from='0.1.0'; to=$metadata.version; baselineSHA256=$baselineHash; pass=$false }
    Run $baseline "/S /currentuser /D=$target"
    $installed = $true
    $null = Assert-Registration '0.1.0'
    Check-UpgradeProfile 'seed' '0.1.0'
    Run $setup '/S /currentuser'
    $result.upgrade.shortcut = Assert-CandidateInstall
    Check-UpgradeProfile 'verify' $metadata.version
    $database = Join-Path $scratch 'upgrade-profile/time-workbench.sqlite'
    $beforeUninstall = Sha $database
    Uninstall-Release
    $installed = $false
    if ((Sha $database) -ne $beforeUninstall) { throw 'Uninstall changed the upgraded test database.' }
    $result.upgrade.databaseSchema = 5
    $result.upgrade.baselineSchema = 4
    $result.upgrade.dataRetainedAfterUninstall = $true
    $result.upgrade.pass = $true
  }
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
