# Shared helpers for the SIET AI Club Windows management scripts.
# PowerShell 5.1 and 7 compatible. Keep this file ASCII-only.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:RepoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..'))
$script:RuntimeDir = Join-Path $script:RepoRoot '.local-runtime'
$script:RunDir = Join-Path $script:RuntimeDir 'run'
$script:LogDir = Join-Path $script:RuntimeDir 'logs'

$programData = if ($env:ProgramData) { $env:ProgramData } else { 'C:\ProgramData' }
$script:AppRoot = if ($env:AICLUB_APP_ROOT) { $env:AICLUB_APP_ROOT } else { Join-Path $programData 'AIClub' }
$script:ReleasesDir = Join-Path $script:AppRoot 'releases'
$script:CurrentLink = Join-Path $script:AppRoot 'current'
$script:ProdEnvFile = if ($env:AICLUB_ENV_FILE) { $env:AICLUB_ENV_FILE } else { Join-Path $programData 'AIClub\production.env' }
$script:ServiceUser = if ($env:AICLUB_SERVICE_USER) { $env:AICLUB_SERVICE_USER } else { 'aiclubsvc' }
$script:TaskNames = [ordered]@{ api = 'AIClub-API'; worker = 'AIClub-Worker' }
# Task of the retired Express service; setup and deploy remove it when an older installation still has it.
$script:RetiredTaskNames = @('AIClub-Legacy')
$script:DryRun = $false
$script:AssumeYes = $false
$script:ExitCode = 0

# ---------------------------------------------------------------- output
function Write-Log  { param([string]$Message) Write-Host ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $Message) -ForegroundColor Cyan }
function Write-Ok   { param([string]$Message) Write-Host ("OK  {0}" -f $Message) -ForegroundColor Green }
function Write-Warn { param([string]$Message) Write-Host ("!   {0}" -f $Message) -ForegroundColor Yellow }
function Write-Plan { param([string]$Message) Write-Host ("[dry-run] {0}" -f $Message) -ForegroundColor DarkGray }

function Set-DryRun { param([bool]$Value) $script:DryRun = $Value }
function Test-DryRun { return $script:DryRun }
function Set-AssumeYes { param([bool]$Value) $script:AssumeYes = $Value }

# Runs a script body; any exception becomes a message plus a non-zero exit code.
# Usage in a script:  Invoke-Entry { ... }; exit $global:LASTEXITCODE
function Invoke-Entry {
    param([Parameter(Mandatory)][scriptblock]$Body)
    $script:ExitCode = 0
    try {
        & $Body
        $global:LASTEXITCODE = $script:ExitCode
    } catch {
        $msg = $_.Exception.Message
        Write-Host ("ERROR {0}" -f $msg) -ForegroundColor Red
        if ($env:AICLUB_DEBUG) { Write-Host $_.ScriptStackTrace -ForegroundColor DarkGray }
        $global:LASTEXITCODE = 1
    }
}

# Runs another script of this suite and restores this module's dry-run/yes state afterwards.
# Returns an object with Code and Output (pipeline output of the child).
function Invoke-ScriptFile {
    param([Parameter(Mandatory)][string]$Path, [hashtable]$Params = @{}, [string[]]$Positional = @())
    $savedDry = $script:DryRun; $savedYes = $script:AssumeYes; $savedExit = $script:ExitCode
    try {
        $out = & $Path @Params @Positional
        $code = $global:LASTEXITCODE
    } finally {
        $script:DryRun = $savedDry; $script:AssumeYes = $savedYes; $script:ExitCode = $savedExit
    }
    return [pscustomobject]@{ Code = $code; Output = @($out) }
}

function Set-ExitCode { param([int]$Code) $script:ExitCode = $Code }

function Confirm-Action {
    param([Parameter(Mandatory)][string]$Prompt)
    if ($script:AssumeYes) { return $true }
    if (-not [Environment]::UserInteractive -or $null -eq $Host.UI.RawUI) { throw "Confirmation required for: $Prompt (re-run with -Yes)" }
    $reply = Read-Host "$Prompt [y/N]"
    return ($reply -match '^[Yy]$')
}

