# pi-hand

[![npm](https://img.shields.io/npm/v/%40kriswill%2Fpi-hand)](https://www.npmjs.com/package/@kriswill/pi-hand)
[![Pi Package Catalog](https://img.shields.io/badge/Pi-Package%20Catalog-8062be)](https://pi.dev/packages/@kriswill/pi-hand)
[![CI](https://github.com/kriswill/pi-hand/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kriswill/pi-hand/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE.md)

A coding terminal for [Pi](https://pi.dev/). **Long command output leaves the model’s context when it is no longer needed, and stays in your history.**

![pi-hand finds a layout failure, repairs it, sets 300 old measurements aside and passes all checks.](https://raw.githubusercontent.com/kriswill/pi-hand/main/media/demo.gif)

## Install

With npm, on Node.js 24:

```sh
npm install -g --ignore-scripts @kriswill/pi-hand
```

Or with Bun, on Linux and macOS:

```sh
bun add -g --ignore-scripts @kriswill/pi-hand && bun run pi-hand --setup
```

On Windows, use npm and [Git Bash](docs/WINDOWS.md). [Updates, checks and problems](docs/features/install.md)

## Start

```sh
pi-hand --demo   # offline, no account needed
pi-hand          # in a project you trust: the model can change files
```

The first time, type `/login` to connect a provider and `/model` to choose a model.

## Features

- [Command results](docs/features/command-results.md): every command has a purpose, an outcome and one line that unfolds.
- [Working context](docs/features/context.md): the model sets old output aside. You can look, undo, or be asked first.
- [Sessions](docs/features/sessions.md): continue, resume, fork and compact.
- [Waiting prompts](docs/features/waiting-prompts.md): write the next prompt while the model works.
- [Your own commands](docs/features/shell.md): `!git status` runs now, and the model sees the result or does not.
- [Files and pictures](docs/features/files.md): `@` finds a file, and pictures show in the terminal.
- [Copy](docs/features/copy.md): a reply, a code block or a table, without the decoration.
- [Commands and Tab](docs/features/commands.md): `ph resume`, `ph help`, and completion in your shell.
- [Settings](docs/features/settings.md): set once what you would type at every start.
- [Themes](docs/features/themes.md): colors and motion.
- [Counters](docs/features/counters.md): show the model its own context use. Off by default.
- [Fast client](docs/features/fast-client.md): a preview that needs less memory.
- [herdr](docs/features/herdr.md): pi-hand in the + menu of the herdr app.
- [Inside Pi](docs/EXTENSION.md): the same tools as an extension, in Pi’s own interface.

Everything in detail: [terminal guide](docs/CLIENT.md) · [website](https://pi-hand.dev/) · [context controls](docs/M3.md) · [changes](docs/CHANGELOG.md)

## Development

`bun install --frozen-lockfile --ignore-scripts`, then `bun start`. [Development guide](docs/DEVELOPMENT.md) · [Specification](docs/SPEC.md) · [Plan](docs/PLAN.md)

## Acknowledgements

Inspired by [Microsoft FreeHand](https://github.com/microsoft/FreeHand) and built on [Pi](https://github.com/earendil-works/pi), with AI assistance. Independent of both projects, with no endorsement implied.

## License

[MIT](LICENSE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
