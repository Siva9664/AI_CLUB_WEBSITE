<#
.SYNOPSIS
One-time setup.
  Development (default):   scripts\windows\setup.ps1 [-Browsers] [-Migrate]
      installs locked Node and Python dependencies, creates .env.development from .env.example only
      if absent, initialises the isolated test PostgreSQL cluster, optionally installs Playwright
      browsers and (after a verified backup) applies pending migrations to the development database.
  Production server (elevated shell; review with -DryRun first):
      scripts\windows\setup.ps1 -Production [-Domain example.org] [-TlsCertFile F -TlsKeyFile K]
                                [-Port N] [-Workers N] [-OpenFirewall] [-DryRun]
      checks prerequisites, creates the service user and directories, the PostgreSQL role and
      database (only if absent), the production env file (only if absent) with restricted ACLs, and
      the AIClub-* Scheduled Tasks. Existing data is never overwritten.
.PARAMETER Domain       Public host name. With -TlsCertFile/-TlsKeyFile the API serves HTTPS itself;
                        without them the API listens on loopback for a reverse proxy (IIS, Caddy).
                        Without -Domain the site is LAN-only over HTTP (ALLOW_INSECURE_HTTP=true).
.PARAMETER Port         Listening port. Defaults: 443 (HTTPS), 80 (LAN HTTP), 8000 (behind a proxy).
.PARAMETER PgSuperUser  PostgreSQL superuser for the one-off role/database creation. The password is
                        prompted for (or taken from PGPASSWORD) and exists only in this session.
