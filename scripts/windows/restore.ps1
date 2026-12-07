<#
.SYNOPSIS
Restore a backup.
  restore.ps1 [-Isolated] BACKUP_DIR     (default) restore into a scratch database, compare row counts
                                          with the manifest, drop the scratch database.
  restore.ps1 -TargetPrimary -IUnderstandThisReplacesData BACKUP_DIR
                                          replace the application database and media (takes a safety
                                          backup first and stops the services).
.DESCRIPTION
Encrypted backups (db.dump.gpg) need the private key: BACKUP_GPG_SECRET_KEY_FILE (exported secret key)
and, if protected, BACKUP_GPG_PASSPHRASE_FILE. Without the key an isolated check verifies checksums and
the packet structure, then exits with status 3 (restore test blocked) instead of claiming success.
The scratch database needs RESTORE_ADMIN_URL (production env) or the isolated test cluster (dev).
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0, Mandatory = $true)][string]$Backup,
    [switch]$Isolated,
    [switch]$TargetPrimary,
    [switch]$IUnderstandThisReplacesData,
    [switch]$Keep,
    [switch]$Yes,
    [Alias('WhatIf')][switch]$DryRun
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking
Set-DryRun $DryRun.IsPresent
Set-AssumeYes $Yes.IsPresent

Invoke-Entry {
    if ($TargetPrimary -and $Isolated) { throw 'Use either -Isolated or -TargetPrimary, not both' }
    $src = (Resolve-Path -LiteralPath $Backup).Path
    if (-not ((Test-Path -LiteralPath (Join-Path $src 'db.dump')) -or (Test-Path -LiteralPath (Join-Path $src 'db.dump.gpg')))) { throw "$src\db.dump(.gpg) not found" }
    Import-AppEnv
    Assert-Tool pg_restore psql

    Write-Log 'Verifying checksums'
    $sumsFile = Join-Path $src 'SHA256SUMS'
    if (-not (Test-Path -LiteralPath $sumsFile)) { throw 'SHA256SUMS is missing; refusing to restore an unverifiable backup' }
    foreach ($line in [IO.File]::ReadAllLines($sumsFile)) {
        if ($line -notmatch '^([0-9a-fA-F]{64})\s+\*?\.?[\\/]?(.+)$') { continue }
        $file = Join-Path $src $Matches[2].Trim()
        if (-not (Test-Path -LiteralPath $file) -or (Get-FileSha256 $file) -ne $Matches[1].ToLowerInvariant()) { throw "Checksum verification failed for $src ($($Matches[2]))" }
    }
    Write-Ok 'Checksums verified'

    $dump = Join-Path $src 'db.dump'
    $mediaArchive = $null
    foreach ($n in 'media.zip', 'media.tar.gz') { if (Test-Path -LiteralPath (Join-Path $src $n)) { $mediaArchive = Join-Path $src $n; break } }
    $workdir = $null
    $scratch = $null
    $adminConn = $null
    try {
        if (Test-Path -LiteralPath (Join-Path $src 'db.dump.gpg')) {
            Assert-Tool gpg
            $encFiles = @(Get-ChildItem -LiteralPath $src -File -Filter '*.gpg')
            $probe = Join-Path ([IO.Path]::GetTempPath()) ('gpg-' + [Guid]::NewGuid().ToString('N'))
            New-Item -ItemType Directory -Force -Path $probe | Out-Null
            try {
                foreach ($f in $encFiles) {
                    $packets = Invoke-Native -File gpg -Arguments @('--homedir', $probe, '--batch', '--list-packets', $f.FullName) -Capture -AllowFail
                    if (-not (@($packets) -join "`n").Contains(':pubkey enc packet:')) { throw "$($f.Name) is not a valid public-key encrypted file" }
                }
            } finally { Remove-PathSafely $probe }
            Write-Ok 'Encrypted files are well-formed'
            $key = Get-EnvValue 'BACKUP_GPG_SECRET_KEY_FILE'
            if (-not $key -or -not (Test-Path -LiteralPath (Resolve-AppPath $key))) {
                Write-Warn 'BLOCKED: this backup is encrypted and BACKUP_GPG_SECRET_KEY_FILE is not available.'
                Write-Warn 'Integrity verified (checksums, packet structure); the restore test itself was not run.'
                Set-ExitCode 3
                return
            }
            $workdir = Join-Path ([IO.Path]::GetTempPath()) ('aiclub-restore-' + [Guid]::NewGuid().ToString('N'))
            New-Item -ItemType Directory -Force -Path $workdir | Out-Null
            Protect-Path -Path $workdir -Full @([Security.Principal.WindowsIdentity]::GetCurrent().Name)
            $gh = Join-Path $workdir 'gnupg'
            New-Item -ItemType Directory -Force -Path $gh | Out-Null
            Invoke-Native -File gpg -Arguments @('--homedir', $gh, '--batch', '--quiet', '--import', (Resolve-AppPath $key)) -Quiet | Out-Null
            $pass = @()
            $pf = Get-EnvValue 'BACKUP_GPG_PASSPHRASE_FILE'
            if ($pf) { $pass = @('--pinentry-mode', 'loopback', '--passphrase-file', (Resolve-AppPath $pf)) }
            foreach ($f in $encFiles) {
                $out = Join-Path $workdir ($f.Name -replace '\.gpg$', '')
                Invoke-Native -File gpg -Arguments (@('--homedir', $gh, '--batch', '--quiet', '--yes') + $pass + @('--output', $out, '--decrypt', $f.FullName)) -Quiet | Out-Null
            }
            $dump = Join-Path $workdir 'db.dump'
            foreach ($n in 'media.zip', 'media.tar.gz') { if (Test-Path -LiteralPath (Join-Path $workdir $n)) { $mediaArchive = Join-Path $workdir $n } }
            Write-Ok 'Decrypted into a private temporary directory'
        }

        if (-not $TargetPrimary) {
            # ---- isolated restore check
            $adminUrl = Get-EnvValue 'RESTORE_ADMIN_URL'
            if (-not $adminUrl -and (Get-AppMode) -ne 'prod') {
                Import-EnvFile (Join-Path (Get-RuntimeDir) 'pg-test\test.env')
                $adminUrl = Get-EnvValue 'TEST_DATABASE_ADMIN_URL'
            }
            if (-not $adminUrl) { throw 'No scratch-database server: set RESTORE_ADMIN_URL (production) or run scripts\windows\test-db.ps1 init (development)' }
            $adminConn = ConvertFrom-DatabaseUrl $adminUrl
            $scratch = 'aiclub_restore_check_' + (Get-Date -Format 'yyyyMMddHHmmss')
            Write-Log "Isolated restore into scratch database $scratch"
            [void](Invoke-PgSql -Conn $adminConn -Database 'postgres' -Sql "CREATE DATABASE $scratch;")
            $scratchConn = [pscustomobject]@{ Host = $adminConn.Host; Port = $adminConn.Port; User = $adminConn.User; Password = $adminConn.Password; Database = $scratch; Query = $null }
            Invoke-Native -File pg_restore -Arguments @('--no-owner', '--no-privileges', '--exit-on-error', '-d', $scratch, $dump) -Env (Get-PgEnv $scratchConn) | Out-Null
            if ($DryRun) { return }
            $actual = @(Invoke-PgSql -Conn $scratchConn -Sql (Get-RowCountSql) | Where-Object { $_ } | ForEach-Object { $_.Trim() } | Sort-Object)
            $countsFile = Join-Path $src 'row-counts.tsv'
            if (Test-Path -LiteralPath $countsFile) {
                $expected = @([IO.File]::ReadAllLines($countsFile) | Where-Object { $_ } | ForEach-Object { $_.Trim() } | Sort-Object)
                $diff = @(Compare-Object -ReferenceObject $expected -DifferenceObject $actual)
                if ($diff.Count -gt 0) {
                    $diff | Select-Object -First 20 | ForEach-Object { Write-Host ("  {0} {1}" -f $_.SideIndicator, $_.InputObject) }
                    throw 'Restored row counts differ from the backup manifest'
                }
                Write-Ok "Row counts match the manifest for $($expected.Count) tables"
            }
            if ($mediaArchive) {
                if ($mediaArchive.EndsWith('.zip')) {
                    Add-Type -AssemblyName System.IO.Compression.FileSystem
                    $za = [IO.Compression.ZipFile]::OpenRead($mediaArchive)
                    try { Write-Ok "Media archive readable ($($za.Entries.Count) entries)" } finally { $za.Dispose() }
                } else {
                    $n = @(Invoke-Tar -Mode list -Archive $mediaArchive -Gzip).Count
                    Write-Ok "Media archive readable ($n entries)"
                }
            }
            if ($Keep) { Write-Warn "Scratch database kept: $scratch" }
            Write-Ok "Isolated restore check PASSED for $src"
            return
        }

        # ---- primary restore
        if (-not $IUnderstandThisReplacesData) { throw 'Refusing: add -IUnderstandThisReplacesData to replace the application database' }
        $dbUrl = Get-EnvValue 'ONLINE_DATABASE_URL'
        if (-not $dbUrl) { $dbUrl = Get-EnvValue 'DATABASE_URL' }  # same choice as the API
        if (-not $dbUrl) { throw 'DATABASE_URL is not configured' }
        $conn = ConvertFrom-DatabaseUrl $dbUrl
        if (-not (Confirm-Action "Replace database '$($conn.Database)' and media with $src?")) { throw 'Aborted' }
        $flags = @{}; if ($DryRun) { $flags['DryRun'] = $true }
        Write-Log 'Taking a safety backup first'
        $r = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'backup.ps1') -Params ($flags + @{ Label = 'pre-restore' })
        if ($r.Code -ne 0) { throw 'Safety backup failed; nothing was changed' }
        Write-Log 'Stopping services'
        $r = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'stop.ps1') -Params $flags
        if ($r.Code -ne 0) { throw 'Could not stop services; nothing was changed' }
        Invoke-Native -File pg_restore -Arguments @('--clean', '--if-exists', '--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction', '-d', $conn.Database, $dump) -Env (Get-PgEnv $conn) | Out-Null
        if ($mediaArchive) {
            $storage = Get-StorageDir
            $parent = Split-Path -Parent $storage
            if (Test-Path -LiteralPath $storage) {
                $aside = "$storage.pre-restore-$(Get-Date -Format 'yyyyMMddHHmmss')"
                if ($DryRun) { Write-Plan "rename $storage -> $aside" } else { [IO.Directory]::Move($storage, $aside) }
            }
            if ($DryRun) { Write-Plan "extract $mediaArchive -> $parent" }
            elseif ($mediaArchive.EndsWith('.zip')) { Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($mediaArchive, $parent) }
            else { Invoke-Tar -Mode extract -Archive $mediaArchive -Directory $parent -Gzip }
        }
        Write-Log 'Applying migrations to bring the restored schema up to this release'
        if ((Get-AppMode) -eq 'prod') {
            $cur = Get-CurrentLink
            Invoke-Native -File (Join-Path $cur 'backend\.venv\Scripts\alembic.exe') -Arguments @('-c', (Join-Path $cur 'backend\alembic.ini'), 'upgrade', 'head') -Env @{ ENV_FILE = (Get-ProdEnvFile) } -WorkingDirectory (Join-Path $cur 'backend') | Out-Null
        } else {
            Invoke-Native -File uv -Arguments @('--directory', (Join-Path (Get-RepoRoot) 'backend'), 'run', 'alembic', 'upgrade', 'head') | Out-Null
        }
        $r = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'start.ps1') -Params $flags
        if ($r.Code -ne 0) { throw 'Restore finished but services did not start cleanly' }
        Write-Ok "Primary restore completed from $src"
    } finally {
        if ($scratch -and -not $Keep -and $adminConn -and -not $DryRun) {
            try { [void](Invoke-PgSql -Conn $adminConn -Database 'postgres' -AllowFail -Sql "DROP DATABASE IF EXISTS $scratch WITH (FORCE);") } catch { Write-Warn "Could not drop scratch database $scratch" }
        }
        if ($workdir) { Remove-PathSafely $workdir }
    }
}
exit $global:LASTEXITCODE
