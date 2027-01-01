# Sessions

pi-hand saves your conversations for each project folder. You can go on with one later, or try another way in a copy.

## Turn it on

It is on by default. `pi-hand --no-session` starts one that is not saved.

## Use it

| To | Type |
| --- | --- |
| go on with the latest session | `pi-hand --continue` |
| open a certain one | `pi-hand --resume ID`; pi-hand prints this line when you quit |
| pick from a list | `/resume` |
| copy the conversation, whole or up to a prompt | `/fork` |
| shorten a long conversation to a summary | `/compact`, or `/compact keep the test results` |
| start a new one, or name this one | `/new`, `/rename TITLE` |

A fork copies the conversation, not your files.

From the release after 0.7.1, `pi-hand continue` and `pi-hand resume` work too.

## More

- [Back to the README](../../README.md)
- [The list of sessions](../CLIENT.md#project-sessions-and-file-recovery): filter and preview
- [Forks](../CLIENT.md#forks): names, and what comes back to the editor
- [Compact](../CLIENT.md#compact-the-conversation): cancel it, and what it costs
