<#
.SYNOPSIS
Isolated native PostgreSQL cluster for tests (never the application database).
.EXAMPLE
scripts\windows\test-db.ps1 init|start|stop|status|clean-orphans
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)][ValidateSet('init', 'start', 'stop', 'status', 'clean-orphans')][string]$Action = 'status',
    [Alias('WhatIf')][switch]$DryRun
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking
Set-DryRun $DryRun.IsPresent

Invoke-Entry {
    Assert-Tool initdb pg_ctl psql
    $dir = Join-Path (Get-RuntimeDir) 'pg-test'
    $data = Join-Path $dir 'data'
    $port = [int](Get-EnvValue 'TEST_PG_PORT' '5434')

    function Test-Cluster {
        $c = Invoke-Native -File pg_ctl -Arguments @('-D', $data, 'status') -Quiet -AllowFail
        return ($c -eq 0)
    }
    function Start-Cluster {
        if (-not (Test-Path -LiteralPath $data)) { throw 'Run scripts\windows\test-db.ps1 init first' }
        if (Test-Cluster) { Write-Ok 'Test cluster running'; return }
        if ($DryRun) { Write-Plan 'pg_ctl start'; return }
        # The server inherits pg_ctl's handles, so it is launched without any output pipe.
        $argText = ConvertTo-ArgString @('-D', $data, '-l', (Join-Path $dir 'server.log'), '-w', 'start')
        $p = Start-Process -FilePath (Find-Tool pg_ctl) -ArgumentList $argText -WindowStyle Hidden -PassThru
        $p.WaitForExit()
        if ($p.ExitCode -ne 0) { throw "pg_ctl start failed (see $(Join-Path $dir 'server.log'))" }
        Write-Ok "Test cluster started on $port"
    }

    switch ($Action) {
        'init' {
            if (Test-Path -LiteralPath $data) { Write-Ok "Test cluster already initialised ($data)"; return }
            New-Item -ItemType Directory -Force -Path $dir | Out-Null
            $superPw = New-RandomHex 16
            $pwFile = Join-Path $dir '.superpw'
            Set-Utf8File $pwFile $superPw
            Protect-Path -Path $pwFile -Full @([Security.Principal.WindowsIdentity]::GetCurrent().Name)
            Invoke-Native -File initdb -Arguments @('-D', $data, '-U', 'aiclub_test_super', "--pwfile=$pwFile", '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C') -Quiet | Out-Null
            $conf = "`r`nlisten_addresses = '127.0.0.1'`r`nport = $port`r`nmax_connections = 300`r`nshared_buffers = 256MB`r`ntimezone = 'UTC'`r`n"
            [IO.File]::AppendAllText((Join-Path $data 'postgresql.conf'), $conf)
            Start-Cluster
            $tpw = New-RandomHex 16
            $conn = [pscustomobject]@{ Host = '127.0.0.1'; Port = "$port"; User = 'aiclub_test_super'; Password = $superPw; Database = 'postgres'; Query = $null }
            [void](Invoke-PgSql -Conn $conn -Sql "CREATE ROLE aiclub_test LOGIN PASSWORD '$tpw' NOSUPERUSER CREATEDB NOCREATEROLE NOREPLICATION;`nCREATE DATABASE aiclub_test OWNER aiclub_test;")
            $envText = "TEST_DATABASE_URL=postgresql://aiclub_test:$tpw@127.0.0.1:$port/aiclub_test`nTEST_DATABASE_ADMIN_URL=postgresql://aiclub_test:$tpw@127.0.0.1:$port/postgres`n"
            $testEnv = Join-Path $dir 'test.env'
            Set-Utf8File $testEnv $envText
            Protect-Path -Path $testEnv -Full @([Security.Principal.WindowsIdentity]::GetCurrent().Name)
            Write-Ok "Test cluster ready on 127.0.0.1:$port (credentials in $testEnv)"
        }
        'start' { Start-Cluster }
        'stop' {
            if (Test-Path -LiteralPath $data) {
                if (Invoke-Native -File pg_ctl -Arguments @('-D', $data, '-m', 'fast', '-w', 'stop') -Quiet -AllowFail) { Write-Warn 'Test cluster did not stop cleanly' } else { Write-Ok 'Test cluster stopped' }
            }
        }
        'status' {
            if (-not (Test-Path -LiteralPath $data)) { 'not initialised'; return }
            Invoke-Native -File pg_ctl -Arguments @('-D', $data, 'status') -AllowFail | Out-Null
        }
        'clean-orphans' {
            Import-EnvFile (Join-Path $dir 'test.env')
            $adminUrl = Get-EnvValue 'TEST_DATABASE_ADMIN_URL'
            if (-not $adminUrl) { throw 'Run scripts\windows\test-db.ps1 init first' }
            $conn = ConvertFrom-DatabaseUrl $adminUrl
            $dbs = @(Invoke-PgSql -Conn $conn -Sql "SELECT datname FROM pg_database WHERE datname LIKE 'aiclub_pytest_%';")
            foreach ($db in $dbs) {
                if ($db -notmatch '^aiclub_pytest_(\d+)_') { continue }
                if (Get-Process -Id ([int]$Matches[1]) -ErrorAction SilentlyContinue) { Write-Log "skip $db (pytest pid $($Matches[1]) running)"; continue }
                # No FORCE: a database with live connections is left alone.
                $r = Invoke-PgSql -Conn $conn -AllowFail -Sql "DROP DATABASE IF EXISTS `"$db`";"
                if (@($r | Where-Object { $_ -match 'ERROR' }).Count -gt 0) { Write-Warn "kept $db (in use)" } else { Write-Ok "dropped $db" }
            }
        }
    }
}
exit $global:LASTEXITCODE
