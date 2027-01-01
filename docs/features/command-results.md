# Command results

Each command that the model runs is one line: what it was for, and how it ended. The command and its output unfold below it.

## Turn it on

It is on by default, and there is no setting for it.

## Use it

| You see | It means |
| --- | --- |
| `$` | not finished yet |
| `✓` | succeeded |
| `⊘` | failed or was refused |
| `■` | interrupted |

- **Open one result:** click its line.
- **Open or close all:** Ctrl+O.
- **Copy the command or the output:** open the result and click `⧉`.
- **Stop a run:** Esc.

While the model works, the status line shows the time and the tokens of this turn: `↑` is new to the model, `cached` is what the provider had kept, and `↓` came from the model.

## More

- [Back to the README](../../README.md)
- [How results are made](../M3.md#default-evidence-view-and-bash-results): one result for each command, and what the model sees
- [Colors in commands](../CLIENT.md#syntax-highlighting): and copying
- [All keys](../CLIENT.md#controls)
