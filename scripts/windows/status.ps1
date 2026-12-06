<#
.SYNOPSIS
Show service state and a health summary (read-only).
#>
[CmdletBinding()]
param()
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking

Invoke-Entry {
    $mode = Get-AppMode
    Write-Log "Mode: $mode"
    if ($mode -eq 'prod') {
        Import-AppEnv
        foreach ($s in (Get-TaskNames).Keys) { '  {0,-12} {1}' -f (Get-TaskNames)[$s], (Get-ProdTaskState $s) }
        $pg = @(Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue)
        foreach ($svc in $pg) { '  {0,-12} {1}' -f $svc.Name, $svc.Status }
        '  {0,-12} {1}' -f 'release', $(if (Get-CurrentReleaseName) { Get-CurrentReleaseName } else { 'none' })
    } else {
        Import-AppEnv
        foreach ($s in 'legacy', 'api', 'worker', 'web') {
            $state = if (Test-ServiceRunning $s) { "running (pid $(Get-ServicePid $s))" } else { 'stopped' }
            '  {0,-10} {1}' -f $s, $state
        }
        $data = Join-Path (Get-RuntimeDir) 'pg-test\data'
        if ((Test-Path -LiteralPath $data) -and (Find-Tool pg_ctl)) {
            & (Find-Tool pg_ctl) -D $data status *> $null
            '  {0,-10} {1}' -f 'test-db', $(if ($LASTEXITCODE -eq 0) { 'running (127.0.0.1:5434)' } else { 'stopped' })
        }
    }
    [void](Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'health.ps1') -Params @{ Quiet = $true })
}
exit 0
