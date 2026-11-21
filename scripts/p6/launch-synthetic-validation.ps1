# Open only the verified R5 validation installation and its synthetic profile.
# No arguments, original DSH home, provider credentials, debug flags or real data.
$ErrorActionPreference='Stop'
$project=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$root=Join-Path $project '_work\p6-03\validation-1794896389784-b2a1ba4a'
$profile=Join-Path $root 'profiles\synthetic-installed'
$exe=Join-Path $env:LOCALAPPDATA 'Programs\SelfDesignWorkDesktopP6Validation-b2a1ba4a\SelfDesignWorkDesktopP6Validation-b2a1ba4a.exe'
if(!(Test-Path -LiteralPath (Join-Path $profile 'time-workbench.sqlite') -PathType Leaf)){throw 'The isolated synthetic validation profile is missing.'}
if(!(Test-Path -LiteralPath $exe -PathType Leaf)){throw 'The approved validation installation is missing.'}
$sha=(Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash.ToLowerInvariant()
if($sha -ne 'f9d397fc49414d4df3e29af8b527bbf499043dfabc9a9cfae39ac6129b4469a0'){throw 'Installed executable does not match the verified R5 v2. Stop and review before launching.'}
$run=Join-Path $root ('manual-launch-'+[Guid]::NewGuid().ToString('N'))
if(Test-Path -LiteralPath $run){throw 'Refuse reuse of a manual launch directory.'}
[void][IO.Directory]::CreateDirectory($run)
$dshHome=Join-Path $run 'empty-dsh-home'
[void][IO.Directory]::CreateDirectory($dshHome)
if(@(Get-ChildItem -LiteralPath $dshHome -Force).Count -ne 0){throw 'DSH_HOME must be new and empty.'}
$allow=@('SystemRoot','WINDIR','SYSTEMDRIVE','ComSpec','PATH','PATHEXT','TEMP','TMP','USERPROFILE','HOMEDRIVE','HOMEPATH','LOCALAPPDATA','APPDATA','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432','CommonProgramFiles','CommonProgramFiles(x86)','CommonProgramW6432','ALLUSERSPROFILE','PUBLIC','PROCESSOR_ARCHITECTURE','PROCESSOR_IDENTIFIER','PROCESSOR_LEVEL','PROCESSOR_REVISION','NUMBER_OF_PROCESSORS','OS','USERNAME','USERDOMAIN','SESSIONNAME','LOGONSERVER','COMPUTERNAME')
$start=[Diagnostics.ProcessStartInfo]::new()
$start.FileName=$exe
$start.WorkingDirectory=Split-Path -Parent $exe
$start.UseShellExecute=$false
$start.EnvironmentVariables.Clear()
foreach($k in $allow){$v=[Environment]::GetEnvironmentVariable($k,'Process');if($null -ne $v){$start.EnvironmentVariables[$k]=$v}}
$start.EnvironmentVariables['P3_USER_DATA']=$profile
$start.EnvironmentVariables['DSH_HOME']=$dshHome
foreach($k in $start.EnvironmentVariables.Keys){if($k -match 'KEY|TOKEN|SECRET|PASSWORD|PASSWD|_SESSION|SESSION_|ENDPOINT|PROVIDER|ANTHROPIC|OPENAI|DEEPSEEK|AZURE|AWS_|GOOGLE_|ELECTRON_RUN_AS_NODE|NODE_OPTIONS|SMOKE|DEBUG|REPORT'){throw ('Forbidden inherited environment key: '+$k)}}
$process=[Diagnostics.Process]::Start($start)
$receipt=[ordered]@{at=(Get-Date).ToUniversalTime().ToString('o');pid=$process.Id;exe=$exe;exeSha256=$sha;argv=@();profile=$profile;dshHome=$dshHome;envKeys=@($start.EnvironmentVariables.Keys)}
[IO.File]::WriteAllText((Join-Path $run 'launch.json'),($receipt|ConvertTo-Json -Depth 4),[Text.UTF8Encoding]::new($false))
Write-Output ('Opened the isolated synthetic validation workbench. PID: '+$process.Id)
Write-Output ('Synthetic profile: '+$profile)
