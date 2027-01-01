# Presses Tab in PowerShell on Windows, for what `completions powershell` prints.
#
# It needs a pi-hand.cmd of an npm install of this version, or the pi-hand.ps1 of an installed
# ZIP, and nothing else. Start it in each PowerShell, from any folder:
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests\completions.ps1 C:\path\to\pi-hand.cmd
#   pwsh.exe -NoProfile -ExecutionPolicy Bypass -File tests\completions.ps1 C:\path\to\pi-hand.cmd
#
# It prints one line for each check. A failed one says what was expected and what came, and
# the exit code is then 1. Everything is in a temporary folder, which it removes at the end.
# Only ASCII here: 5.1 reads this file in an old code page.
param([Parameter(Mandatory = $true)][string]$PiHand)
$ErrorActionPreference = 'Stop'
$PiHand = (Resolve-Path -LiteralPath $PiHand).ProviderPath
$bin = [IO.Path]::GetDirectoryName($PiHand)
$leaf = [IO.Path]::GetFileName($PiHand)
$utf8 = New-Object Text.UTF8Encoding $false
# Not $env:TEMP: that can be a short name such as KRIS~1, which Node does not resolve.
# Short, as 5.1 opens no file whose path has more than 260 characters.
# No pi-hand in the name either: that is how the script tells our ph from another one.
$root = [IO.Path]::Combine($env:LOCALAPPDATA, 'Temp', 'tab-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$project = "$root\it's a [project] & more"
$script:failed = 0
$script:passed = 0

# A console with an old code page would show ? for other letters.
function Format-Ascii([string]$Text) {
  [regex]::Replace($Text, '[^\x20-\x7e\n]', { param($m) '\u{0:x4}' -f [int][char]$m.Value })
}
function Report([string]$Name, [bool]$Good, [string]$Expected, [string]$Came) {
  $Name = Format-Ascii $Name
  if ($Good) {
    $script:passed++
    Write-Host "ok    $Name"
  } else {
    $script:failed++
    Write-Host "FAIL  $Name`n      expected: $(Format-Ascii $Expected)`n      came:     $(Format-Ascii $Came)"
  }
}
# The candidates at the end of a line. An empty one only keeps files away.
function Get-Tab([string]$Line, [int]$At = $Line.Length) {
  try {
    $all = (TabExpansion2 -inputScript $Line -cursorColumn $At).CompletionMatches
  } catch {
    return
  }
  $all | Where-Object { $_ -and $_.CompletionText }
}
function Test-Tab([string]$Line, [string[]]$Want, [int]$At = $Line.Length) {
  $came = @(Get-Tab $Line $At | ForEach-Object { $_.CompletionText }) -join ', '
  $wanted = $Want -join ', '
  Report "[$Line]" ($came -ceq $wanted) "[$wanted]" "[$came]"
}
function Test-Has([string]$Line, [string]$Want) {
  $came = @(Get-Tab $Line | ForEach-Object { $_.CompletionText })
  Report "[$Line] has $Want" ($came -ccontains $Want) $Want ($came -join ', ')
}
function Write-File([string]$Path, [string]$Text) {
  [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path))
  [IO.File]::WriteAllText($Path, $Text, $utf8)
}
function Get-State {
  @(
    "error preference $ErrorActionPreference, last exit code $global:LASTEXITCODE, errors $($global:Error.Count)"
    "code pages $([Console]::InputEncoding.CodePage) $([Console]::OutputEncoding.CodePage) $($OutputEncoding.CodePage)"
    "folder $((Get-Location).ProviderPath) $([Environment]::CurrentDirectory)"
    'variables ' + (@(Get-Variable -Scope Global | ForEach-Object { $_.Name } | Sort-Object) -join ' ')
    'environment ' + (@(Get-ChildItem Env: | Sort-Object Name | ForEach-Object { $_.Name + '=' + $_.Value }) -join ' ')
  ) -join "`n"
}
# In a function, whose own variables are not among those that it compares.
function Test-State {
  $lines = 'pi-hand res', 'pi-hand resume ', "pi-hand --model '' --thinking h"
  # PowerShell itself may load something the first time.
  foreach ($line in $lines) { [void](Get-Tab $line) }
  $global:LASTEXITCODE = 42
  $before = Get-State
  foreach ($line in $lines) { [void](Get-Tab $line) }
  $after = Get-State
  Report 'variables, preferences, code pages and environment are as before' ($after -ceq $before) $before $after
}
function Save-Session([string]$Id, [string]$Title, [int]$Age) {
  $name = $project.TrimStart('\', '/') -replace '[\\/:]', '-'
  $file = "$root\agent\sessions\--$name--\2026-12-19T06-15-18-755Z_$Id.jsonl"
  # pi-hand looks for lines that start with the type.
  $header = '{"type":"session","id":"' + $Id + '","cwd":' + (ConvertTo-Json -Compress -InputObject $project) + '}'
  $named = '{"type":"session_info","name":' + (ConvertTo-Json -Compress -InputObject $Title) + '}'
  $message = '{"type":"message","message":{"role":"user","content":"x"}}'
  Write-File $file (($header, $message, $named -join "`n") + "`n")
  [IO.File]::SetLastWriteTimeUtc($file, [DateTime]::UtcNow.AddHours(-$Age))
}

$oldPath = $env:PATH
$oldAgent = $env:PI_CODING_AGENT_DIR
$oldEncoding = [Console]::OutputEncoding
Write-Host "PowerShell $($PSVersionTable.PSVersion), $PiHand"
try {
  [void][IO.Directory]::CreateDirectory($project)
  Write-File "$project\some file.toml" ''
  Write-File "$project\plain.toml" ''
  # None of these may run: programs of the project, and another program with the name ph.
  foreach ($name in 'node.cmd', 'node.bat', 'pi-hand.cmd', 'ph.cmd') {
    Write-File "$project\$name" "@echo resume`r`n@echo ran>`"$root\ran`"`r`n"
  }
  Write-File "$root\foreign\ph.cmd" "@echo resume`r`n@echo ran>`"$root\ran`"`r`n"
  Write-File "$root\old\pi-hand.cmd" "@echo Unsupported option: --complete`r`n@echo Error 1>&2`r`n@exit /b 1`r`n"

  # With quotes, cmd.exe characters, a curly quote, e with an accent and two Chinese letters.
  $title = 'it''s $(ni ran) "q" & %PATH% ' + [char]0x2019 + [char]0xE9 + [char]0x6F22 + [char]0x5B57
  Save-Session '01234567-89ab-7def-8000-00000b101010' 'Binary' 4
  Save-Session '01234567-89ab-7def-8000-0000a1234567' 'Older' 3
  Save-Session '01234567-89ab-7def-8000-000012345678' 'Digits' 2
  Save-Session '01234567-89ab-7def-8000-0000f1234567' $title 1

  $env:PI_CODING_AGENT_DIR = "$root\agent"
  $env:PATH = "$bin;$env:PATH"
  # As for a terminal that opens in the project, which has its own node.cmd.
  Set-Location -LiteralPath $project
  # The code page of an old console, whatever this one has.
  try { [Console]::OutputEncoding = [Text.Encoding]::GetEncoding(437) } catch { Write-Host "note  no code page 437: $_" }

  # The line of docs/WINDOWS.md. The ZIP is not on PATH.
  if ($leaf -match '\.ps1$') {
    & $PiHand completions powershell | Out-String | Invoke-Expression
    $guide = & $PiHand completions | Out-String
    $command = "& '" + ($PiHand -replace "'", "''") + "'"
  } else {
    pi-hand completions powershell | Out-String | Invoke-Expression
    $guide = pi-hand completions | Out-String
    $command = 'pi-hand'
  }
  $wanted = "  $command completions powershell | Out-String | Invoke-Expression"
  Report 'the guide has the line for the profile' (@($guide -split '\r?\n') -contains $wanted) $wanted $guide
  # Only now: the user's own . would let PowerShell take the pi-hand.cmd of the project.
  $env:PATH = ".;$env:PATH"

  $names = @('pi-hand')
  if ($leaf -match '\.cmd$') { $names += 'pi-hand.cmd' }
  if (Test-Path -LiteralPath "$bin\ph.cmd") { $names += 'ph', 'ph.cmd' } else { Write-Host 'note  no ph.cmd beside it: ph is not checked' }
  $sessions = 'f1234567', "'12345678'", 'a1234567', "'0b101010'"
  $shells = 'bash', 'zsh', 'fish', 'powershell'
  foreach ($name in $names) {
    Test-Tab "$name res" 'resume'
    Test-Has "$name " 'continue'
    # 5.1 does not ask a native completer there.
    if ($PSVersionTable.PSVersion.Major -lt 6) {
      Test-Tab "$name -" @()
      Test-Tab "$name --" @()
    } else {
      Test-Has "$name -" '--model'
      Test-Has "$name --" '--model'
    }
    Test-Tab "$name --thi" '--thinking'
    Test-Tab "$name resume " $sessions
  }
  $quoted = "& '" + ($PiHand -replace "'", "''") + "'"
  Test-Tab "$quoted res" 'resume'
  Test-Tab 'pi-hand completions ' $shells
  Test-Tab 'pi-hand resume f' 'f1234567'
  Test-Tab 'pi-hand resume 1' "'12345678'"
  Test-Tab 'pi-hand resume 0' "'0b101010'"
  Test-Tab 'pi-hand wasm resume a' 'a1234567'
  Test-Tab 'pi-hand resume f1234567 --thinking h' 'high'
  Test-Tab 'cd .; pi-hand res' 'resume'
  Test-Tab 'pi-hand res | Out-Null' 'resume' 11
  # Words that would act in cmd.exe or in PowerShell, and an empty one.
  Test-Tab "pi-hand --model 'a`" & echo.>ran & `"' --thinking h" 'high'
  Test-Tab 'pi-hand --model "%PATH% ^& | <x>" --thinking h' 'high'
  Test-Tab 'pi-hand --model $(New-Item ran) --thinking h' 'high'
  Test-Tab "pi-hand --model '' --thinking h" 'high'
  Test-Tab "pi-hand --model '$([char]0x6F22)' --thinking h" 'high'
  # Files are PowerShell's own, and come only there.
  Test-Tab 'pi-hand --config pl' '.\plain.toml'
  Test-Tab 'pi-hand --config some' "'.\some file.toml'"
  Test-Tab 'pi-hand --session pl' '.\plain.toml'
  Test-Tab 'pi-hand --model pl' @()
  Test-Tab 'pi-hand nope ' @()
  Test-Tab 'pi-hand login ' @()
  # Programs that are not asked, or that do not know the question.
  Test-Tab '.\pi-hand.cmd res' @()
  Test-Tab "& '$root\old\pi-hand.cmd' res" @()
  Test-Tab "& '$root\none\pi-hand.cmd' res" @()

  $first = @(Get-Tab 'pi-hand resume f')[0]
  $start = $title + ' ' + [char]0xB7 + ' '
  Report 'the tooltip is the title and the age' ($first -and $first.ToolTip.StartsWith($start, 'Ordinal')) $start "$($first.ToolTip)"
  Report 'the list shows the ID, the title and the age' ($first -and $first.ListItemText -ceq "f1234567  $($first.ToolTip)") "f1234567  $start" "$($first.ListItemText)"
  $plain = @(Get-Tab 'pi-hand --thinking h')[0]
  Report 'without a title, the tooltip is the value' ($plain -and $plain.ToolTip -ceq 'high') 'high' "$($plain.ToolTip)"

  Test-State

  $path = $env:PATH
  $env:PATH = "$root\foreign;$path"
  Test-Tab 'ph res' @()
  $env:PATH = $path
  function global:ph { }
  Test-Tab 'ph res' @()
  Remove-Item Function:\ph

  $ran = @('ran' | Where-Object { (Test-Path -LiteralPath "$root\$_") -or (Test-Path -LiteralPath "$project\$_") })
  Report 'nothing of the project, of a word or of another ph ran' ($ran.Count -eq 0) 'no file ran' 'a file ran'
  $files = @(Get-ChildItem -LiteralPath $project -Force | ForEach-Object { $_.Name } | Sort-Object) -join ', '
  $wanted = @('node.bat', 'node.cmd', 'ph.cmd', 'pi-hand.cmd', 'plain.toml', 'some file.toml' | Sort-Object) -join ', '
  Report 'nothing was written in the project' ($files -ceq $wanted) $wanted $files
} catch {
  Report 'the checks ran to their end' $false 'no error' "$_ $($_.InvocationInfo.PositionMessage)"
} finally {
  $env:PATH = $oldPath
  $env:PI_CODING_AGENT_DIR = $oldAgent
  try { [Console]::OutputEncoding = $oldEncoding } catch { }
  Set-Location -LiteralPath $bin
  Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
}
Write-Host "$script:passed passed, $script:failed failed"
if ($script:failed) { exit 1 }
exit 0
