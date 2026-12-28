# SPDX-FileCopyrightText: 2026 Revanth Kolla
# SPDX-License-Identifier: LicenseRef-Audiority-1.0
param([Parameter(Mandatory=$true)][string]$Archive, [Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
# Windows PowerShell 5.1 uses .NET Framework, which has no overwrite overload.
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory($Archive, $Destination)
