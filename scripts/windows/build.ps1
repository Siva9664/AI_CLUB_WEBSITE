<#
.SYNOPSIS
Build a release: frontend production bundle + locked backend environment check, packaged as a
tar.gz from a clean git tree (uncommitted changes are NOT included).
.EXAMPLE
scripts\windows\build.ps1 [-Ref REF] [-NoPackage] [-DryRun]
Writes the artifact path as the last pipeline output.
#>
[CmdletBinding()]
param(
    [string]$Ref = 'HEAD',
    [switch]$NoPackage,
    [Alias('WhatIf')][switch]$DryRun
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'lib\Common.psm1') -DisableNameChecking
Set-DryRun $DryRun.IsPresent

Invoke-Entry {
    Assert-Tool git npm uv tar
    $repo = Get-RepoRoot
    Set-Location -LiteralPath $repo
    $sha = (Invoke-Native -File git -Arguments @('rev-parse', '--short=12', $Ref) -Capture -Always)[0]
    if (-not $sha -and $DryRun) { $sha = '<sha>' }
    $work = $null
    try {
        if (-not $NoPackage) {
            $work = Join-Path ([IO.Path]::GetTempPath()) ("aiclub-build-" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
            Write-Log "Exporting $Ref ($sha) from git (uncommitted changes are NOT included)"
            if (-not $DryRun) {
                New-Item -ItemType Directory -Force -Path $work | Out-Null
                $tarFile = Join-Path $work 'source.tar'
                Invoke-Native -File git -Arguments @('archive', '--format=tar', "--output=$tarFile", $Ref) | Out-Null
                $src = Join-Path $work 'src'
                New-Item -ItemType Directory -Force -Path $src | Out-Null
                Move-Item -LiteralPath $tarFile -Destination (Join-Path $src 'source.tar')
                Invoke-Tar -Mode extract -Archive (Join-Path $src 'source.tar')
                Remove-Item -LiteralPath (Join-Path $src 'source.tar') -Force
            } else { $src = Join-Path $work 'src'; Write-Plan "git archive $Ref | tar -x -> $src" }
        } else { $src = $repo }

        Write-Log 'Installing frontend dependencies (npm ci)'
        Invoke-Native -File npm -Arguments @('--prefix', (Join-Path $src 'frontend'), 'ci', '--no-audit', '--no-fund') | Out-Null
        Write-Log 'Building frontend'
        Invoke-Native -File npm -Arguments @('--prefix', (Join-Path $src 'frontend'), 'run', 'build') | Out-Null
        Write-Log 'Verifying backend lock file (uv lock --check)'
        Invoke-Native -File uv -Arguments @('--directory', (Join-Path $src 'backend'), 'lock', '--check') | Out-Null

        if ($NoPackage) { Write-Ok "Frontend built at $(Join-Path $src 'frontend\dist')"; return }
        $artifacts = Join-Path (Get-RuntimeDir) 'artifacts'
        $artifact = Join-Path $artifacts "aiclub-$sha.tar.gz"
        if ($DryRun) { Write-Plan "tar -czf $artifact"; return $artifact }
        New-Item -ItemType Directory -Force -Path $artifacts | Out-Null
        # The runtime bundle ships the built frontend only; its node_modules would be huge and unused.
        Remove-PathSafely (Join-Path $src 'frontend\node_modules')
        if (Test-Path -LiteralPath $artifact) { Remove-Item -LiteralPath $artifact -Force }
        Invoke-Tar -Mode create -Archive $artifact -Directory $src -Gzip
        Set-Utf8File "$artifact.sha256" ("{0}  {1}`n" -f (Get-FileSha256 $artifact), (Split-Path -Leaf $artifact))
        Write-Ok "Release artifact: $artifact"
        return $artifact
    } finally {
        if ($work -and (Test-Path -LiteralPath $work)) { Remove-PathSafely $work }
    }
}
exit $global:LASTEXITCODE
