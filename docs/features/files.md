# Files and pictures

Find a file without leaving the prompt, and show the model a picture.

## Turn it on

It is on by default. Pictures show in terminals that can draw them, such as Ghostty and Kitty. Windows Terminal shows a small preview, and others a label.

## Use it

| To | Do this |
| --- | --- |
| find a file | type `@` and part of its name, then Enter |
| attach a picture | `/image PATH` |
| paste a picture | Ctrl+V |
| remove attached pictures | `/detach`, or `/detach 2` for the second |
| look at a picture yourself | `/preview PATH`, then Ctrl+P |

- `@` puts only the path into your prompt, not what is in the file.
- Attached pictures go to the model with your next message. `/preview` sends nothing.
- In a project that you trust, you can also ask the model to show a picture in the chat.

## More

- [Back to the README](../../README.md)
- [Find a file](../CLIENT.md#find-a-file): folders, spaces and hidden files
- [Pictures](../CLIENT.md#controls): sizes, formats and terminals
- [Windows](../WINDOWS.md#windows-terminal-shortcuts-and-pictures): pasting and previews
