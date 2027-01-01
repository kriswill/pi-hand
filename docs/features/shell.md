# Shell commands

Run a shell command from the prompt. You decide whether the model sees the result.

On by default. When pi-hand is idle, outside the demo, type `!` to see the sharing hint. Enter runs the command with your permissions without starting a model turn.

Pi can save both forms locally. Don’t enter secrets.

| Type | What happens |
| --- | --- |
| `!git status` | Run now; the model sees the command and output with your next message |
| `!!git status` | Run now; neither goes to the model |
| `!zsh: pwd` | Run once in Zsh and share the result |
| `!!pwsh: Get-Location` | Run once in PowerShell 7 without sharing it with the model |

Press Esc to cancel. Click folded output to expand it.

[Sharing and privacy](../CLIENT.md#running-bash-yourself) · [Other shells](../CLIENT.md#choose-a-shell-for-one-command) · [Back to Features](../../README.md#features)