function Assert-Administrator {
    $id = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($id)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'This action needs an elevated PowerShell (Run as administrator).'
    }
}

# ---------------------------------------------------------------- paths and env
function Get-RepoRoot   { return $script:RepoRoot }
function Get-RuntimeDir { return $script:RuntimeDir }
function Get-RunDir     { return $script:RunDir }
function Get-LogDir     { return $script:LogDir }
function Get-AppRoot    { return $script:AppRoot }
function Get-ReleasesDir { return $script:ReleasesDir }
function Get-CurrentLink { return $script:CurrentLink }
function Get-ProdEnvFile { return $script:ProdEnvFile }
function Get-ServiceUser { return $script:ServiceUser }
function Get-TaskNames   { return $script:TaskNames }

function Get-AppMode {
    if ($env:AICLUB_MODE) { return $env:AICLUB_MODE }
    if ((Test-Path -LiteralPath $script:CurrentLink) -and (Test-Path -LiteralPath $script:ProdEnvFile)) { return 'prod' }
    return 'dev'
}

# Relative paths in env files are relative to the repository (or release) root.
function Resolve-AppPath {
    param([Parameter(Mandatory)][string]$Path, [string]$Root = $script:RepoRoot)
    $p = $Path.Trim()
    if ([IO.Path]::IsPathRooted($p)) { return [IO.Path]::GetFullPath($p) }
    return [IO.Path]::GetFullPath((Join-Path $Root $p))
}

# Parses KEY=VALUE lines without executing anything. Existing process variables win.
function Import-EnvFile {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return }
    foreach ($line in [IO.File]::ReadAllLines($Path)) {
        if ($line -match '^\s*(#|$)') { continue }
        if ($line -notmatch '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { continue }
        $key = $Matches[1]; $value = $Matches[2].TrimEnd("`r")
        if ($value -match '^"(.*)"$' -or $value -match "^'(.*)'$") { $value = $Matches[1] }
        if (-not [Environment]::GetEnvironmentVariable($key, 'Process')) {
            [Environment]::SetEnvironmentVariable($key, $value, 'Process')
        }
    }
}

function Import-AppEnv {
    if ((Get-AppMode) -eq 'prod') {
        Import-EnvFile $script:ProdEnvFile
        $env:ENV_FILE = $script:ProdEnvFile
    } else {
        Import-EnvFile (Join-Path $script:RepoRoot '.env.development')
    }
}

function Get-EnvValue {
    param([Parameter(Mandatory)][string]$Name, [string]$Default = '')
    $v = [Environment]::GetEnvironmentVariable($Name, 'Process')
    if ([string]::IsNullOrEmpty($v)) { return $Default }
    return $v
}

function Get-ApiPort    { return [int](Get-EnvValue 'API_PORT' '8000') }
function Get-WebPort    { return [int](Get-EnvValue 'VITE_WEB_PORT' '5174') }

function Get-BackupDir {
    if ((Get-AppMode) -eq 'prod') { return Resolve-AppPath (Get-EnvValue 'BACKUP_DIRECTORY' (Join-Path $script:AppRoot 'backups')) }
    $home1 = if ($env:USERPROFILE) { $env:USERPROFILE } else { $script:RepoRoot }
    return Resolve-AppPath (Get-EnvValue 'BACKUP_DIRECTORY' (Join-Path $home1 'aiclub-backups'))
}

function Get-StorageDir {
    $v = Get-EnvValue 'STORAGE_ROOT'
    if ($v) { return Resolve-AppPath $v }
    if ((Get-AppMode) -eq 'prod') { return Join-Path $script:AppRoot 'storage' }
    return Join-Path $script:RepoRoot 'server\uploads'
}

function Get-ProdLogDir { return Join-Path $script:AppRoot 'logs' }

function Hide-UrlSecret { param([string]$Url) return ($Url -replace '://[^@/]*@', '://***@') }

