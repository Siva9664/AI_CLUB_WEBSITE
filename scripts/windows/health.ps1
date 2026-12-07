<#
.SYNOPSIS
Health check: API liveness/readiness, website, database, disk and scheduled-job freshness.
Exit status is non-zero when any critical check fails.
.EXAMPLE
scripts\windows\health.ps1 [-Quiet] [-Url BASE] [-SkipCertificateCheck]
#>
[CmdletBinding()]
param(
    [switch]$Quiet,
    [string]$Url,
    [switch]$SkipCertificateCheck
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking

Invoke-Entry {
    Import-AppEnv
    Initialize-Tls -SkipCertificateCheck:$SkipCertificateCheck
    $mode = Get-AppMode
    $base = $Url
    if (-not $base) {
        $scheme = if ((Get-EnvValue 'TLS_CERT_FILE') -and (Get-EnvValue 'TLS_KEY_FILE')) { 'https' } else { 'http' }
        $base = if ($mode -eq 'prod') { Get-EnvValue 'HEALTH_BASE_URL' "${scheme}://localhost:$(Get-ApiPort)" } else { "http://127.0.0.1:$(Get-ApiPort)" }
    }
    $state = @{ failures = 0 }
    $check = {
        param([string]$Name, [bool]$Passed)
        if ($Passed) { if (-not $Quiet) { Write-Ok $Name } } else { Write-Warn "${Name}: FAILED"; $state.failures++ }
    }
    & $check "API liveness  $base/api/v1/health/live" (Test-Http "$base/api/v1/health/live")
    & $check "API readiness $base/api/v1/health/ready" (Test-Http "$base/api/v1/health/ready")
    if ($mode -eq 'prod') {
        & $check "Website served by the API ($base/)" (Test-Http "$base/")
    } elseif (Test-ServiceRunning 'web') {
        & $check 'Website (Vite dev)' (Test-Http "http://127.0.0.1:$(Get-WebPort)/")
    }
    $dbUrl = Get-EnvValue 'ONLINE_DATABASE_URL'
    if (-not $dbUrl) { $dbUrl = Get-EnvValue 'DATABASE_URL' }  # same choice as the API
    if ($dbUrl -and (Find-Tool psql)) {
        $conn = ConvertFrom-DatabaseUrl $dbUrl
        $dbOk = $true
        try { [void](Invoke-PgSql -Conn $conn -Sql 'SELECT 1;') } catch { $dbOk = $false }
        & $check 'Database query' $dbOk
        if ($dbOk) {
            $stale = @(Invoke-PgSql -Conn $conn -AllowFail -Sql "SELECT string_agg(job_key, ',') FROM (SELECT job_key, max(started_at) FILTER (WHERE status='succeeded') AS last_ok FROM job_runs GROUP BY job_key) j WHERE last_ok < NOW() - INTERVAL '26 hours';" | Where-Object { $_ -and $_ -notmatch 'ERROR' })
            if ($stale.Count -gt 0) { Write-Warn ("Jobs without a success in 26h: {0}" -f ($stale -join ',')) } elseif (-not $Quiet) { Write-Ok 'Scheduled jobs fresh' }
        }
    }
    foreach ($dir in @((Get-StorageDir), (Get-BackupDir))) {
        if (-not (Test-Path -LiteralPath $dir)) { continue }
        $drive = New-Object IO.DriveInfo([IO.Path]::GetPathRoot($dir))
        $use = [int][math]::Round(100 * ($drive.TotalSize - $drive.AvailableFreeSpace) / $drive.TotalSize)
        if ($use -ge 90) { Write-Warn "Disk $dir at ${use}%"; $state.failures++ } elseif (-not $Quiet) { Write-Ok "Disk $dir at ${use}%" }
    }
    if ($state.failures -gt 0) { throw "$($state.failures) health check(s) failed" }
    if (-not $Quiet) { Write-Ok 'All health checks passed' }
}
exit $global:LASTEXITCODE
