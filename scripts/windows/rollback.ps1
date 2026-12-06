<#
.SYNOPSIS
Switch production back to an earlier release (code only) and restart.
Database changes are not reverted: if the failed release ran migrations, restore its pre-deploy
backup with restore.ps1.
.EXAMPLE
scripts\windows\rollback.ps1 [-To RELEASE_NAME] [-List] [-Yes] [-DryRun]
#>
[CmdletBinding()]
param(
    [string]$To,
    [switch]$List,
    [switch]$Yes,
    [Alias('WhatIf')][switch]$DryRun
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking
Set-DryRun $DryRun.IsPresent
Set-AssumeYes $Yes.IsPresent
$env:AICLUB_MODE = 'prod'

Invoke-Entry {
    if (-not (Test-Path -LiteralPath (Get-ReleasesDir))) { throw "No releases directory at $(Get-ReleasesDir)" }
    $current = Get-CurrentReleaseName
    $releases = @(Get-ReleaseNames)
    if ($List) {
        foreach ($r in $releases) { if ($r -eq $current) { "* $r" } else { "  $r" } }
        return
    }
    if (-not $To) {
        $i = [array]::IndexOf($releases, $current)
        if ($i -ge 0 -and ($i + 1) -lt $releases.Count) { $To = $releases[$i + 1] }
    }
    if ($To -notmatch '^[0-9]{8}-[0-9]{6}-[0-9a-f]{7,40}$') { throw "No earlier release to roll back to (current: $current)" }
    $target = Join-Path (Get-ReleasesDir) $To
    if (-not (Test-Path -LiteralPath $target)) { throw "Release $To not found" }
    if (-not $DryRun) { Assert-Administrator }
    if (-not (Confirm-Action "Roll back from $current to $To?")) { throw 'Aborted' }
    Import-AppEnv
    foreach ($s in 'legacy', 'worker', 'api') { Stop-ProdService $s }
    Set-CurrentRelease $target
    foreach ($s in 'api', 'worker', 'legacy') { Start-ProdService $s }
    if ($DryRun) { return }
    Start-Sleep -Seconds 3
    $r = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'health.ps1')
    if ($r.Code -ne 0) { throw 'Health check failed after rollback' }
    Write-Ok "Rolled back to $To"
    Write-Warn "If $current applied database migrations, consider restoring its pre-deploy backup (restore.ps1)."
}
exit $global:LASTEXITCODE
