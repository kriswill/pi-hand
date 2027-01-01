# Sessions

Resume a saved conversation in the same project folder, or try a different approach from an earlier prompt.

On by default. Run `pi-hand --no-session` for an unsaved session.

## In your shell

- `pi-hand --continue`: resume the latest session.
- `pi-hand --resume ID`: reopen a saved session by ID.

If pi-hand prints a resume command on exit, reuse it in the same project folder.

## Inside pi-hand

- `/resume`: choose a saved conversation.
- `/fork`: copy all of it or stop just before a prompt you choose. Forks share your project files.
- `/new`: start a conversation.
- `/rename TITLE`: name this one.
- `/compact`: ask the model to summarize earlier messages. This may cost money.

[Short commands and Tab completion](commands.md) · [Browse sessions](../CLIENT.md#project-sessions-and-file-recovery) · [Forks](../CLIENT.md#forks) · [Compaction costs](../CLIENT.md#compact-the-conversation) · [Back to Features](../../README.md#features)