function Set-Utf8File {
    param([Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][string]$Content)
    [IO.File]::WriteAllText($Path, $Content, (New-Object Text.UTF8Encoding($false)))
}

# ---------------------------------------------------------------- native commands
function ConvertTo-ArgString {
    param([string[]]$Arguments)
    $parts = foreach ($a in $Arguments) {
        if ($null -eq $a -or $a -eq '') { '""' }
        elseif ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' }
        else { $a }
    }
    return ($parts -join ' ')
}

# PG_BIN_DIR from the process environment, else from the env files (read before they are imported).
function Get-PgBinDir {
    if ($env:PG_BIN_DIR) { return $env:PG_BIN_DIR }
    foreach ($file in @((Join-Path $script:RepoRoot '.env.development'), $script:ProdEnvFile)) {
        if (-not (Test-Path -LiteralPath $file)) { continue }
        foreach ($line in [IO.File]::ReadAllLines($file)) {
            if ($line -match '^\s*PG_BIN_DIR=(.+)$') { return $Matches[1].Trim().Trim('"').Trim("'") }
        }
    }
    return $null
}

# Resolves a tool to a real executable (.exe/.cmd), never a .ps1 shim that execution policy may block.
function Find-Tool {
    param([Parameter(Mandatory)][string]$Name)
    if ([IO.Path]::IsPathRooted($Name) -and (Test-Path -LiteralPath $Name)) { return $Name }
    if ($Name -in @('psql', 'pg_dump', 'pg_restore', 'initdb', 'pg_ctl') -and (Get-PgBinDir)) {
        $cand = Join-Path (Get-PgBinDir) "$Name.exe"
        if (Test-Path -LiteralPath $cand) { return $cand }
    }
    $cmd = Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { return $cmd.Source }
    if ($Name -in @('psql', 'pg_dump', 'pg_restore', 'initdb', 'pg_ctl')) {
        foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
            if (-not $base) { continue }
            $root = Join-Path $base 'PostgreSQL'
            if (-not (Test-Path -LiteralPath $root)) { continue }
            $dirs = Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
                Where-Object { $_.Name -match '^\d+$' } | Sort-Object { [int]$_.Name } -Descending
            foreach ($d in $dirs) {
                $cand = Join-Path $d.FullName "bin\$Name.exe"
                if (Test-Path -LiteralPath $cand) { return $cand }
            }
        }
    }
    return $null
}

function Assert-Tool {
    param([Parameter(Mandatory)][string[]]$Name)
    $missing = @($Name | Where-Object { -not (Find-Tool $_) })
    if ($missing.Count -gt 0) { throw ("Missing required commands: {0}. Install them or set PG_BIN_DIR for PostgreSQL tools (docs/WINDOWS_DEPLOYMENT.md)." -f ($missing -join ', ')) }
}

# Runs a native command with optional temporary environment variables.
#   -Capture  returns stdout lines instead of printing them.
#   -AllowFail returns the exit code without throwing (only with no -Capture).
#   -InputText is sent on stdin (used for SQL, so passwords and quotes never touch the command line).
function Invoke-Native {
    param(
        [Parameter(Mandatory)][string]$File,
        [string[]]$Arguments = @(),
        [hashtable]$Env = @{},
        [string]$WorkingDirectory,
        [string]$InputText,
        [switch]$Capture,
        [switch]$AllowFail,
        [switch]$Quiet,
        [switch]$Always
    )
    $exe = Find-Tool $File
    if (-not $exe) { throw "Command not found: $File" }
    if ($script:DryRun -and -not $Always) {
        Write-Plan ("{0} {1}" -f $File, (Hide-UrlSecret (ConvertTo-ArgString $Arguments)))
        if ($Capture) { return @() }
        return
    }
    $saved = @{}
    foreach ($k in $Env.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, [string]$Env[$k], 'Process') }
    $pushed = $false
    $prevPref = $ErrorActionPreference
    try {
        if ($WorkingDirectory) { Push-Location -LiteralPath $WorkingDirectory; $pushed = $true }
        $ErrorActionPreference = 'Continue'
        if ($PSBoundParameters.ContainsKey('InputText')) {
            if ($Capture) { $out = $InputText | & $exe @Arguments 2>&1 }
            elseif ($Quiet) { $InputText | & $exe @Arguments *> $null }
            else { $InputText | & $exe @Arguments | Out-Host }
        } else {
            if ($Capture) { $out = & $exe @Arguments 2>&1 }
            elseif ($Quiet) { & $exe @Arguments *> $null }
            else { & $exe @Arguments | Out-Host }
        }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevPref
        if ($pushed) { Pop-Location }
        foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') }
    }
    if ($Capture) {
        if ($code -ne 0 -and -not $AllowFail) { throw ("{0} failed with exit code {1}" -f $File, $code) }
        return @($out | ForEach-Object { "$_" })
    }
    if ($code -ne 0 -and -not $AllowFail) { throw ("{0} failed with exit code {1}" -f $File, $code) }
    if ($AllowFail) { return $code }
}

