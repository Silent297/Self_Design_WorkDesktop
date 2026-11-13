param([int]$AppPid, [string]$EvidencePath)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -AssemblyName System.Windows.Forms
$appProcess = Get-Process -Id $AppPid
try {
    $deadline = [DateTime]::UtcNow.AddSeconds(15)
    $navigation = $null
    $calendarName = -join @([char]0x65e5, [char]0x7a0b)
    $newSemesterName = -join @([char]0x65b0, [char]0x5efa, [char]0x5b66, [char]0x671f)
    do {
        $appProcess.Refresh()
        if ($appProcess.MainWindowHandle -ne 0) {
            $window = [System.Windows.Automation.AutomationElement]::FromHandle($appProcess.MainWindowHandle)
            $condition = [System.Windows.Automation.AndCondition]::new(
                [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $calendarName),
                [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button))
            $navigation = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
        }
        if (!$navigation) { Start-Sleep -Milliseconds 100 }
    } until ($navigation -or [DateTime]::UtcNow -ge $deadline)
    if (!$navigation) { throw 'Visible workspace navigation was not found through Windows UI Automation' }
    if ($window.Current.IsOffscreen) { throw 'Workspace window is offscreen' }
    $pattern = $null
    if ($navigation.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        $pattern.Invoke()
    } else {
        $navigation.SetFocus()
        # UI Automation can report the old focus immediately after SetFocus.
        # Wait for the same assertion; do not send Enter until focus is observed.
        $focusDeadline = [DateTime]::UtcNow.AddSeconds(2)
        while (!$navigation.Current.HasKeyboardFocus -and [DateTime]::UtcNow -lt $focusDeadline) {
            Start-Sleep -Milliseconds 50
        }
        if (!$navigation.Current.HasKeyboardFocus) { throw 'Navigation did not receive keyboard focus' }
        [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
    }
    $deadline = [DateTime]::UtcNow.AddSeconds(10)
    do {
        $target = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,
            [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, $newSemesterName))
        if (!$target) { Start-Sleep -Milliseconds 100 }
    } until ($target -or [DateTime]::UtcNow -ge $deadline)
    if (!$target) { throw 'Calendar navigation did not open the semester controls' }
    @{ pass = $true; pid = $AppPid; visible = !$window.Current.IsOffscreen; calendarOpened = $true; title = $appProcess.MainWindowTitle } |
        ConvertTo-Json | Set-Content -LiteralPath $EvidencePath -Encoding UTF8
} catch {
    if ($window) {
        $nodes = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        $details = foreach ($node in $nodes) {
            try { @{ name = $node.Current.Name; type = $node.Current.ControlType.ProgrammaticName; offscreen = $node.Current.IsOffscreen; enabled = $node.Current.IsEnabled; focused = $node.Current.HasKeyboardFocus } } catch { }
        }
        @{ error = $_.Exception.Message; elements = @($details) } | ConvertTo-Json -Depth 5 |
            Set-Content -LiteralPath "$EvidencePath.failure.json" -Encoding UTF8
    }
    throw
} finally {
    $appProcess.Refresh()
    if (!$appProcess.HasExited) { $appProcess.CloseMainWindow() | Out-Null; $appProcess.WaitForExit(5000) | Out-Null }
}
