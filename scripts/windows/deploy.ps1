<#
.SYNOPSIS
Production deployment (run on the server, from the repository checkout, in an elevated shell).
Without -Execute -ConfirmProduction this only prints the plan (dry run).
.DESCRIPTION
Steps: verify the ref is on origin/main, build the release artifact, pre-deploy backup, unpack into
releases\<stamp>-<sha>, uv sync --locked, alembic upgrade head, switch the "current" junction, restart
the Scheduled Tasks, health check, automatic code rollback on failure, prune old releases.
.EXAMPLE
scripts\windows\deploy.ps1 [-Ref origin/main]
scripts\windows\deploy.ps1 -Ref origin/main -Execute -ConfirmProduction
#>
[CmdletBinding()]
param(
    [string]$Ref = 'origin/main',
    [switch]$Execute,
    [switch]$ConfirmProduction,
    [Alias('WhatIf')][switch]$DryRun
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking
$env:AICLUB_MODE = 'prod'
$plan = $DryRun.IsPresent -or -not ($Execute -and $ConfirmProduction)
Set-DryRun $plan

Invoke-Entry {
    if ($plan) { Write-Warn 'DRY RUN - nothing will change. Add -Execute -ConfirmProduction to deploy.' }
    $appRoot = Get-AppRoot; $releases = Get-ReleasesDir; $envFile = Get-ProdEnvFile
    if (-not (Test-Path -LiteralPath $envFile) -or -not (Test-Path -LiteralPath $releases)) {
        if (-not $plan) { throw "Production layout not found ($envFile, $releases); run scripts\windows\setup.ps1 -Production first" }
        Write-Warn 'Production layout not found on this machine; showing the plan only'
    }
    if (-not $plan) { Assert-Administrator }
    Assert-Tool git uv npm node tar
    $repo = Get-RepoRoot
    Set-Location -LiteralPath $repo
    Invoke-Native -File git -Arguments @('fetch', '--quiet', 'origin', 'main') | Out-Null
    $sha = (Invoke-Native -File git -Arguments @('rev-parse', "$Ref^{commit}") -Capture -Always)[0]
    $anc = Invoke-Native -File git -Arguments @('merge-base', '--is-ancestor', $sha, 'origin/main') -Quiet -AllowFail -Always
    if ($anc -ne 0) { throw "$Ref ($($sha.Substring(0, 12))) is not on origin/main; only main is deployable" }
    $release = "{0}-{1}" -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $sha.Substring(0, 12)
    $target = Join-Path $releases $release
    $previous = Get-CurrentReleaseName
    Write-Log ("Deploying {0} as {1} (previous: {2})" -f $sha.Substring(0, 12), $release, $(if ($previous) { $previous } else { 'none' }))

    $flags = @{}; if ($plan) { $flags['DryRun'] = $true }
    $build = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'build.ps1') -Params ($flags + @{ Ref = $sha })
    if ($build.Code -ne 0) { if ($plan) { Write-Warn 'Build step would fail on this machine (see above)' } else { throw 'Build failed' } }
    $artifact = @($build.Output | Where-Object { $_ -is [string] }) | Select-Object -Last 1
    if (-not $artifact) { $artifact = '<artifact>' }

    $bk = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'backup.ps1') -Params ($flags + @{ Label = 'pre-deploy' })
    if ($bk.Code -ne 0) { if ($plan) { Write-Warn 'Backup step would fail on this machine (see above)' } else { throw 'Pre-deploy backup failed; nothing was deployed' } }

    if ($plan) { Write-Plan "mkdir $target; extract $artifact" }
    else { New-Item -ItemType Directory -Force -Path $target | Out-Null; Invoke-Tar -Mode extract -Archive $artifact -Directory $target -Gzip }
    $uvEnv = @{ UV_PROJECT_ENVIRONMENT = (Join-Path $target 'backend\.venv'); UV_PYTHON_INSTALL_DIR = (Join-Path $appRoot 'python'); UV_LINK_MODE = 'copy' }
    Invoke-Native -File uv -Arguments @('--directory', (Join-Path $target 'backend'), 'sync', '--locked', '--no-dev') -Env $uvEnv | Out-Null
    # Legacy Express (temporary until API parity) needs its production dependencies.
    Invoke-Native -File npm -Arguments @('--prefix', $target, 'ci', '--omit=dev', '--no-audit', '--no-fund') | Out-Null
    Import-AppEnv
    Invoke-Native -File (Join-Path $target 'backend\.venv\Scripts\alembic.exe') -Arguments @('-c', (Join-Path $target 'backend\alembic.ini'), 'upgrade', 'head') -Env @{ ENV_FILE = $envFile } -WorkingDirectory (Join-Path $target 'backend') | Out-Null

    foreach ($s in 'legacy', 'worker', 'api') { Stop-ProdService $s }
    Set-CurrentRelease $target
    foreach ($s in 'api', 'worker', 'legacy') { Start-ProdService $s }
    if ($plan) { Write-Ok 'Plan complete (dry run)'; return }

    $healthy = $false
    for ($i = 0; $i -lt 12 -and -not $healthy; $i++) {
        Start-Sleep -Seconds 5
        $h = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'health.ps1') -Params @{ Quiet = $true }
        $healthy = ($h.Code -eq 0)
    }
    if (-not $healthy) {
        Write-Warn "Health check failed - rolling back code to $previous"
        if ($previous) {
            foreach ($s in 'legacy', 'worker', 'api') { Stop-ProdService $s }
            Set-CurrentRelease (Join-Path $releases $previous)
            foreach ($s in 'api', 'worker', 'legacy') { Start-ProdService $s }
        }
        throw "Deployment of $($sha.Substring(0, 12)) failed and was rolled back. Database migrations were NOT reverted; see docs/WINDOWS_DEPLOYMENT.md."
    }
    $keep = [int](Get-EnvValue 'RELEASES_TO_KEEP' '5')
    $current = Get-CurrentReleaseName
    foreach ($old in @(Get-ReleaseNames | Select-Object -Skip $keep)) {
        if ($old -ne $current) { Remove-PathSafely (Join-Path $releases $old) }
    }
    Write-Ok "Deployed $($sha.Substring(0, 12)) ($release)"
}
exit $global:LASTEXITCODE
