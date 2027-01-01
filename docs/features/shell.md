# Your own commands

Run a shell command from the prompt. You decide whether the model sees the result.

## Turn it on

It is on by default, and there is no setting for it.

## Use it

| Type | What happens |
| --- | --- |
| `!git status` | runs now; the model sees the result with your next message |
| `!!git status` | runs now; the model does not see it |
| `!zsh: pwd` | runs this one command in another shell |
| `!!pwsh: Get-Location` | the same, and the model does not see it |

- The line below the prompt says who sees the result before you press Enter.
- Esc stops a command.
- Click a long output to unfold it.

Commands run with your own rights. Both kinds can be saved in the session on your computer, so `!!` does not keep a password secret.

## More

- [Back to the README](../../README.md)
- [Running Bash yourself](../CLIENT.md#running-bash-yourself): what is saved and who can see it
- [Other shells](../CLIENT.md#choose-a-shell-for-one-command): fish, Nushell, PowerShell, cmd
