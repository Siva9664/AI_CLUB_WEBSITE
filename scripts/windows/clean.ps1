<#
.SYNOPSIS
Remove rebuildable artefacts. Lists what would be removed unless -Yes is given.
Never touches backups, media storage, env files or application databases.
.EXAMPLE
scripts\windows\clean.ps1 [-Yes] [-Deps]   (-Deps also removes node_modules and the backend .venv)
#>
[CmdletBinding()]
param([switch]$Yes, [switch]$Deps)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking

Invoke-Entry {
    $repo = Get-RepoRoot
    $rel = @('frontend\dist', 'frontend\e2e\artifacts', 'frontend\test-results', 'frontend\playwright-report', '.local-runtime\artifacts', 'backend\.pytest_cache', 'backend\.ruff_cache', 'coverage')
    if ($Deps) { $rel += @('node_modules', 'frontend\node_modules', 'backend\.venv') }
    $targets = New-Object System.Collections.ArrayList
    foreach ($r in $rel) { $p = Join-Path $repo $r; if (Test-Path -LiteralPath $p) { [void]$targets.Add($p) } }

    # __pycache__ directories under backend, without descending into the virtual environment.
    $queue = New-Object System.Collections.Queue
    $queue.Enqueue((Join-Path $repo 'backend'))
    while ($queue.Count -gt 0) {
        $d = $queue.Dequeue()
        foreach ($child in @(Get-ChildItem -LiteralPath $d -Directory -Force -ErrorAction SilentlyContinue)) {
            if ($child.Name -in @('.venv', 'node_modules', '.git')) { continue }
            if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
            if ($child.Name -eq '__pycache__') { [void]$targets.Add($child.FullName) } else { $queue.Enqueue($child.FullName) }
        }
    }
    $logs = Get-LogDir
    if (Test-Path -LiteralPath $logs) {
        foreach ($f in @(Get-ChildItem -LiteralPath $logs -File -Filter '*.log' | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) })) { [void]$targets.Add($f.FullName) }
    }

    if ($targets.Count -eq 0) { Write-Ok 'Nothing to clean' }
    else {
        foreach ($t in $targets) { Write-Host "  $t" }
        if ($Yes) {
            foreach ($t in $targets) { Remove-PathSafely $t }
            Write-Ok "Removed $($targets.Count) item(s)"
        } else { Write-Warn 'Dry run: re-run with -Yes to remove these' }
    }
    if ($Yes -and (Test-Path -LiteralPath (Join-Path (Get-RuntimeDir) 'pg-test\test.env')) -and (Find-Tool pg_ctl)) {
        $data = Join-Path (Get-RuntimeDir) 'pg-test\data'
        $running = Invoke-Native -File pg_ctl -Arguments @('-D', $data, 'status') -Quiet -AllowFail
        if ($running -eq 0) {
            $r = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'test-db.ps1') -Positional @('clean-orphans')
            if ($r.Code -ne 0) { Write-Warn 'Could not drop orphaned test databases' }
        }
    } elseif (-not $Yes) { Write-Log 'Orphaned pytest databases are dropped with -Yes' }
}
exit $global:LASTEXITCODE
