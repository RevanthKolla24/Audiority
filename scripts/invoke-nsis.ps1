# SPDX-FileCopyrightText: 2026 Revanth Kolla
# SPDX-License-Identifier: LicenseRef-Audiority-1.0
param(
  [Parameter(Mandatory=$true)][string]$Installer,
  [ValidateSet('default','currentuser','allusers')][string]$Scope = 'default',
  [string]$Directory = '',
  [switch]$Update
)
$ErrorActionPreference = 'Stop'
$arguments = '/S'
# Exactly what the in-app updater passes: no pages, then open the app again.
if ($Update) { $arguments = '--updated /S --force-run' }
if ($Scope -ne 'default') { $arguments += ' /' + $Scope }
# NSIS consumes everything after /D= as its destination; it must be last and
# unquoted. No command interpreter is used to execute this argument string.
if ($Directory) {
  if ($Directory -match '["\r\n]') { throw 'Invalid installer test path.' }
  $arguments += ' /D=' + $Directory
}
$process = Start-Process -FilePath $Installer -ArgumentList $arguments -PassThru
if (-not $process.WaitForExit(120000)) {
  & "$env:SystemRoot/System32/taskkill.exe" /PID $process.Id /T /F | Out-Null
  throw 'NSIS acceptance exceeded two minutes.'
}
if ($process.ExitCode -ne 0) { throw "NSIS returned $($process.ExitCode)." }
