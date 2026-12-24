param([Parameter(Mandatory=$true)][string]$Executable, [Parameter(Mandatory=$true)][string]$Profile)
# Runs only alongside a disposable installed-app acceptance process. Never send
# keystrokes to the foreground desktop or accept unrelated installer dialogs.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -Namespace Acceptance -Name DialogControl -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern bool PostMessageW(System.IntPtr window, uint message, System.IntPtr button, System.IntPtr data);
'@
$processName = [IO.Path]::GetFileName($Executable).Replace("'", "''")
$deadline = [DateTime]::UtcNow.AddSeconds(45)
while ([DateTime]::UtcNow -lt $deadline) {
  $processes = Get-CimInstance Win32_Process -Filter "Name = '$processName'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.ExecutablePath -eq $Executable -and $_.CommandLine.Contains($Profile) }
  foreach ($process in $processes) {
    $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty, [int]$process.ProcessId)
    $windows = [System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children, $condition)
    foreach ($window in $windows) {
      $name = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty, 'Restore Queue')
      $type = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
      $button = $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.AndCondition]::new($name, $type))
      if ($null -ne $button) {
        $invoke = $null
        if ($button.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invoke)) {
          $invoke.Invoke()
        } elseif ($button.Current.ClassName -eq 'CCCommandLink' -and $button.Current.AutomationId -match '^CommandLink_([0-9]+)$') {
          # Windows 11 can expose task-dialog command links without InvokePattern.
          # Target only this dialog and the ID of the named Restore Queue control.
          $buttonId = [int]$Matches[1]
          $dialog = $button
          while ($null -ne $dialog -and $dialog.Current.ClassName -ne '#32770') {
            $dialog = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($dialog)
          }
          if ($null -eq $dialog) { throw 'The Restore Queue task dialog was not found.' }
          $clickButton = 0x400 + 102 # TDM_CLICK_BUTTON
          if (![Acceptance.DialogControl]::PostMessageW([IntPtr]$dialog.Current.NativeWindowHandle, $clickButton, [IntPtr]$buttonId, [IntPtr]::Zero)) {
            throw 'Could not activate the Restore Queue command link.'
          }
        } elseif ($button.Current.ClassName -eq 'Button' -and $button.Current.NativeWindowHandle -ne 0) {
          # Classic message-box buttons expose a native HWND on older Windows.
          if (![Acceptance.DialogControl]::PostMessageW([IntPtr]$button.Current.NativeWindowHandle, 0xF5, [IntPtr]::Zero, [IntPtr]::Zero)) {
            throw 'Could not activate the Restore Queue button.'
          }
        } else {
          throw "The Restore Queue control cannot be invoked (window=$($window.Current.ClassName), class=$($button.Current.ClassName), id=$($button.Current.AutomationId), handle=$($button.Current.NativeWindowHandle))."
        }
        Write-Output 'Accepted Restore Queue in the isolated acceptance process.'
        exit 0
      }
    }
  }
  Start-Sleep -Milliseconds 100
}
throw 'The expected acceptance-process Restore Queue dialog was not found.'
