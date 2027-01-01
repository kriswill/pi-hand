# Working context

The model sets aside command output that it no longer needs, so later requests are smaller. Your history keeps everything.

## Turn it on

It is on by default in projects that you trust. To change that for one start:

- `pi-hand --hand-confirm-edits` asks you before each change.
- `pi-hand --hand-read-only` stops the model from changing its context.

## Use it

Open the Context Studio with `/context` or F7 when the model is idle. It lists what the model gets.

| Key | What it does |
| --- | --- |
| `z` | largest entry first |
| Enter | read the whole entry |
| `d` | leave the entry out |
| `e` | write a summary in place of the output |
| `s` | let the model write that summary; asks first |
| `r` | bring the original back |
| `u` | undo the last change |


## More

- [Back to the README](../../README.md)
- [Context Studio](../CLIENT.md#review-working-context): all keys, and what can be edited
- [Edits by the model](../M3.md#model-edits-and-optional-confirmation): the rules
- [Set it once](../CLIENT.md#set-once-what-would-need-an-option): from the release after 0.7.1
- [Compact](../CLIENT.md#compact-the-conversation): summarize the whole conversation
