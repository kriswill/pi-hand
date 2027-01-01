# Waiting prompts

Write the next prompt while the model works. It waits, and you can still change it.

## Turn it on

It is always on.

## Use it

While the model works:

| Key | What it does |
| --- | --- |
| Enter | sends your prompt into the current run |
| Alt+Enter, or Ctrl+Q on Windows and WSL | sends it after the run |
| ↑ in an empty editor | takes waiting prompts back, to review them |
| Esc | stops the run; prompts then wait until you send the next one |

If only one prompt waits, ↑ puts it back into the editor. Otherwise a list opens:

| Key in the list | What it does |
| --- | --- |
| Enter | edit the prompt |
| Delete | remove it |
| Alt+↑ and Alt+↓ | move it |
| Ctrl+Z | undo |
| Esc | close the list and keep the changes |

## More

- [Back to the README](../../README.md)
- [Waiting prompts](../CLIENT.md#waiting-prompts): pictures, and when prompts are held
- [Windows](../WINDOWS.md#follow-ups-and-new-lines): Ctrl+Q and new lines