# Runs a PowerShell script block, or only prints a description when in dry-run mode.
function Invoke-Step {
    param([Parameter(Mandatory)][string]$Description, [Parameter(Mandatory)][scriptblock]$Action)
    if ($script:DryRun) { Write-Plan $Description; return }
    & $Action
}

# ---------------------------------------------------------------- PostgreSQL
function ConvertFrom-DatabaseUrl {
    param([Parameter(Mandatory)][string]$Url)
    $u = $Url -replace '^postgres(ql)?\+\w+://', 'postgresql://' -replace '^postgres://', 'postgresql://'
    if ($u -notmatch '^postgresql://(?:([^:@/]*)(?::([^@]*))?@)?(\[[^\]]+\]|[^:/?]+)(?::(\d+))?/([^?]*)(?:\?(.*))?$') {
        throw 'DATABASE_URL is not a valid PostgreSQL URL'
    }
    $port = if ($Matches[4]) { $Matches[4] } else { '5432' }
    $user = if ($Matches[1]) { [Uri]::UnescapeDataString($Matches[1]) } else { '' }
    $pass = if ($Matches[2]) { [Uri]::UnescapeDataString($Matches[2]) } else { '' }
    return [pscustomobject]@{ Host = $Matches[3].Trim('[', ']'); Port = $port; User = $user; Password = $pass; Database = [Uri]::UnescapeDataString($Matches[5]); Query = $Matches[6] }
}

# Environment (PG* variables) for a connection, so the password never appears on a command line.
function Get-PgEnv {
    param([Parameter(Mandatory)]$Conn, [string]$Database)
    $db = if ($Database) { $Database } else { $Conn.Database }
    $e = @{ PGHOST = $Conn.Host; PGPORT = $Conn.Port; PGDATABASE = $db; PGCLIENTENCODING = 'UTF8' }
    if ($Conn.User) { $e['PGUSER'] = $Conn.User }
    if ($Conn.Password) { $e['PGPASSWORD'] = $Conn.Password }
    if ((Get-EnvValue 'DATABASE_SSL' 'false') -eq 'true') { $e['PGSSLMODE'] = 'require' }
    return $e
}

# Runs SQL (sent on stdin) and returns the tuples-only output lines.
function Invoke-PgSql {
    param([Parameter(Mandatory)]$Conn, [Parameter(Mandatory)][string]$Sql, [string]$Database, [switch]$AllowFail, [string]$OutFile, [string]$Separator)
    $a = @('-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1')
    if ($Separator) { $a += @('-F', $Separator) }
    if ($OutFile) { $a += @('-o', $OutFile) }
    $a += @('-f', '-')
    if ($AllowFail) {
        $r = Invoke-Native -File psql -Arguments $a -Env (Get-PgEnv $Conn $Database) -InputText $Sql -Capture -AllowFail
        return $r
    }
    return (Invoke-Native -File psql -Arguments $a -Env (Get-PgEnv $Conn $Database) -InputText $Sql -Capture)
}

