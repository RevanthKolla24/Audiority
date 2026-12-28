# SPDX-FileCopyrightText: 2026 Revanth Kolla
# SPDX-License-Identifier: LicenseRef-Audiority-1.0
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$entries = @()
foreach ($scope in @('HKCU','HKLM')) {
  foreach ($base in @('Software/Microsoft/Windows/CurrentVersion/Uninstall', 'Software/WOW6432Node/Microsoft/Windows/CurrentVersion/Uninstall')) {
    $entries += @(Get-ItemProperty "$($scope):/$base/*" -ErrorAction SilentlyContinue |
      Where-Object { $_.DisplayName -eq 'Audiority' -or $_.DisplayName -eq "Audiority $($_.DisplayVersion)" } |
      ForEach-Object {
        # NSIS can store the directory under the application key instead of the uninstall entry.
        $location = $_.InstallLocation
        if (-not $location) {
          $software = $base -replace '/Microsoft/.*$', ''
          $location = (Get-ItemProperty -LiteralPath "$($scope):/$software/$($_.PSChildName)" -ErrorAction SilentlyContinue).InstallLocation
        }
        [PSCustomObject]@{ scope = $scope; InstallLocation = $location; DisplayVersion = $_.DisplayVersion }
      })
  }
}
ConvertTo-Json -InputObject @($entries) -Compress
