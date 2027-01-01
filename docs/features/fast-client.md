# Fast client

A preview of the next pi-hand terminal. It is made to look and work like today’s, and uses less memory in long sessions.

## Turn it on

For one start:

```sh
pi-hand --wasm
```

For every start, put this into your [settings file](settings.md):

```toml
[client]
wasm = true
```

`pi-hand --no-wasm` then starts today’s client once.

## Use it

Sessions, settings and sign-in are the same in both, so you can go back and forth. To try it without an account, type `pi-hand --wasm --demo`.

In the fast client you can also:

- **Select in the prompt:** drag, double click, or Shift with the arrows.
- **Cut, copy and paste there:** Ctrl+X, Ctrl+C and Ctrl+V.
- **Undo and redo there:** Ctrl+Z and Ctrl+Y.
- **See formulas in color.**

## More

- [Back to the README](../../README.md)
- [Choose the client](../CLIENT.md#choose-the-client): which choice wins
- [Start and stop](../CLIENT.md#start-and-stop): formulas, and copying pictures
- [All keys](../CLIENT.md#controls): those with `--wasm` are marked
- [How it is built](../DEVELOPMENT.md#the-new-client)