$script:RowCountSql = @"
SELECT table_name || E'\t' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM public.%I', table_name), false, true, '')))[1]::text
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1;
"@
function Get-RowCountSql { return $script:RowCountSql }

# ---------------------------------------------------------------- files and ACLs
function New-RandomHex {
    param([int]$Bytes = 24)
    $buf = New-Object byte[] $Bytes
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($buf) } finally { $rng.Dispose() }
    return (($buf | ForEach-Object { $_.ToString('x2') }) -join '')
}

function New-RandomBase64 {
    param([int]$Bytes = 48)
    $buf = New-Object byte[] $Bytes
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($buf) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($buf)
}

function Test-ReparsePoint {
    param([string]$Path)
    $item = Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    return ($null -ne $item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)
}

# Removes a path; a junction or symlink is unlinked, never followed.
function Remove-PathSafely {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return }
    if (Test-ReparsePoint $Path) { [IO.Directory]::Delete($Path, $false); return }
    try { Remove-Item -LiteralPath $Path -Recurse -Force }
    catch {
        # Deep node_modules trees can exceed legacy path limits; cmd's rd handles the extended form.
        Invoke-Native -File cmd -Arguments @('/c', 'rd', '/s', '/q', ('\\?\' + $Path)) -Quiet -AllowFail -Always | Out-Null
        if (Test-Path -LiteralPath $Path) { throw }
    }
}

# Restrict a path to Administrators and SYSTEM (full), plus optional principals.
#   -Full / -Modify / -Read take account names or SIDs ("S-1-...").
function Protect-Path {
    param([Parameter(Mandatory)][string]$Path, [string[]]$Full = @(), [string[]]$Modify = @(), [string[]]$Read = @())
    if ($script:DryRun) { Write-Plan "restrict ACL on $Path"; return }
    $isDir = (Get-Item -LiteralPath $Path -Force).PSIsContainer
    $acl = Get-Acl -LiteralPath $Path
    $acl.SetAccessRuleProtection($true, $false)
    foreach ($r in @($acl.Access)) { [void]$acl.RemoveAccessRule($r) }
    $inherit = if ($isDir) { [Security.AccessControl.InheritanceFlags]'ContainerInherit,ObjectInherit' } else { [Security.AccessControl.InheritanceFlags]::None }
    $prop = [Security.AccessControl.PropagationFlags]::None
    $allow = [Security.AccessControl.AccessControlType]::Allow
    $grant = {
        param($who, $rights)
        $id = if ($who -match '^S-1-') { New-Object Security.Principal.SecurityIdentifier($who) } else { New-Object Security.Principal.NTAccount($who) }
        $acl.AddAccessRule((New-Object Security.AccessControl.FileSystemAccessRule($id, $rights, $inherit, $prop, $allow)))
    }
    & $grant 'S-1-5-32-544' 'FullControl'
    & $grant 'S-1-5-18' 'FullControl'
    foreach ($w in $Full) { & $grant $w 'FullControl' }
    foreach ($w in $Modify) { & $grant $w 'Modify' }
    foreach ($w in $Read) { & $grant $w 'ReadAndExecute' }
    Set-Acl -LiteralPath $Path -AclObject $acl
}

function Get-ServiceAccountName {
    $u = Get-LocalUser -Name $script:ServiceUser -ErrorAction SilentlyContinue
    if ($u) { return ("{0}\{1}" -f $env:COMPUTERNAME, $script:ServiceUser) }
    return $null
}

function Get-LinkTarget {
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    $item = Get-Item -LiteralPath $Path -Force
    $t = $item.PSObject.Properties['Target']
    if ($t -and $t.Value) { return [string](@($t.Value)[0]) }
    return $item.FullName
}

function Get-CurrentReleaseName {
    $t = Get-LinkTarget $script:CurrentLink
    if ($t) { return (Split-Path -Leaf $t) }
    return $null
}

function Get-ReleaseNames {
    if (-not (Test-Path -LiteralPath $script:ReleasesDir)) { return @() }
    return @(Get-ChildItem -LiteralPath $script:ReleasesDir -Directory | Sort-Object Name -Descending | ForEach-Object { $_.Name })
}

# Points the "current" junction at a release. The old junction is renamed first and restored if the
# new one cannot be put in place, so "current" always exists afterwards.
function Set-CurrentRelease {
    param([Parameter(Mandatory)][string]$ReleaseDir)
    $next = Join-Path $script:AppRoot 'current.next'
    $old = Join-Path $script:AppRoot 'current.old'
    if ($script:DryRun) { Write-Plan "junction $script:CurrentLink -> $ReleaseDir"; return }
    foreach ($p in @($next, $old)) { if (Test-Path -LiteralPath $p) { Remove-PathSafely $p } }
    [void](New-Item -ItemType Junction -Path $next -Target $ReleaseDir)
    $hadCurrent = Test-Path -LiteralPath $script:CurrentLink
    try {
        if ($hadCurrent) { [IO.Directory]::Move($script:CurrentLink, $old) }
        [IO.Directory]::Move($next, $script:CurrentLink)
    } catch {
        if ($hadCurrent -and -not (Test-Path -LiteralPath $script:CurrentLink) -and (Test-Path -LiteralPath $old)) { [IO.Directory]::Move($old, $script:CurrentLink) }
        throw
    }
    if (Test-Path -LiteralPath $old) { Remove-PathSafely $old }
}

# tar.exe (bsdtar on Windows 10+). Runs inside the archive's directory with bare file names, so a
# drive-letter colon is never read as a remote host by a GNU tar that happens to be on PATH.
function Invoke-Tar {
    param([Parameter(Mandatory)][ValidateSet('create', 'extract', 'list')][string]$Mode, [Parameter(Mandatory)][string]$Archive, [string]$Directory, [switch]$Gzip)
    $arch = [IO.Path]::GetFullPath($Archive)
    $dir = Split-Path -Parent $arch
    $name = Split-Path -Leaf $arch
    $flags = if ($Gzip) { 'z' } else { '' }
    switch ($Mode) {
        'create'  { Invoke-Native -File tar -Arguments @("-c${flags}f", $name, '-C', $Directory, '.') -WorkingDirectory $dir | Out-Null }
        'extract' {
            $xa = @("-x${flags}f", $name)
            if ($Directory) { $xa += @('-C', $Directory) }
            Invoke-Native -File tar -Arguments $xa -WorkingDirectory $dir | Out-Null
        }
        'list'    { return (Invoke-Native -File tar -Arguments @("-t${flags}f", $name) -WorkingDirectory $dir -Capture) }
    }
}

function Get-FileSha256 { param([string]$Path) return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant() }

# ---------------------------------------------------------------- dev process tracking
function Get-PidFile { param([string]$Name) return (Join-Path $script:RunDir "$Name.json") }

function Get-ProcessIdentity {
    param([int]$ProcessId)
    $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (-not $p) { return $null }
    try { return $p.StartTime.ToUniversalTime().ToString('o') } catch { return $null }
}

function Read-PidRecord {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) { return $null }
    try { return (Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json) } catch { return $null }
}

