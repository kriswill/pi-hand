# Waiting prompts

Queue a follow-up while the model works. You can change it while it’s still waiting.

On by default.

## Send now or later

- **Enter** steers the current run.
- **Alt+Enter** queues a follow-up for after the run. On Windows and WSL, use **Ctrl+Q**.

A count such as `[3 queued] ↑ review` shows what waits.

## Change what waits

Press ↑ with an empty prompt. A single prompt of yours returns **unsent**; send it again when ready. Otherwise a list opens:

- ↑/↓ selects a prompt.
- Enter edits, Enter again saves, Esc cancels the edit.
- Delete removes a prompt.
- Alt+↑/↓ reorders within a group; steering prompts come first.
- Ctrl+Z undoes a list change.
- Esc closes the list. Read its hint: prompts may resume immediately. After a stop, they wait for your next message.

[When queued prompts resume](../CLIENT.md#waiting-prompts) · [Windows keys](../WINDOWS.md#follow-ups-and-new-lines) · [Back to Features](../../README.md#features)
