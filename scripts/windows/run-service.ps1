<#
.SYNOPSIS
Supervisor started by the AIClub-* Scheduled Tasks (not meant to be run by hand).
Loads the production env file, launches one service from the "current" release, records its PID and
start time, restarts it with back-off when it fails, and writes its output to the logs directory.
.EXAMPLE
powershell.exe -NoProfile -ExecutionPolicy Bypass -File run-service.ps1 -Service api
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][ValidateSet('api', 'worker', 'legacy')][string]$Service,
    [string]$EnvFile
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking
$env:AICLUB_MODE = 'prod'

$logDir = Get-ProdLogDir
$runDir = Join-Path (Get-AppRoot) 'run'
New-Item -ItemType Directory -Force -Path $logDir, $runDir | Out-Null
$supLog = Join-Path $logDir "$Service.sup.log"
function Write-SupLog { param([string]$Message) Add-Content -LiteralPath $supLog -Value ("{0} {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message) }

try {
    if (-not $EnvFile) { $EnvFile = Get-ProdEnvFile }
    if (-not (Test-Path -LiteralPath $EnvFile)) { throw "Env file $EnvFile not found" }
    Import-EnvFile $EnvFile
    $env:ENV_FILE = $EnvFile
    $root = Get-RepoRoot
    $backend = Join-Path $root 'backend'
    $python = Join-Path $backend '.venv\Scripts\python.exe'
    $env:PYTHONUNBUFFERED = '1'
    if (-not $env:FRONTEND_DIST) { $env:FRONTEND_DIST = 'frontend/dist' }
    if (-not $env:JOBS_OWNER) { $env:JOBS_OWNER = 'fastapi' }

    switch ($Service) {
        'api' {
            $exe = Join-Path $backend '.venv\Scripts\uvicorn.exe'
            $workers = Get-EnvValue 'API_WORKERS' '4'
            if ($workers -notmatch '^[1-9][0-9]?$') { throw "API_WORKERS must be a number between 1 and 99 (got '$workers')" }
            $arguments = @('app.main:app', '--host', (Get-EnvValue 'API_HOST' '127.0.0.1'), '--port', "$(Get-ApiPort)", '--workers', $workers, '--proxy-headers', '--forwarded-allow-ips', '127.0.0.1', '--no-server-header')
            $cert = Get-EnvValue 'TLS_CERT_FILE'; $key = Get-EnvValue 'TLS_KEY_FILE'
            if ($cert -or $key) {
                if (-not ($cert -and $key)) { throw 'Set both TLS_CERT_FILE and TLS_KEY_FILE, or neither' }
                $certPath = Resolve-AppPath $cert; $keyPath = Resolve-AppPath $key
                foreach ($f in $certPath, $keyPath) { if (-not (Test-Path -LiteralPath $f)) { throw "TLS file $f not found" } }
                $arguments += @('--ssl-certfile', $certPath, '--ssl-keyfile', $keyPath)
            }
            if (-not (Test-Path -LiteralPath (Resolve-AppPath $env:FRONTEND_DIST -Root $root))) { Write-SupLog "WARNING: FRONTEND_DIST $($env:FRONTEND_DIST) does not exist; the website will not be served" }
            $cwd = $backend
        }
        'worker' { $exe = $python; $arguments = @('-m', 'app.workers.run'); $cwd = $backend }
        'legacy' {
            $exe = Find-Tool node
            $arguments = @('server/index.js'); $cwd = $root
            $env:NODE_ENV = 'production'
            if (-not $env:HOST) { $env:HOST = '127.0.0.1' }
        }
    }
    if (-not $exe -or -not (Test-Path -LiteralPath $exe)) { throw "Executable for $Service not found ($exe). Run deploy.ps1 first." }

    $delay = 5
    while ($true) {
        $out = Join-Path $logDir "$Service.log"; $err = Join-Path $logDir "$Service.err.log"
        Move-LogAside $out; Move-LogAside $err
        $started = Get-Date
        Write-SupLog "starting $Service"
        $p = Start-Process -FilePath $exe -ArgumentList (ConvertTo-ArgString $arguments) -WorkingDirectory $cwd -PassThru -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err
        Write-PidRecord -Name $Service -ProcessId $p.Id -StartTime $p.StartTime.ToUniversalTime().ToString('o') -Command ((Split-Path -Leaf $exe) + ' ' + ($arguments -join ' ')) -Dir $runDir
        $p.WaitForExit()
        $code = $p.ExitCode
        Remove-Item -LiteralPath (Join-Path $runDir "$Service.json") -Force -ErrorAction SilentlyContinue
        Write-SupLog "$Service exited with code $code"
        if ($code -eq 0) { exit 0 }
        if (((Get-Date) - $started).TotalSeconds -gt 60) { $delay = 5 } else { $delay = [math]::Min($delay * 2, 60) }
        Start-Sleep -Seconds $delay
    }
} catch {
    try { Write-SupLog ("FATAL " + $_.Exception.Message) } catch { Write-Verbose 'could not write supervisor log' }
    exit 1
}