# Running only if the recorded PID exists AND has the recorded start time, so a stale file can
# never match an unrelated process that reused the PID.
function Test-ServiceRunning {
    param([Parameter(Mandatory)][string]$Name, [string]$Dir = $script:RunDir)
    $rec = Read-PidRecord (Join-Path $Dir "$Name.json")
    if (-not $rec -or -not $rec.pid -or -not $rec.startTime) { return $false }
    $actual = Get-ProcessIdentity ([int]$rec.pid)
    return ($null -ne $actual -and $actual -eq [string]$rec.startTime)
}

function Get-ServicePid {
    param([string]$Name, [string]$Dir = $script:RunDir)
    $rec = Read-PidRecord (Join-Path $Dir "$Name.json")
    if ($rec) { return [int]$rec.pid }
    return 0
}

function Write-PidRecord {
    param([string]$Name, [int]$ProcessId, [string]$StartTime, [string]$Command, [string]$Dir = $script:RunDir)
    New-Item -ItemType Directory -Force -Path $Dir | Out-Null
    $o = [ordered]@{ name = $Name; pid = $ProcessId; startTime = $StartTime; command = $Command; startedAt = (Get-Date).ToUniversalTime().ToString('o') }
    Set-Utf8File (Join-Path $Dir "$Name.json") ($o | ConvertTo-Json -Compress)
}

