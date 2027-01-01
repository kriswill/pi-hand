# Settings

Set once what you would type at every start.

## Turn it on

pi-hand works without settings. Yours are in `~/.config/pi-hand/config.toml`, on Windows in `%APPDATA%\pi-hand\config.toml`.

## Use it

`pi-hand config show` lists your settings and where each one comes from.

From the release after 0.7.1, you can change them without opening the file:

```sh
pi-hand config set edits confirm
pi-hand config get edits
pi-hand config unset edits
```

| Name | Values | What it does |
| --- | --- | --- |
| `edits` | `auto`, `confirm`, `off` | [context changes](context.md) by the model |
| `wasm` | `on`, `off` | starts the [fast client](fast-client.md) |
| `telemetry` | `on`, `off` | sends the model [counters](counters.md) |
| `feedback` | `on`, `off` | shows the model its context use after a command |

A change counts from the next start. An option that you type wins for that start.

## More

- [Back to the README](../../README.md)
- [All settings](../CLIENT.md#settings): the file, and what the model is told
- [Change a setting](../CLIENT.md#change-a-setting): every name and value
- [Which file applies](../CLIENT.md#which-file-applies): a project’s own settings
- [Windows](../WINDOWS.md#settings)
