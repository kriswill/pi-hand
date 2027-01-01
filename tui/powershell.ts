// The script of `completions powershell`, for Windows PowerShell 5.1 and PowerShell 7. Only
// ASCII: 5.1 reads it in the console's old code page.
//
// The typed words go to pi-hand in PI_HAND_WORDS, for tui/complete.ts. As arguments they would
// pass through cmd.exe, which acts on & and %, and 5.1 drops empty ones. Only the new process
// gets that variable, and only its output is read as UTF-8: the user's shell stays as it is.
//
// What it returns:
// - nothing: PowerShell completes as without us, with files for instance;
// - an empty text: no candidates, and no files either. In 5.1, TabExpansion2 throws then
//   ("completionText is null"). At the prompt that shows nothing, which is what we want;
// - candidates. One that does not start with a letter, or with -- and a letter, is quoted:
//   PowerShell could read it as a number, such as 12345678, 1234567d or 0b101010. So is one
//   with any special character.
//
// Like the other scripts it runs only a program with an absolute path, and a ph only if that
// is ours: a shim names its package, and that of Bun does so in a .bunx file beside the .exe.
// cmd.exe and Windows would look for node in the current folder first, which is a project:
// NoDefaultCurrentDirectoryInExePath ends that, and relative folders in PATH are left out.
// A .ps1 is never run, as Windows may forbid it: npm puts a .cmd beside it, and our ZIP says
// in node.txt which Node starts it.
export const powershell = String.raw`Register-ArgumentCompleter -Native -CommandName pi-hand, pi-hand.cmd, pi-hand.ps1, ph, ph.cmd -ScriptBlock {
  param($word, $line, $cursor)
  & {
    Set-StrictMode -Off
    $ErrorActionPreference = 'Stop'
    $errors = $global:Error.Count
    $process = $null
    try {
      $absolute = '^(?:[a-z]:[\\/]|[\\/]{2})'
      $path = @(($env:PATH -replace '"') -split ';' -match $absolute)
      $name = $line.GetCommandName()
      $leaf = $name -replace '^.*[\\/]'
      if ($name -ne $leaf) {
        if ($name -match '^~[\\/]') { $name = $HOME + $name.Substring(1) }
        if ($name -notmatch $absolute) { return '' }
        $places = @($name)
      } else {
        if ((Test-Path -LiteralPath "Alias:\$name") -or (Test-Path -LiteralPath "Function:\$name")) { return }
        $places = @($path | ForEach-Object { $_.TrimEnd('\', '/') + '\' + $name })
      }
      $types = if ($leaf -match '\.(?:cmd|ps1|exe)$') { @('') } else { '.ps1', '.com', '.exe', '.bat', '.cmd' }
      $file = $places | ForEach-Object { foreach ($type in $types) { $_ + $type } } |
        Where-Object { [IO.File]::Exists($_) } | Select-Object -First 1
      if (-not $file) { return '' }
      if ($leaf -match '^ph(?:\.|$)') {
        $shim = $file
        $encoding = [Text.Encoding]::UTF8
        if ($file -match '\.(?:exe|com)$') {
          $shim = [IO.Path]::ChangeExtension($file, '.bunx')
          $encoding = [Text.Encoding]::Unicode
        }
        if (-not [IO.File]::Exists($shim) -or ([IO.FileInfo]$shim).Length -ge 16384) { return }
        if (-not [IO.File]::ReadAllText($shim, $encoding).Contains('pi-hand')) { return }
      }
      $arguments = '--complete powershell'
      if ($file -match '\.ps1$') {
        $folder = [IO.Path]::GetDirectoryName($file)
        $file = [IO.Path]::ChangeExtension($file, '.cmd')
        if (-not [IO.File]::Exists($file)) {
          $file = [IO.File]::ReadAllText("$folder\windows\node.txt")
          if ($file -notmatch $absolute) { return '' }
          $arguments = '"' + $folder + '\windows\start.mjs" ' + $arguments
        }
      }
      $words = @()
      $last = ''
      foreach ($element in @($line.CommandElements | Select-Object -Skip 1)) {
        $extent = $element.Extent
        if ($extent.StartOffset -ge $cursor) { break }
        $text = $extent.Text
        if ($extent.EndOffset -gt $cursor) {
          $last = $text.Substring(0, $cursor - $extent.StartOffset) -replace '^["'']'
          break
        }
        if ($element -is [Management.Automation.Language.StringConstantExpressionAst]) { $text = $element.Value }
        if ($extent.EndOffset -eq $cursor) { $last = $text; break }
        $words += $text
      }
      $start = [Diagnostics.ProcessStartInfo]::new($file, $arguments)
      $start.WorkingDirectory = (Get-Location -PSProvider FileSystem).ProviderPath
      $start.UseShellExecute = $false
      $start.CreateNoWindow = $true
      $start.RedirectStandardInput = $true
      $start.RedirectStandardError = $true
      $start.RedirectStandardOutput = $true
      $start.StandardOutputEncoding = [Text.Encoding]::UTF8
      $environment = $start.EnvironmentVariables
      $environment['PI_HAND_WORDS'] = (@('1') + @($words + $last | ForEach-Object { [Uri]::EscapeDataString($_) })) -join ' '
      $environment['PATH'] = $path -join ';'
      $environment['NoDefaultCurrentDirectoryInExePath'] = '1'
      $environment['BUN_RUNTIME_TRANSPILER_CACHE_PATH'] = '0'
      $process = [Diagnostics.Process]::Start($start)
      $process.StandardInput.Close()
      $process.BeginErrorReadLine()
      $output = $process.StandardOutput.ReadToEndAsync()
      if (-not $output.Wait(5000) -or -not $process.WaitForExit(1000)) {
        $process.Kill()
        return ''
      }
      if ($process.ExitCode -ne 0) { return '' }
      $found = @($output.Result -split '\r?\n' -ne '')
      if ($found.Count -eq 0) { return '' }
      if ($found[0] -eq ':files') { return }
      foreach ($item in $found) {
        $value, $about = $item -split '\t', 2
        $text = $value
        if ($value -notmatch '^(?:--)?[a-z][a-z0-9-]*$') {
          $text = "'" + [Management.Automation.Language.CodeGeneration]::EscapeSingleQuotedStringContent($value) + "'"
        }
        $list = $value
        if ($about) { $list = "$value  $about" } else { $about = $value }
        [Management.Automation.CompletionResult]::new($text, $list, 'ParameterValue', $about)
      }
    } catch {
      ''
    } finally {
      if ($process) { $process.Dispose() }
      while ($global:Error.Count -gt $errors) { $global:Error.RemoveAt(0) }
    }
  }
}`;
