# Use the same Windows launcher and runtime as Pi, without invoking a shell shim.
param(
    [string]$Destination = (Join-Path $env:LOCALAPPDATA 'pi-hand'),
    [string]$PiRoot,
    [string]$NodePath
)
$ErrorActionPreference = 'Stop'
$installArgs = @('--destination', $Destination)
if ($PiRoot) {
    $installArgs += @('--pi-root', $PiRoot)
} else {
    $pi = Get-Command pi -CommandType Application,ExternalScript -ErrorAction Stop | Select-Object -First 1
    $installArgs += @('--launcher', $pi.Source)
    $sibling = Join-Path (Split-Path -Parent $pi.Source) 'node.exe'
    if (-not $NodePath -and [IO.File]::Exists($sibling)) { $NodePath = $sibling }
}
$standalone = Join-Path $env:LOCALAPPDATA 'pi-node\current\node.exe'
if (-not $NodePath -and [IO.File]::Exists($standalone)) { $NodePath = $standalone }
if (-not $NodePath) { $NodePath = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source }
& $NodePath (Join-Path $PSScriptRoot 'install.mjs') @installArgs
exit $LASTEXITCODE
