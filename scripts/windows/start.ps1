<#
.SYNOPSIS
Start the platform. Dev: API, scheduler worker, legacy Express and Vite as background processes.
Prod: the Scheduled Tasks registered by setup.ps1 -Production.
.EXAMPLE
scripts\windows\start.ps1 [-DryRun] [api|worker|legacy|web ...]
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
    $here = $PSScriptRoot
    if ((Get-AppMode) -eq 'prod') {
        Import-AppEnv
        foreach ($s in (Resolve-Services $Service @('api', 'worker', 'legacy') | Where-Object { $_ -ne 'web' })) { Start-ProdService $s }
        if (-not $DryRun) {
            Start-Sleep -Seconds 3
            $r = Invoke-ScriptFile -Path (Join-Path $here 'health.ps1')
            if ($r.Code -ne 0) { throw 'Health check failed after start' }
        }
        return
    }

    Import-AppEnv
    Assert-Tool uv node npm
    $services = Resolve-Services $Service @('legacy', 'api', 'worker', 'web')
    $api = Get-ApiPort; $legacy = Get-LegacyPort; $web = Get-WebPort
    foreach ($s in $services) {
        switch ($s) {
            'legacy' { Start-BackgroundService -Name legacy -File node -Arguments @('--env-file=.env.development', 'server/index.js') -Env @{ JOBS_OWNER = 'fastapi'; PORT = "$legacy" } }
            'api' { Start-BackgroundService -Name api -File uv -Arguments @('--directory', 'backend', 'run', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', "$api", '--reload', '--reload-dir', 'app') -Env @{ LEGACY_API_UPSTREAM = "http://127.0.0.1:$legacy" } }
            'worker' { Start-BackgroundService -Name worker -File uv -Arguments @('--directory', 'backend', 'run', 'python', '-m', 'app.workers.run') -Env @{ JOBS_OWNER = 'fastapi' } }
            'web' { Start-BackgroundService -Name web -File npm -Arguments @('--prefix', 'frontend', 'run', 'dev', '--', '--port', "$web") -Env @{ VITE_API_ORIGIN = "http://127.0.0.1:$api" } }
        }
    }
    if ($DryRun) { return }
    if ($services -contains 'api') {
        if (Wait-Http "http://127.0.0.1:$api/api/v1/health/ready" 60) { Write-Ok "API ready on http://127.0.0.1:$api" } else { Write-Warn "API not ready yet; see $(Get-LogDir)\api.err.log" }
    }
    if ($services -contains 'web') {
        if (Wait-Http "http://127.0.0.1:$web/" 60) { Write-Ok "Website on http://127.0.0.1:$web" } else { Write-Warn "Vite not ready yet; see $(Get-LogDir)\web.log" }
    }
}
exit $global:LASTEXITCODE
