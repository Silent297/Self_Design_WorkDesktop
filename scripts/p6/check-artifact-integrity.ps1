param([Parameter(Mandatory=$true)][string[]]$FilePath,[string]$TemporaryDirectory)
# Read-only Windows release check. A Low-labelled executable starts as Low even
# from a Medium shell; DACL FullControl cannot override MIC no-write-up.
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class P6ReleaseLabel {
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode)] static extern uint GetNamedSecurityInfoW(string path,int type,uint info,out IntPtr owner,out IntPtr group,out IntPtr dacl,out IntPtr sacl,out IntPtr sd);
 [DllImport("advapi32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool ConvertSecurityDescriptorToStringSecurityDescriptorW(IntPtr sd,uint revision,uint info,out IntPtr text,out uint len);
 [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
 public static string Read(string path){IntPtr o,g,d,s,sd,text=IntPtr.Zero;uint len;uint rc=GetNamedSecurityInfoW(path,1,0x10,out o,out g,out d,out s,out sd);if(rc!=0)throw new System.ComponentModel.Win32Exception((int)rc);try{if(!ConvertSecurityDescriptorToStringSecurityDescriptorW(sd,1,0x10,out text,out len))throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());return Marshal.PtrToStringUni(text);}finally{if(text!=IntPtr.Zero)LocalFree(text);LocalFree(sd);}}
}
'@
$items=@()
foreach($f in $FilePath){
 $item=Get-Item -LiteralPath $f -Force
 if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Expected an ordinary executable file'}
 $sddl=[P6ReleaseLabel]::Read($item.FullName)
 $rid=8192
 if($sddl -match '\(ML;[^)]*;;;([^;)]+)\)'){
  $sid=$Matches[1]
  switch($sid){'UN'{$rid=0};'LW'{$rid=4096};'ME'{$rid=8192};'HI'{$rid=12288};'SI'{$rid=16384};default{if($sid -match '^S-1-16-(\d+)$'){$rid=[int]$Matches[1]}else{throw 'Unrecognised integrity SID'}}}
 }
 $items += [ordered]@{path=$item.FullName;bytes=$item.Length;sha256=(Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant();mandatoryLabel=$sddl;integrityRid=$rid;normalUserLaunchReady=($rid -ge 8192);reason=$(if($rid -lt 8192){'LOW_EXECUTABLE: Windows may start it below Medium, blocking writes to normal per-user install directories.'}else{'Integrity label permits a normal Medium launch; this does not establish installation success.'})}
}
# Upgrade templates may copy and execute an old uninstaller under TEMP.
# Checking only the main setup executable misses inherited Low helper images.
if($TemporaryDirectory){
 $dir=Get-Item -LiteralPath $TemporaryDirectory -Force
 if(!$dir.PSIsContainer -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Expected an ordinary temporary directory'}
 $sddl=[P6ReleaseLabel]::Read($dir.FullName)
 $rid=8192
 if($sddl -match '\(ML;[^)]*;;;([^;)]+)\)'){
  $sid=$Matches[1]
  switch($sid){'UN'{$rid=0};'LW'{$rid=4096};'ME'{$rid=8192};'HI'{$rid=12288};'SI'{$rid=16384};default{if($sid -match '^S-1-16-(\d+)$'){$rid=[int]$Matches[1]}else{throw 'Unrecognised temporary directory integrity SID'}}}
 }
 $items += [ordered]@{kind='temporary-directory';path=$dir.FullName;mandatoryLabel=$sddl;integrityRid=$rid;normalUserLaunchReady=($rid -ge 8192);reason=$(if($rid -lt 8192){'LOW_TEMP_DIRECTORY: copied upgrade helper executables may inherit Low and lose access to the installation.'}else{'Temporary directory labels permit normal Medium helper launches.'})}
}
$ok=@($items|Where-Object{!$_.normalUserLaunchReady}).Count -eq 0
[ordered]@{schema='p6-release-integrity-check-v1';readOnly=$true;ok=$ok;items=$items}|ConvertTo-Json -Depth 5
if(!$ok){exit 3}
