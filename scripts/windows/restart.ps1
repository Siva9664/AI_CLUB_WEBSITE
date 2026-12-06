<#
.SYNOPSIS
Restart services. In production schedule restarts outside examination windows.
.EXAMPLE
scripts\windows\restart.ps1 [-DryRun] [api|worker|legacy|web ...]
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
    $p = @{}; if ($DryRun) { $p['DryRun'] = $true }
    $names = @($Service | Where-Object { $_ })
    foreach ($step in 'stop', 'start') {
        $r = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot "$step.ps1") -Params $p -Positional $names
        if ($r.Code -ne 0) { throw "$step failed" }
    }
}
exit $global:LASTEXITCODE
