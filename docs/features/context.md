# Context edits

Omit old command results from future model requests without deleting them from your conversation. This doesn’t undo file changes or erase secrets.

## Who decides?

In trusted projects with Bash and the default prompt, the model can edit its context without asking. To change that, start pi-hand from your shell with one of these commands:

- `pi-hand --hand-confirm-edits` requires approval for model edits.
- `pi-hand --hand-read-only` blocks new model edits and requests for excerpts of omitted results. You can still edit context yourself.

## Large outputs

From the release after 0.7.1, the model can judge each large output as soon as it arrives. To turn this on, run `pi-hand strategy selective` in your shell. The model then sees how big the output is, and can shorten or drop it before its next step. The original stays in your session. The model shortens or drops outputs by itself only while `edits` is `auto`, the built-in value. [How it works](../CLIENT.md#large-outputs)

## Try it

1. When the model is idle and no prompts are queued, type `/context` or press F7 to open **Context Studio**.
2. Use ↑/↓ to select an older Bash result marked **Editable**. The latest turn is protected. Press Enter to inspect it and Esc to return.
3. Press `d` to omit the result or `e` to replace the output with your summary. Review the change, use ←/→ to select **Yes** and press Enter.
4. Press `u` to undo the last edit, or `r` to restore a selected original. Esc closes the list.

[Keys and editable entries](../CLIENT.md#review-working-context) · [Set a default](settings.md) · [Back to Features](../../README.md#features)
