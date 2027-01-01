# Settings

Save startup options instead of typing them every time you run `pi-hand`.

Run `pi-hand config show` in your shell to see which settings apply and where they come from. No settings file is required.

## Require approval for context edits

For one launch, run `pi-hand --hand-confirm-edits`.

From the release after 0.7.1, you can save this preference and check it:

```sh
pi-hand config set edits confirm
pi-hand config get edits
```

Look for `confirm`. On your next launch, pi-hand will ask before applying the model’s [context edits](context.md). This doesn’t control file changes.

To block model context edits, set `edits` to `off`. To remove your preference, run `pi-hand config unset edits`. The built-in default is `auto`.

## Choose how the model treats large outputs

From the release after 0.7.1, run `pi-hand strategy selective` to let the model shorten or drop a [large output](context.md#large-outputs) as soon as it arrives. The model shortens or drops outputs by itself only while `edits` is `auto`, the built-in value. `pi-hand strategy` shows which strategy is in use. To go back to the built-in one, run `pi-hand strategy passive`.

## Other startup options

Replace `NAME` in `pi-hand config set NAME on` with a switch below. Use `off` to disable it:

- `wasm`: try the [next client](next-client.md).
- `telemetry`: send [counters](counters.md) to compatible models in trusted projects.
- `feedback`: when telemetry is inactive, add a context estimate to eligible Bash results.

A command-line flag overrides the saved value for that launch.

[Settings files](../CLIENT.md#which-file-applies) · [All settings](../CLIENT.md#change-a-setting) · [Windows](../WINDOWS.md#settings) · [Back to Features](../../README.md#features)
