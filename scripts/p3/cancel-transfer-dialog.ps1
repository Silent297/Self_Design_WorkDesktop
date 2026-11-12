param([int]$AppPid,[string]$Title)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class TransferNative {
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
}
'@
$deadline=(Get-Date).AddSeconds(15)
while((Get-Date) -lt $deadline){
  $conditions=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Title)
  $window=[System.Windows.Automation.AutomationElement]::RootElement.FindFirst([System.Windows.Automation.TreeScope]::Descendants,$conditions)
  if($null -ne $window -and $window.Current.NativeWindowHandle -ne 0 -and $window.Current.ClassName -eq '#32770'){
    $native=[IntPtr]$window.Current.NativeWindowHandle
    $owner=$native
    $owned=$false
    for($i=0;$i -lt 8 -and $owner -ne [IntPtr]::Zero;$i++){
      [uint32]$ownerPid=0
      [void][TransferNative]::GetWindowThreadProcessId($owner,[ref]$ownerPid)
      if($ownerPid -eq $AppPid){$owned=$true;break}
      $owner=[TransferNative]::GetWindow($owner,4)
    }
    if(-not $owned){throw 'Native dialog does not belong to the test application'}
    [void][TransferNative]::PostMessage($native,0x0010,[IntPtr]::Zero,[IntPtr]::Zero)
    Write-Output 'native-owned-dialog-close-posted'
    exit 0
  }
  if($null -ne $window -and $window.Current.ProcessId -eq $AppPid){
    $cancelNames=[System.Windows.Automation.OrCondition]::new(
      [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,'2'),
      [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,'CancelButton'),
      [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,'Cancel'),
      [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,([string][char]0x53d6+[char]0x6d88)))
    $button=$window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.AndCondition]::new($cancelNames,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::Button)))
    if($null -ne $button){
      $pattern=$null
      if($button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){$pattern.Invoke()}
      elseif($button.TryGetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern,[ref]$pattern)){$pattern.DoDefaultAction()}
      else {throw 'Native cancel button has no supported action'}
      Write-Output 'native-cancel-invoked'
      exit 0
    }
  }
  Start-Sleep -Milliseconds 100
}
$owned=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,$AppPid))
foreach($item in $owned){Write-Output ('Owned window: '+$item.Current.Name+' / '+$item.Current.ClassName)}
Write-Error 'Expected native transfer dialog was not found'
exit 1