.PARAMETER ReRegisterTasks  Re-create the Scheduled Tasks (also resets the service user password).
#>
[CmdletBinding()]
param(
    [Alias('Prod')][switch]$Production,
    [switch]$Browsers,
    [switch]$Migrate,
    [string]$Domain,
    [string]$TlsCertFile,
    [string]$TlsKeyFile,
    [ValidateRange(0, 65535)][int]$Port = 0,
    [ValidateRange(1, 32)][int]$Workers = 4,
    [string]$PgHost = '127.0.0.1',
    [ValidateRange(1, 65535)][int]$PgPort = 5432,
    [string]$PgSuperUser = 'postgres',
    [switch]$OpenFirewall,
    [switch]$ReRegisterTasks,
    [Alias('WhatIf')][switch]$DryRun
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking
Set-DryRun $DryRun.IsPresent

function Get-NodeVersion {
    $v = Invoke-Native -File node -Arguments @('-v') -Capture -Always
    if ($v[0] -match '^v(\d+)\.(\d+)') { return [pscustomobject]@{ Major = [int]$Matches[1]; Minor = [int]$Matches[2]; Text = $v[0] } }
    throw 'Could not read the Node.js version'
}

function Get-LanAddress {
    try {
        $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction Stop | Sort-Object RouteMetric | Select-Object -First 1
        $ip = Get-NetIPAddress -InterfaceIndex $route.ifIndex -AddressFamily IPv4 -ErrorAction Stop | Where-Object { $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1
        if ($ip) { return $ip.IPAddress }
    } catch { Write-Verbose 'Could not detect the LAN address' }
    return '127.0.0.1'
}

# Adds a SID to a local security policy user right (for example "Log on as a batch job").
function Grant-UserRight {
    param([Parameter(Mandatory)][string]$Right, [Parameter(Mandatory)][string]$Sid)
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ('secpol-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    try {
        $cfg = Join-Path $tmp 'rights.inf'; $db = Join-Path $tmp 'rights.sdb'
        Invoke-Native -File secedit -Arguments @('/export', '/cfg', $cfg, '/areas', 'USER_RIGHTS') -Quiet | Out-Null
        $lines = New-Object System.Collections.Generic.List[string]
        $lines.AddRange([string[]][IO.File]::ReadAllLines($cfg, [Text.Encoding]::Unicode))
        $entry = "*$Sid"; $found = $false
        for ($i = 0; $i -lt $lines.Count; $i++) {
            if ($lines[$i] -match ('^' + [regex]::Escape($Right) + '\s*=\s*(.*)$')) {
                $found = $true
                $values = @($Matches[1].Split(',') | ForEach-Object { $_.Trim() } | Where-Object { $_ })
                if ($values -notcontains $entry) { $lines[$i] = "$Right = " + ((@($values) + $entry) -join ',') }
            }
        }
        if (-not $found) {
            $at = $lines.IndexOf('[Privilege Rights]')
            if ($at -lt 0) { throw 'Unexpected security policy export format' }
            $lines.Insert($at + 1, "$Right = $entry")
        }
        [IO.File]::WriteAllLines($cfg, $lines.ToArray(), [Text.Encoding]::Unicode)
        Invoke-Native -File secedit -Arguments @('/configure', '/db', $db, '/cfg', $cfg, '/areas', 'USER_RIGHTS', '/quiet') -Quiet | Out-Null
    } finally { Remove-PathSafely $tmp }
}

function Initialize-ServiceUser {
    $name = Get-ServiceUser
    if (Get-LocalUser -Name $name -ErrorAction SilentlyContinue) { Write-Ok "Service user $name exists"; return }
    Write-Log "Creating local service user $name"
    if (Test-DryRun) { Write-Plan "New-LocalUser $name (random password, never expires, cannot change password)"; return }
    $secure = ConvertTo-SecureString ((New-RandomHex 24) + 'Aa1!') -AsPlainText -Force
    [void](New-LocalUser -Name $name -Password $secure -PasswordNeverExpires -UserMayNotChangePassword -AccountNeverExpires -Description 'SIET AI Club service account')
    $usersGroup = Get-LocalGroup -SID 'S-1-5-32-545'
    Add-LocalGroupMember -Group $usersGroup -Member $name
}

function Initialize-Directories {
    param([string]$EnvFile)
    $svc = if (Test-DryRun) { $null } else { Get-ServiceAccountName }
    $appRoot = Get-AppRoot
    $admin = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $newRoot = -not (Test-Path -LiteralPath $appRoot)
    $layout = @(
        @{ Path = $appRoot; Modify = @(); Read = @($svc) },
        @{ Path = (Get-ReleasesDir); Modify = @(); Read = @($svc) },
        @{ Path = (Join-Path $appRoot 'python'); Modify = @(); Read = @($svc) },
        @{ Path = (Join-Path $appRoot 'storage'); Modify = @($svc); Read = @() },
        @{ Path = (Join-Path $appRoot 'backups'); Modify = @($svc); Read = @() },
        @{ Path = (Get-ProdLogDir); Modify = @($svc); Read = @() },
        @{ Path = (Join-Path $appRoot 'run'); Modify = @($svc); Read = @() }
    )
    foreach ($d in $layout) {
        if (Test-Path -LiteralPath $d.Path) { continue }
        if (Test-DryRun) { Write-Plan "create $($d.Path) (Administrators/SYSTEM + service user)"; continue }
        New-Item -ItemType Directory -Force -Path $d.Path | Out-Null
        Protect-Path -Path $d.Path -Full @($admin) -Modify @($d.Modify | Where-Object { $_ }) -Read @($d.Read | Where-Object { $_ })
    }
    $envDir = Split-Path -Parent $EnvFile
    if (-not (Test-Path -LiteralPath $envDir)) {
        if (Test-DryRun) { Write-Plan "create $envDir" }
        else { New-Item -ItemType Directory -Force -Path $envDir | Out-Null; Protect-Path -Path $envDir -Full @($admin) -Read @($svc | Where-Object { $_ }) }
    }
    if ($newRoot) { Write-Ok "Created $appRoot" }
}

function Read-PgSuperPassword {
    if ($env:PGPASSWORD) { return $env:PGPASSWORD }
    $secure = Read-Host "Password of PostgreSQL user '$PgSuperUser' (used for this setup session only)" -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Initialize-ProductionEnv {
    param([string]$EnvFile, [string]$Origin, [bool]$InsecureHttp, [string]$ListenHost, [int]$ListenPort, [string]$HealthUrl, [string]$CertPath, [string]$KeyPath)
    if (Test-Path -LiteralPath $EnvFile) {
        Write-Ok "$EnvFile exists - left unchanged"
        return
    }
    Write-Log "Creating $EnvFile and the PostgreSQL role/database"
    if (Test-DryRun) {
        Write-Plan "psql (PGPASSWORD for this session only): CREATE ROLE aiclub_app / CREATE DATABASE ai_club / CREATE ROLE aiclub_restore (only if absent)"
        Write-Plan "write $EnvFile (ALLOWED_ORIGINS=$Origin, ALLOW_INSECURE_HTTP=$($InsecureHttp.ToString().ToLower())) restricted to Administrators and the service user"
        return
    }
    $dbPw = New-RandomHex 24; $restorePw = New-RandomHex 24; $secret = New-RandomBase64 48
    $plain = Read-PgSuperPassword
    try {
        $super = [pscustomobject]@{ Host = $PgHost; Port = "$PgPort"; User = $PgSuperUser; Password = $plain; Database = 'postgres'; Query = $null }
        $roleExists = @(Invoke-PgSql -Conn $super -Sql "SELECT 1 FROM pg_roles WHERE rolname='aiclub_app';") -contains '1'
        if ($roleExists) { throw "Role aiclub_app exists but $EnvFile is missing; restore the env file instead of resetting credentials" }
        # The SQL (with the generated passwords) goes to psql on stdin, never on its command line.
        [void](Invoke-PgSql -Conn $super -Sql "CREATE ROLE aiclub_app LOGIN PASSWORD '$dbPw';")
        $dbExists = @(Invoke-PgSql -Conn $super -Sql "SELECT 1 FROM pg_database WHERE datname='ai_club';") -contains '1'
        if (-not $dbExists) { [void](Invoke-PgSql -Conn $super -Sql 'CREATE DATABASE ai_club OWNER aiclub_app;') }
        $restoreExists = @(Invoke-PgSql -Conn $super -Sql "SELECT 1 FROM pg_roles WHERE rolname='aiclub_restore';") -contains '1'
        if (-not $restoreExists) { [void](Invoke-PgSql -Conn $super -Sql "CREATE ROLE aiclub_restore LOGIN CREATEDB PASSWORD '$restorePw';") }
        else { Write-Warn 'Role aiclub_restore already exists; RESTORE_ADMIN_URL is left empty - set it manually' ; $restorePw = $null }

        # Connection budget: 4 API workers x (DB_POOL_SIZE 15 + DB_MAX_OVERFLOW 15) plus the worker and maintenance sessions.
        $max = [int](@(Invoke-PgSql -Conn $super -Sql 'SHOW max_connections;')[0])
        if ($max -lt 200) {
            Write-Log "Raising PostgreSQL max_connections from $max to 200 (PostgreSQL restarts once)"
            [void](Invoke-PgSql -Conn $super -Sql 'ALTER SYSTEM SET max_connections = 200;')
            $pg = @(Get-Service -Name 'postgresql*' -ErrorAction SilentlyContinue | Where-Object { $_.Status -eq 'Running' }) | Select-Object -First 1
            if ($pg) { Restart-Service -Name $pg.Name -Force } else { Write-Warn 'Could not find the PostgreSQL service; restart it manually to apply max_connections=200' }
        }
    } finally { $plain = $null }

    $appRoot = (Get-AppRoot) -replace '\\', '/'
    $restoreUrl = if ($restorePw) { "postgresql://aiclub_restore:$restorePw@${PgHost}:$PgPort/postgres" } else { '' }
    $tlsLines = if ($CertPath) { "TLS_CERT_FILE=$($CertPath -replace '\\', '/')`nTLS_KEY_FILE=$($KeyPath -replace '\\', '/')" } else { "#TLS_CERT_FILE=C:/path/to/fullchain.pem`n#TLS_KEY_FILE=C:/path/to/privkey.pem" }
    $content = @"
APP_ENV=production
DATABASE_URL=postgresql://aiclub_app:${dbPw}@${PgHost}:${PgPort}/ai_club
DATABASE_SSL=false
SESSION_SECRET=$secret
ALLOWED_ORIGINS=$Origin
PUBLIC_SITE_URL=$Origin
API_HOST=$ListenHost
API_PORT=$ListenPort
API_WORKERS=$Workers
FRONTEND_DIST=frontend/dist
HEALTH_BASE_URL=$HealthUrl
JOBS_OWNER=fastapi
STORAGE_ROOT=$appRoot/storage
BACKUP_DIRECTORY=$appRoot/backups
RESTORE_ADMIN_URL=$restoreUrl
BACKUP_RETAIN_COUNT=14
DB_POOL_SIZE=15
DB_MAX_OVERFLOW=15
DB_POOL_TIMEOUT_SECONDS=30
EMAIL_DELIVERY_ENABLED=false
CHAT_PROVIDER=faq
# Encrypted backups: export a GPG public key, point this at it and uncomment (docs/WINDOWS_DEPLOYMENT.md).
#BACKUP_GPG_RECIPIENT_FILE=C:/ProgramData/AIClub/backup-public-key.asc
#BACKUP_ENCRYPTION=required
# HTTPS served by the API itself (leave commented when a reverse proxy terminates TLS).
$tlsLines
# Google Sheets member sync stays off until institutional approval (docs/GOOGLE_SHEETS_SYNC.md).
GOOGLE_SHEETS_ENABLED=false
ALLOW_INSECURE_HTTP=$($InsecureHttp.ToString().ToLower())
"@
    # Create the file empty and lock down its ACL before any secret is written to it.
    [IO.File]::WriteAllText($EnvFile, '')
    $svc = Get-ServiceAccountName
    Protect-Path -Path $EnvFile -Full @([Security.Principal.WindowsIdentity]::GetCurrent().Name) -Read @($svc | Where-Object { $_ })
    Set-Utf8File $EnvFile ($content -replace "`r`n", "`n")
    Write-Ok "Wrote $EnvFile (review it; SMTP and chatbot keys stay empty until you add them)"
}

function Register-ProdTasks {
    param([string]$EnvFile)
    Remove-RetiredTasks
    $names = Get-TaskNames
    $user = Get-ServiceUser
    $missing = @($names.Keys | Where-Object { -not (Get-ScheduledTask -TaskName $names[$_] -ErrorAction SilentlyContinue) })
    if ($missing.Count -eq 0 -and -not $ReRegisterTasks) { Write-Ok 'Scheduled Tasks already registered (use -ReRegisterTasks to recreate)'; return }
    Write-Log 'Registering Scheduled Tasks (at startup, run whether the user is logged on or not, restart on failure)'
    if (Test-DryRun) {
        foreach ($k in $names.Keys) { Write-Plan "Register-ScheduledTask $($names[$k]) as $user (AtStartup, restart on failure, no time limit)" }
        Write-Plan 'grant the service user "Log on as a batch job" and deny interactive logon'
        return
    }
    $local = Get-LocalUser -Name $user
    $sid = $local.SID.Value
    Grant-UserRight -Right 'SeBatchLogonRight' -Sid $sid
    Grant-UserRight -Right 'SeDenyInteractiveLogonRight' -Sid $sid
    Grant-UserRight -Right 'SeDenyRemoteInteractiveLogonRight' -Sid $sid
    # The password is generated here, handed to the Task Scheduler and discarded; it is never stored or shown.
    $pw = (New-RandomHex 24) + 'Aa1!'
    Set-LocalUser -Name $user -Password (ConvertTo-SecureString $pw -AsPlainText -Force)
    $current = Get-CurrentLink
    $script = Join-Path $current 'scripts\windows\run-service.ps1'
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    try {
        foreach ($k in $names.Keys) {
            $argText = ConvertTo-ArgString @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', $script, '-Service', $k, '-EnvFile', $EnvFile)
            $action = New-ScheduledTaskAction -Execute $ps -Argument $argText -WorkingDirectory $current
            $trigger = New-ScheduledTaskTrigger -AtStartup
            [void](Register-ScheduledTask -TaskName $names[$k] -Action $action -Trigger $trigger -Settings $settings -User ("{0}\{1}" -f $env:COMPUTERNAME, $user) -Password $pw -RunLevel Limited -Description "SIET AI Club $k service" -Force)
            Write-Ok "Registered $($names[$k])"
        }
    } finally { $pw = $null }
}

function Test-ProductionPrerequisites {
    $problems = New-Object System.Collections.ArrayList
    if (-not (Find-Tool psql) -or -not (Find-Tool pg_dump) -or -not (Find-Tool pg_restore)) {
        [void]$problems.Add('PostgreSQL client tools not found (psql, pg_dump, pg_restore). Install PostgreSQL for Windows (EnterpriseDB installer) or set PG_BIN_DIR to its bin folder.')
    }
    if (-not (Find-Tool uv)) { [void]$problems.Add('uv not found. Install it with: winget install --id astral-sh.uv -e') }
    if (-not (Find-Tool node)) { [void]$problems.Add('Node.js 22 or newer not found. Install it with: winget install --id OpenJS.NodeJS.LTS -e') }
    else {
        $n = Get-NodeVersion
        if ($n.Major -lt 22) { [void]$problems.Add("Node.js 22 or newer is required (found $($n.Text)).") }
    }
    if (-not (Find-Tool npm)) { [void]$problems.Add('npm not found (installed with Node.js).') }
    if (-not (Find-Tool git)) { [void]$problems.Add('git not found. Install it with: winget install --id Git.Git -e') }
    if (-not (Find-Tool tar)) { [void]$problems.Add('tar.exe not found (included with Windows 10 1803 and newer).') }
    if (-not (Find-Tool gpg)) { Write-Warn 'gpg not found: backups cannot be encrypted until Gpg4win (winget install --id GnuPG.Gpg4win -e) is installed.' }
    $py = Find-Tool python
    if ($py -and $py -like "*\Users\*") { Write-Warn "Python at $py lives in a user profile; the service user cannot read it. deploy.ps1 installs a private Python 3.12 under the application folder instead." }
    return @($problems)
}

function Install-Development {
    Assert-Tool node npm uv psql pg_dump initdb pg_ctl
    $n = Get-NodeVersion
    if ($n.Major -lt 22 -or ($n.Major -eq 22 -and $n.Minor -lt 12)) { throw "Node.js >= 22.12 is required (found $($n.Text))" }
    $repo = Get-RepoRoot
    New-Item -ItemType Directory -Force -Path (Get-RunDir), (Get-LogDir) | Out-Null
    $envDev = Join-Path $repo '.env.development'
    if (-not (Test-Path -LiteralPath $envDev)) {
        if (Test-DryRun) { Write-Plan 'copy .env.example .env.development' }
        else { Copy-Item -LiteralPath (Join-Path $repo '.env.example') -Destination $envDev; Write-Warn 'Created .env.development from .env.example - fill in DATABASE_URL and SESSION_SECRET' }
    }
    Set-Location -LiteralPath $repo
    Write-Log 'Installing frontend dependencies (npm ci)'
    Invoke-Native -File npm -Arguments @('--prefix', 'frontend', 'ci', '--no-audit', '--no-fund') | Out-Null
    Write-Log 'Installing backend dependencies (uv sync --locked)'
    Invoke-Native -File uv -Arguments @('--directory', 'backend', 'sync', '--locked') | Out-Null
    Write-Log 'Preparing isolated test database cluster'
    $dbParams = @{}; if ($DryRun) { $dbParams['DryRun'] = $true }
    foreach ($a in 'init', 'start') {
        $r = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'test-db.ps1') -Params $dbParams -Positional @($a)
        if ($r.Code -ne 0) { throw "test-db $a failed" }
    }
    if ($Browsers) {
        Write-Log 'Installing Playwright browsers'
        Invoke-Native -File npx -Arguments @('--prefix', 'frontend', 'playwright', 'install', 'chromium', 'firefox', 'webkit') | Out-Null
    }
    if ($Migrate) {
        Import-AppEnv
        Write-Log ("Backing up before migrating {0}" -f (Hide-UrlSecret (Get-EnvValue 'DATABASE_URL')))
        $p = @{ Label = 'pre-migrate'; VerifyRestore = $true }; if ($DryRun) { $p['DryRun'] = $true }
        $r = Invoke-ScriptFile -Path (Join-Path $PSScriptRoot 'backup.ps1') -Params $p
        if ($r.Code -ne 0) { throw 'Pre-migration backup failed; migrations were not applied' }
        Invoke-Native -File uv -Arguments @('--directory', 'backend', 'run', 'alembic', 'upgrade', 'head') | Out-Null
    }
    Write-Ok 'Development setup complete. Start with scripts\windows\start.ps1'
}

function Install-Production {
    if (-not (Test-DryRun)) { Assert-Administrator }
    $problems = Test-ProductionPrerequisites
    if ($problems.Count -gt 0) {
        foreach ($p in $problems) { Write-Warn $p }
        if (-not (Test-DryRun)) { throw 'Install the missing prerequisites listed above, open a new shell and re-run setup.' }
    }
    $envFile = Get-ProdEnvFile
    $certPath = $null; $keyPath = $null
    if ($TlsCertFile -or $TlsKeyFile) {
        if (-not ($TlsCertFile -and $TlsKeyFile)) { throw 'Give both -TlsCertFile and -TlsKeyFile' }
        $certPath = [IO.Path]::GetFullPath($TlsCertFile); $keyPath = [IO.Path]::GetFullPath($TlsKeyFile)
        foreach ($f in $certPath, $keyPath) { if (-not (Test-Path -LiteralPath $f)) { throw "TLS file $f not found" } }
        if (-not $Domain) { throw '-TlsCertFile/-TlsKeyFile need -Domain' }
    }
    $lan = Get-LanAddress
    if ($Domain) {
        if ($certPath) { $listenHost = '0.0.0.0'; $listenPort = if ($Port) { $Port } else { 443 } }
        else { $listenHost = '127.0.0.1'; $listenPort = if ($Port) { $Port } else { 8000 } }
        $pub = if ($certPath -and $listenPort -ne 443) { ":$listenPort" } else { '' }
        $origin = "https://$Domain$pub"; $insecure = $false
        $health = if ($certPath) { "https://${Domain}:$listenPort" } else { "http://127.0.0.1:$listenPort" }
        if (-not $certPath) { Write-Warn "No -TlsCertFile/-TlsKeyFile: the API listens on 127.0.0.1:$listenPort for a reverse proxy (IIS ARR, Caddy) that terminates HTTPS for $Domain." }
    } else {
        $listenHost = '0.0.0.0'; $listenPort = if ($Port) { $Port } else { 80 }
        $pub = if ($listenPort -ne 80) { ":$listenPort" } else { '' }
        $origin = "http://$lan$pub"; $insecure = $true
        $health = "http://127.0.0.1:$listenPort"
        Write-Warn 'No -Domain: LAN-only HTTP install (ALLOW_INSECURE_HTTP=true). Never expose this to the Internet.'
    }
    if (-not (Test-DryRun) -and $listenHost -ne '127.0.0.1') {
        $busy = @(Get-NetTCPConnection -State Listen -LocalPort $listenPort -ErrorAction SilentlyContinue)
        if ($busy.Count -gt 0) { Write-Warn "Port $listenPort is already in use on this machine (another web server such as IIS?). Choose another with -Port." }
    }

    Write-Log 'Creating service user and directories'
    Initialize-ServiceUser
    Initialize-Directories -EnvFile $envFile
    Initialize-ProductionEnv -EnvFile $envFile -Origin $origin -InsecureHttp $insecure -ListenHost $listenHost -ListenPort $listenPort -HealthUrl $health -CertPath $certPath -KeyPath $keyPath
    Register-ProdTasks -EnvFile $envFile

    $rule = "New-NetFirewallRule -DisplayName 'AI Club web ($listenPort)' -Direction Inbound -Protocol TCP -LocalPort $listenPort -Action Allow -Profile Private,Domain"
    if ($listenHost -eq '127.0.0.1') { Write-Log 'Loopback only: no firewall rule is needed for the API itself.' }
    elseif ($OpenFirewall) {
        if (Test-DryRun) { Write-Plan $rule }
        elseif (-not (Get-NetFirewallRule -DisplayName "AI Club web ($listenPort)" -ErrorAction SilentlyContinue)) {
            [void](New-NetFirewallRule -DisplayName "AI Club web ($listenPort)" -Direction Inbound -Protocol TCP -LocalPort $listenPort -Action Allow -Profile Private, Domain)
            Write-Ok "Firewall rule opened for TCP $listenPort (Private and Domain profiles)"
        } else { Write-Ok 'Firewall rule already present' }
    } else {
        Write-Log 'The firewall was not changed. To allow LAN access run, in an elevated shell:'
        Write-Host "  $rule"
    }
    if (-not (Get-Content -LiteralPath $envFile -ErrorAction SilentlyContinue | Where-Object { $_ -match '^BACKUP_GPG_RECIPIENT_FILE=' })) {
        Write-Warn 'Backups are NOT encrypted yet: export a GPG public key and set BACKUP_GPG_RECIPIENT_FILE (docs/WINDOWS_DEPLOYMENT.md).'
    }
    Write-Ok 'Server prepared. Next: scripts\windows\deploy.ps1 -Ref origin/main (plan), then add -Execute -ConfirmProduction.'
    Write-Log 'After the first deployment, create the first super administrator (prompts for the password):'
    Write-Log '  cd <current release>\backend; $env:ENV_FILE = <production.env path>; .\.venv\Scripts\python.exe -m app.cli create-super-admin --member-id ADMIN-01 --email <address> --name "<name>"'
}

Invoke-Entry {
    if ($Production) { Install-Production } else { Install-Development }
}
exit $global:LASTEXITCODE
