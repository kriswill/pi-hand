# Native Windows. Keep the caller's project as the working directory.
$ErrorActionPreference = 'Stop'
$node = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'windows\node.txt'))
if (-not [IO.File]::Exists($node)) { throw 'Node has moved. Reinstall pi-hand against your current Pi installation.' }
& $node (Join-Path $PSScriptRoot 'windows\start.mjs') @args
exit $LASTEXITCODE
