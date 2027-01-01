# Commands and Tab

The first word after `pi-hand` says what to do. Tab completes it in your shell.

## Turn it on

From the release after 0.7.1, the commands work at once, and `ph` is short for `pi-hand`.

Tab needs one line in the settings of your shell. `pi-hand completions` shows the line for bash, zsh, fish and PowerShell.

## Use it

| Type | What it does |
| --- | --- |
| `ph help` | shows all commands on one page |
| `ph continue` | goes on with the latest session |
| `ph resume` | lists saved sessions to pick from |
| `ph login` | connects a provider |
| `ph resume` and a space, then Tab | completes the ID of a session |
| `ph help flags` | lists the options, such as `--model ID` |

In a session, type `/` for its commands and `?` for the keys.

## More

- [Back to the README](../../README.md)
- [All commands](../CLIENT.md#commands): and how options go with them
- [Tab completion](../CLIENT.md#tab-completion): the line for each shell
- [Tab in PowerShell](../WINDOWS.md#tab-completion): opening `$PROFILE`
- [Commands in a session](../CLIENT.md#command-discovery)
