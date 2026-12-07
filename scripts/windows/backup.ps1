<#
.SYNOPSIS
Operator backup of the database (pg_dump custom format) and media storage, with row counts,
SHA256 checksums, a manifest and retention pruning. Routine backups are taken from the admin
Backup page; this script is the operator tool and is used for pre-deploy / pre-restore backups.
.DESCRIPTION
Encryption: set BACKUP_GPG_RECIPIENT_FILE to an exported GPG public key. The dump and media archive
are then encrypted (db.dump.gpg, media.zip.gpg) and the plaintext removed. BACKUP_ENCRYPTION=required
makes an unencrypted backup an error.
.EXAMPLE
scripts\windows\backup.ps1 [-Label NAME] [-NoMedia] [-VerifyRestore] [-DryRun]
The backup directory is written as the last pipeline output.
#>
[CmdletBinding()]
param(
    [ValidatePattern('^[a-z0-9-]{1,40}$')][string]$Label = 'manual',
    [switch]$NoMedia,
    [switch]$VerifyRestore,
    [Alias('WhatIf')][switch]$DryRun
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking
Set-DryRun $DryRun.IsPresent

Invoke-Entry {
    Import-AppEnv
    Assert-Tool pg_dump pg_restore psql
    if (-not $NoMedia) { Add-Type -AssemblyName System.IO.Compression.FileSystem }
    $dbUrl = Get-EnvValue 'ONLINE_DATABASE_URL'
    if (-not $dbUrl) { $dbUrl = Get-EnvValue 'DATABASE_URL' }  # same choice as the API
    if (-not $dbUrl) { throw 'DATABASE_URL is not configured' }
    $conn = ConvertFrom-DatabaseUrl $dbUrl
    $recipient = Get-EnvValue 'BACKUP_GPG_RECIPIENT_FILE'
    if ($recipient) {
        Assert-Tool gpg
        $recipient = Resolve-AppPath $recipient
        if (-not (Test-Path -LiteralPath $recipient)) { throw "BACKUP_GPG_RECIPIENT_FILE $recipient is not readable" }
    } elseif ((Get-EnvValue 'BACKUP_ENCRYPTION' 'optional') -eq 'required') {
        throw 'BACKUP_ENCRYPTION=required but BACKUP_GPG_RECIPIENT_FILE is not set'
    }

    $root = Get-BackupDir
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $dest = Join-Path $root "aiclub-$stamp-$Label"
    $svc = if ((Get-AppMode) -eq 'prod') { Get-ServiceAccountName } else { $null }
    $modify = @(); if ($svc) { $modify += $svc }
    if (-not $DryRun) {
        if (-not (Test-Path -LiteralPath $root)) {
            New-Item -ItemType Directory -Force -Path $root | Out-Null
            Protect-Path -Path $root -Full @([Security.Principal.WindowsIdentity]::GetCurrent().Name) -Modify $modify
        }
    }

    $lock = $null
    try {
        if (-not $DryRun) {
            try { $lock = [IO.File]::Open((Join-Path $root '.backup.lock'), 'OpenOrCreate', 'ReadWrite', 'None') }
            catch { throw 'Another backup is running' }
        }
        Write-Log "Backing up database $($conn.Database) -> $dest"
        if (-not $DryRun) { New-Item -ItemType Directory -Force -Path $dest | Out-Null }
        $dump = Join-Path $dest 'db.dump'
        Invoke-Native -File pg_dump -Arguments @('--format=custom', '--compress=6', '--no-owner', '--no-privileges', "--file=$dump") -Env (Get-PgEnv $conn) | Out-Null
        if (-not $DryRun) {
            $listing = Invoke-Native -File pg_restore -Arguments @('--list', $dump) -Capture
            $tables = @($listing | Where-Object { $_ -match 'TABLE DATA' }).Count
            if ($tables -le 0) { throw 'Backup verification failed: dump contains no table data' }
            Write-Ok "Dump verified ($tables tables)"
            [void](Invoke-PgSql -Conn $conn -Sql (Get-RowCountSql) -OutFile (Join-Path $dest 'row-counts.tsv'))
        }

        if (-not $NoMedia) {
            $storage = Get-StorageDir
            if (Test-Path -LiteralPath $storage) {
                Write-Log "Archiving media from $storage"
                if (-not $DryRun) { [IO.Compression.ZipFile]::CreateFromDirectory($storage, (Join-Path $dest 'media.zip'), [IO.Compression.CompressionLevel]::Optimal, $true) }
                else { Write-Plan "zip $storage -> media.zip" }
            } else { Write-Warn "Storage directory $storage not found; media skipped" }
        }

        $encrypted = $false; $fingerprint = ''
        if ($recipient) {
            Write-Log "Encrypting backup files for $(Split-Path -Leaf $recipient)"
            if (-not $DryRun) {
                foreach ($name in 'db.dump', 'media.zip') {
                    $file = Join-Path $dest $name
                    if (-not (Test-Path -LiteralPath $file)) { continue }
                    $gh = Join-Path ([IO.Path]::GetTempPath()) ('gpg-' + [Guid]::NewGuid().ToString('N'))
                    New-Item -ItemType Directory -Force -Path $gh | Out-Null
                    Protect-Path -Path $gh -Full @([Security.Principal.WindowsIdentity]::GetCurrent().Name)
                    try {
                        Invoke-Native -File gpg -Arguments @('--homedir', $gh, '--batch', '--quiet', '--no-tty', '--yes', '--trust-model', 'always', '--recipient-file', $recipient, '--compress-algo', 'none', '--output', "$file.gpg", '--encrypt', $file) | Out-Null
                    } catch { throw "Encryption of $name failed" } finally { Remove-PathSafely $gh }
                    Remove-Item -LiteralPath $file -Force
                }
                $encrypted = $true
                $fpr = Invoke-Native -File gpg -Arguments @('--batch', '--quiet', '--with-colons', '--show-keys', $recipient) -Capture -AllowFail
                $line = @($fpr | Where-Object { $_ -like 'fpr:*' }) | Select-Object -First 1
                if ($line) { $fingerprint = ($line -split ':')[9] }
                Write-Ok ("Encrypted (key {0})" -f $(if ($fingerprint.Length -ge 16) { $fingerprint.Substring($fingerprint.Length - 16) } else { 'unknown' }))
            }
        }

        if (-not $DryRun) {
            $sums = foreach ($f in (Get-ChildItem -LiteralPath $dest -File | Sort-Object Name)) { "{0}  {1}" -f (Get-FileSha256 $f.FullName), $f.Name }
            Set-Utf8File (Join-Path $dest 'SHA256SUMS') (($sums -join "`n") + "`n")
            $alembic = @(Invoke-PgSql -Conn $conn -AllowFail -Sql 'SELECT version_num FROM alembic_version;' | Where-Object { $_ -and $_ -notmatch 'ERROR' }) | Select-Object -First 1
            $gitSha = @(Invoke-Native -File git -Arguments @('-C', (Get-RepoRoot), 'rev-parse', '--short=12', 'HEAD') -Capture -AllowFail -Always | Where-Object { $_ -match '^[0-9a-f]{7,40}$' }) | Select-Object -First 1
            if (-not $gitSha) { $gitSha = if (Get-CurrentReleaseName) { Get-CurrentReleaseName } else { 'unknown' } }
            $manifest = [ordered]@{
                created_at = (Get-Date).ToString('o'); label = $Label; database = $conn.Database
                alembic_version = $(if ($alembic) { $alembic } else { 'none' }); code = $gitSha
                media = (-not $NoMedia); encrypted = $encrypted; encryption_key_fingerprint = $fingerprint; host = $env:COMPUTERNAME
            }
            Set-Utf8File (Join-Path $dest 'manifest.json') ($manifest | ConvertTo-Json -Compress)
            Protect-Path -Path $dest -Full @([Security.Principal.WindowsIdentity]::GetCurrent().Name) -Modify $modify
            $size = (Get-ChildItem -LiteralPath $dest -File -Recurse | Measure-Object Length -Sum).Sum
            Write-Ok ("Backup complete: {0} ({1:N1} MB)" -f $dest, ($size / 1MB))
        }

        if (Test-Path -LiteralPath $root) {
            $retain = [int](Get-EnvValue 'BACKUP_RETAIN_COUNT' '14')
            $old = @(Get-ChildItem -LiteralPath $root -Directory -Filter 'aiclub-*' | Sort-Object Name -Descending | Select-Object -Skip $retain)
            foreach ($d in $old) {
                if ($d.Name -like '*-pre-deploy*' -or $d.Name -like '*-pre-restore*') { continue }
                if ($DryRun) { Write-Plan "prune $($d.Name)" } else { Remove-PathSafely $d.FullName; Write-Log "Pruned $($d.Name)" }
            }
        }
    } finally {
        if ($lock) { $lock.Dispose() }
    }
    if ($VerifyRestore -and -not $DryRun) {
        $r = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'restore.ps1') -Params @{ Isolated = $true } -Positional @($dest)
        if ($r.Code -ne 0) { throw "Isolated restore check did not pass (exit $($r.Code))" }
    }
    return $dest
}
exit $global:LASTEXITCODE
