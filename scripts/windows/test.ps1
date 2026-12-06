<#
.SYNOPSIS
Run every quality gate (same gates as scripts/test.sh).
.PARAMETER All    everything: build, audits, slow tests and browser e2e
.PARAMETER Quick  skip the production build and dependency audits
.PARAMETER E2e    also run Playwright browser tests (needs browsers installed)
.PARAMETER Slow   include slow tests
#>
[CmdletBinding()]
param([switch]$All, [switch]$Quick, [switch]$E2e, [switch]$Slow)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking

Invoke-Entry {
    if ($All) { $E2e = $true; $Slow = $true }
    Assert-Tool node npm npx uv
    Set-Location -LiteralPath (Get-RepoRoot)
    $results = New-Object System.Collections.ArrayList
    $gate = {
        param([string]$Name, [scriptblock]$Run)
        Write-Log "> $Name"
        $ok = $true
        try { & $Run } catch { Write-Warn $_.Exception.Message; $ok = $false }
        [void]$results.Add([pscustomobject]@{ Name = $Name; Passed = $ok })
    }
    $testDb = Join-Path $PSScriptRoot 'test-db.ps1'
    $r = Invoke-ScriptFile -Path $testDb -Positional @('start')
    if ($r.Code -ne 0) { throw 'Could not start the isolated test database (run scripts\windows\test-db.ps1 init)' }

    & $gate 'Node lint (legacy server + tests)' { Invoke-Native -File npx -Arguments @('--no-install', 'oxlint', '--deny-warnings', 'server', 'shared', 'test') }
    & $gate 'Frontend lint' { Invoke-Native -File npm -Arguments @('--prefix', 'frontend', 'run', 'lint') }
    & $gate 'Backend lint (ruff)' { Invoke-Native -File uv -Arguments @('--directory', 'backend', 'run', 'ruff', 'check', 'app', 'tests', 'alembic') }
    $pytest = @('--directory', 'backend', 'run', 'pytest', '-q')
    if (-not $Slow) { $pytest += @('-m', 'not slow') }
    & $gate 'Backend tests (pytest, native PostgreSQL)' { Invoke-Native -File uv -Arguments $pytest }
    & $gate 'Frontend unit tests (vitest)' { Invoke-Native -File npm -Arguments @('--prefix', 'frontend', 'test') }
    & $gate 'Legacy Node tests' { Invoke-Native -File npm -Arguments @('test') }
    if (-not $Quick) {
        & $gate 'Frontend production build' { Invoke-Native -File npm -Arguments @('--prefix', 'frontend', 'run', 'build') }
        & $gate 'npm audit (frontend)' { Invoke-Native -File npm -Arguments @('--prefix', 'frontend', 'audit', '--audit-level=low') }
        & $gate 'npm audit (legacy server, production deps)' { Invoke-Native -File npm -Arguments @('audit', '--omit=dev', '--audit-level=high') }
    }
    if ($E2e) { & $gate 'Browser e2e (Playwright)' { Invoke-Native -File npm -Arguments @('--prefix', 'frontend', 'run', 'e2e') } }

    Write-Host ''
    $failed = 0
    foreach ($x in $results) {
        if ($x.Passed) { Write-Host ("PASS  {0}" -f $x.Name) -ForegroundColor Green }
        else { Write-Host ("FAIL  {0}" -f $x.Name) -ForegroundColor Red; $failed++ }
    }
    if ($failed -gt 0) { throw "$failed gate(s) failed" }
    Write-Ok 'All gates passed'
}
exit $global:LASTEXITCODE
