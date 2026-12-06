<#
.SYNOPSIS
Stop the platform (dev background processes or prod Scheduled Tasks).
A process is signalled only when its PID and start time match what start.ps1 recorded.
.EXAMPLE
scripts\windows\stop.ps1 [-DryRun] [web|worker|api|legacy ...]
#>
[CmdletBinding()]
param(
    [Alias('WhatIf')][switch]$DryRun,
    [Parameter(ValueFromRemainingArguments = $true)][string[]]$Service
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking
Set-DryRun $DryRun.IsPresent

Invoke-Entry {
    if ((Get-AppMode) -eq 'prod') {
        foreach ($s in (Resolve-Services $Service @('legacy', 'worker', 'api') | Where-Object { $_ -ne 'web' })) { Stop-ProdService $s }
        return
    }
    foreach ($s in (Resolve-Services $Service @('web', 'worker', 'api', 'legacy'))) { Stop-TrackedProcess -Name $s }
}
exit $global:LASTEXITCODE
