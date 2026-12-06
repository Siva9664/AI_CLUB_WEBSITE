<#
.SYNOPSIS
Show or follow logs. Dev: .local-runtime\logs. Prod: the AppRoot logs directory.
.EXAMPLE
scripts\windows\logs.ps1 [api|worker|legacy|web|all] [-NoFollow] [-Lines 100]
#>
[CmdletBinding()]
param(
    [ValidateSet('api', 'worker', 'legacy', 'web', 'all')][string]$Target = 'all',
    [switch]$NoFollow,
    [int]$Lines = 100
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking

Invoke-Entry {
    $dir = if ((Get-AppMode) -eq 'prod') { Get-ProdLogDir } else { Get-LogDir }
    $files = @()
    if (Test-Path -LiteralPath $dir) {
        $all = @(Get-ChildItem -LiteralPath $dir -File -Filter '*.log' | Where-Object { $_.Name -match '^[a-z]+(\.(err|sup))?\.log$' })
        $files = if ($Target -eq 'all') { $all } else { @($all | Where-Object { $_.Name -eq "$Target.log" -or $_.Name -eq "$Target.err.log" -or $_.Name -eq "$Target.sup.log" }) }
    }
    if ($files.Count -eq 0) { throw "No logs yet in $dir" }
    $offsets = @{}
    foreach ($f in $files) {
        $tail = @(Get-Content -LiteralPath $f.FullName -Tail $Lines)
        foreach ($line in $tail) { Write-Host ("[{0}] {1}" -f $f.BaseName, $line) }
        $offsets[$f.FullName] = $f.Length
    }
    if ($NoFollow) { return }
    Write-Host '-- following (Ctrl+C to stop) --' -ForegroundColor DarkGray
    while ($true) {
        Start-Sleep -Milliseconds 500
        foreach ($f in $files) {
            $fi = Get-Item -LiteralPath $f.FullName -ErrorAction SilentlyContinue
            if (-not $fi) { continue }
            $pos = $offsets[$f.FullName]
            if ($fi.Length -lt $pos) { $pos = 0 }
            if ($fi.Length -eq $pos) { continue }
            $fs = [IO.File]::Open($fi.FullName, 'Open', 'Read', 'ReadWrite')
            try {
                [void]$fs.Seek($pos, 'Begin')
                $sr = New-Object IO.StreamReader($fs)
                while (($line = $sr.ReadLine()) -ne $null) { Write-Host ("[{0}] {1}" -f $f.BaseName, $line) }
                $offsets[$f.FullName] = $fs.Position
            } finally { $fs.Dispose() }
        }
    }
}
exit $global:LASTEXITCODE
