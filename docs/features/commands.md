# Short commands and Tab completion

Start pi-hand with fewer keys, and let Tab fill in commands, options and saved sessions.

From the release after 0.7.1, npm and Bun installs include `ph`, short for `pi-hand`.

## Short commands

- `ph continue`: resume the latest session in this folder.
- `ph resume`: choose a saved session.
- `ph login`: open the sign-in menu in a new session.
- `ph help`: show a one-page summary of the commands.
- `ph help flags`: list the options, such as `--model ID`.

Inside pi-hand, type `/` for commands or `?` on an empty line for shortcuts.

## Enable Tab completion

1. Run `pi-hand completions`.
2. Add the line for your shell to its settings and open a new shell.
3. Type `ph resume`, a space and Tab to see saved sessions.

[Shell setup](../CLIENT.md#tab-completion) · [PowerShell profile](../WINDOWS.md#tab-completion) · [Commands and options](../CLIENT.md#commands) · [Back to Features](../../README.md#features)
