# Command results

See why the model ran a command and how it ended.

On by default. Click a command’s description to inspect the command and output, or press Ctrl+O to expand or collapse all results.

| Symbol | Meaning |
| --- | --- |
| `$` | Waiting for a result |
| `✓` | Succeeded |
| `⊘` | Failed or was refused |
| `■` | Interrupted |

Click `⧉` beside the command or output to [copy it](copy.md). Press Esc to stop the run.

When there’s room, the status line shows elapsed time and reported tokens for this turn:

- `↑`: fresh input
- `cached`: input read from cache
- `written`: input added to cache
- `↓`: output

[Run your own commands](shell.md) · [How scripts and pipelines are grouped](../M3.md#default-evidence-view-and-bash-results) · [Back to Features](../../README.md#features)