# Keeps the newest few log generations; Start-Process truncates its redirect targets.
function Move-LogAside {
    param([string]$Path, [int]$Keep = 5)
    if (-not (Test-Path -LiteralPath $Path) -or (Get-Item -LiteralPath $Path).Length -eq 0) { return }
    $dir = Split-Path -Parent $Path
    $base = [IO.Path]::GetFileNameWithoutExtension($Path)
    $ext = [IO.Path]::GetExtension($Path)
    Move-Item -LiteralPath $Path -Destination (Join-Path $dir ("{0}.{1}{2}" -f $base, (Get-Date -Format 'yyyyMMdd-HHmmss'), $ext)) -Force
    $old = @(Get-ChildItem -LiteralPath $dir -File -Filter "$base.*$ext" | Where-Object { $_.Name -match ('^' + [regex]::Escape($base) + '\.\d{8}-\d{6}') } | Sort-Object Name -Descending)
    if ($old.Count -gt $Keep) { $old | Select-Object -Skip $Keep | Remove-Item -Force }
}

# Starts a detached background process and records PID + start time.
function Start-BackgroundService {
    param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][string]$File, [string[]]$Arguments = @(), [hashtable]$Env = @{}, [string]$WorkingDirectory = $script:RepoRoot)
    if (Test-ServiceRunning $Name) { Write-Ok ("{0} already running (pid {1})" -f $Name, (Get-ServicePid $Name)); return }
    $exe = Find-Tool $File
    if (-not $exe) { throw "Command not found: $File" }
    if ($script:DryRun) { Write-Plan ("start {0}: {1} {2}" -f $Name, $File, (ConvertTo-ArgString $Arguments)); return }
    New-Item -ItemType Directory -Force -Path $script:RunDir, $script:LogDir | Out-Null
    $out = Join-Path $script:LogDir "$Name.log"; $err = Join-Path $script:LogDir "$Name.err.log"
    Move-LogAside $out; Move-LogAside $err
    $saved = @{}
    foreach ($k in $Env.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k, 'Process'); [Environment]::SetEnvironmentVariable($k, [string]$Env[$k], 'Process') }
    try {
        $sp = @{ FilePath = $exe; WorkingDirectory = $WorkingDirectory; PassThru = $true; WindowStyle = 'Hidden'; RedirectStandardOutput = $out; RedirectStandardError = $err }
        if ($Arguments.Count -gt 0) { $sp['ArgumentList'] = (ConvertTo-ArgString $Arguments) }
        $proc = Start-Process @sp
    } finally {
        foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k], 'Process') }
    }
    $start = $proc.StartTime.ToUniversalTime().ToString('o')
    Write-PidRecord -Name $Name -ProcessId $proc.Id -StartTime $start -Command ("{0} {1}" -f $File, ($Arguments -join ' '))
    Start-Sleep -Milliseconds 800
    if (-not (Test-ServiceRunning $Name)) { throw ("{0} exited immediately; see {1} and {2}" -f $Name, $out, $err) }
    Write-Ok ("{0} started (pid {1}, log {2})" -f $Name, $proc.Id, $out)
}

