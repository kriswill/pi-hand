# Copy

Copy a reply, a code block or a table as it was written, without line breaks and lines from the screen.

## Turn it on

It is on by default, and there is no setting for it.

## Use it

| Click | You get |
| --- | --- |
| `md ⧉` | the whole reply, as Markdown |
| `code ⧉` | one code block, also if it is folded |
| `table ⧉` | one table, as Markdown |
| `image ⧉` | the original picture, on Linux with `wl-copy` or `xclip` |
| `⧉` in an open command result | the command or its output |

- **Without a mouse:** `/copy`, type to filter, then Enter.
- **Some text only:** drag over it. It is copied when you release the mouse.

The sign lights up under the mouse, if the terminal supports it. A check mark says that the clipboard program took the text. Over a remote connection, pi-hand cannot tell whether it arrived.

## More

- [Back to the README](../../README.md)
- [What is copied](../CLIENT.md#syntax-highlighting): folded and shortened text, and pictures
- [All keys](../CLIENT.md#controls): selecting text
- [Windows](../WINDOWS.md#copy-and-stop): what Ctrl+C does there