# Stops the process tree of a tracked process, but only if PID and start time still match.
function Stop-TrackedProcess {
    param([Parameter(Mandatory)][string]$Name, [string]$Dir = $script:RunDir)
    $file = Join-Path $Dir "$Name.json"
    if (-not (Test-ServiceRunning $Name $Dir)) { if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file -Force }; return }
    $procId = Get-ServicePid $Name $Dir
    if ($script:DryRun) { Write-Plan "stop $Name (pid $procId) and its children"; return }
    Invoke-Native -File taskkill -Arguments @('/PID', "$procId", '/T', '/F') -Quiet -AllowFail | Out-Null
    for ($i = 0; $i -lt 50; $i++) { if (-not (Get-Process -Id $procId -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 100 }
    Remove-Item -LiteralPath $file -Force -ErrorAction SilentlyContinue
    Write-Ok "$Name stopped"
}

function Wait-Http {
    param([Parameter(Mandatory)][string]$Url, [int]$Seconds = 30)
    $deadline = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-Http $Url) { return $true }
        Start-Sleep -Milliseconds 500
    }
    return $false
}

function Initialize-Tls {
    param([switch]$SkipCertificateCheck)
    try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { Write-Verbose 'TLS 1.2 flag not settable' }
    if ($SkipCertificateCheck) {
        if (-not ('AIClubTrustAll' -as [type])) {
            Add-Type -TypeDefinition 'using System.Net; using System.Net.Security; using System.Security.Cryptography.X509Certificates; public static class AIClubTrustAll { public static void Enable() { ServicePointManager.ServerCertificateValidationCallback = delegate(object s, X509Certificate c, X509Chain ch, SslPolicyErrors e) { return true; }; } }'
        }
        [AIClubTrustAll]::Enable()
    }
}

function Test-Http {
    param([Parameter(Mandatory)][string]$Url, [int]$TimeoutSeconds = 5)
    try {
        $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec $TimeoutSeconds
        return ($r.StatusCode -ge 200 -and $r.StatusCode -lt 400)
    } catch { return $false }
}

# ---------------------------------------------------------------- production services
function Get-ProdTaskState {
    param([string]$Service)
    $t = Get-ScheduledTask -TaskName $script:TaskNames[$Service] -ErrorAction SilentlyContinue
    if (-not $t) { return 'not registered' }
    return [string]$t.State
}

function Resolve-Services {
    param([string[]]$Requested, [string[]]$Default)
    $valid = @('api', 'worker', 'web')
    $list = if ($Requested -and $Requested.Count -gt 0) { $Requested } else { $Default }
    foreach ($s in $list) { if ($s -notin $valid) { throw "Unknown service: $s (use api, worker or web)" } }
    return @($list)
}

function Start-ProdService {
    param([Parameter(Mandatory)][string]$Service)
    $name = $script:TaskNames[$Service]
    if ($script:DryRun) { Write-Plan "Start-ScheduledTask $name"; return }
    if (-not (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue)) { throw "Scheduled task $name is not registered (run setup.ps1 -Production)" }
    Start-ScheduledTask -TaskName $name
    Write-Ok "$name started"
}

function Stop-ProdService {
    param([Parameter(Mandatory)][string]$Service)
    $name = $script:TaskNames[$Service]
    if ($script:DryRun) { Write-Plan "Stop-ScheduledTask $name"; return }
    if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue }
    # The task's supervisor records the child it launched; remove it if the tree is still alive.
    Stop-TrackedProcess -Name $Service -Dir (Join-Path $script:AppRoot 'run')
    Write-Ok "$name stopped"
}

function Remove-RetiredTasks {
    foreach ($name in $script:RetiredTaskNames) {
        if (-not (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue)) { continue }
        if ($script:DryRun) { Write-Plan "Stop-ScheduledTask $name; Unregister-ScheduledTask $name"; continue }
        Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $name -Confirm:$false
        Write-Ok "Removed the retired $name task"
    }
}

function Write-FirewallHint {
    param([int]$Port, [string]$Profile = 'Private,Domain')
    Write-Host ("  New-NetFirewallRule -DisplayName 'AI Club web ({0})' -Direction Inbound -Protocol TCP -LocalPort {0} -Action Allow -Profile {1}" -f $Port, $Profile)
}

Export-ModuleMember -Function *-*
