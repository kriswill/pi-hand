# pi-hand

[![npm](https://img.shields.io/npm/v/%40kriswill%2Fpi-hand)](https://www.npmjs.com/package/@kriswill/pi-hand)
[![Pi Package Catalog](https://img.shields.io/badge/Pi-Package%20Catalog-8062be)](https://pi.dev/packages/@kriswill/pi-hand)
[![CI](https://github.com/kriswill/pi-hand/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kriswill/pi-hand/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE.md)

**Keeps your agent’s head clear without making it forget.**

pi-hand is a terminal for the [Pi](https://pi.dev/) coding agent. It lets the model set old build logs and test output aside, so they stop going along with every message. They stay in your history, and you can bring them back.

[Install](#install) · [Try it offline](#start) · [Features](#features) · [Website](https://pi-hand.dev/)

![Scripted demo: pi-hand repairs a footer, leaves 300 old measurements out of the next request and passes three layout checks.](https://raw.githubusercontent.com/kriswill/pi-hand/main/media/demo.gif)

## Install

Pi is included. Choose one installer. Both need Bash.

**npm**, with Node.js 24 ([on Windows](docs/WINDOWS.md), also Git Bash):

```sh
npm install -g --ignore-scripts @kriswill/pi-hand
```

**Bun** 1.5.0 or later, on Linux or macOS. Run this from your home folder:

```sh
bun add -g --ignore-scripts @kriswill/pi-hand && bun run pi-hand --setup
```

[Updates and help with installing](docs/features/install.md)

**Already using Pi?** To keep its own interface, [install the extension](docs/EXTENSION.md) instead and run `pi --hand`.

## Start

**Try it offline:** `pi-hand --demo` plays a scripted repair. No account needed. Type `/quit` to leave.

**In your project:** run `pi-hand` in a folder you trust. The model can change files there.

Already use Pi? pi-hand uses your Pi profile. If not, sign in with `/login` in a new session, then choose a model with `/model`.

## Features

- [Context edits](docs/features/context.md): the model can leave old command results out of its next requests. Review or undo that in `/context`, or start with `--hand-confirm-edits` to be asked first.
- [Command results](docs/features/command-results.md): see what each command was for and how it ended. Ctrl+O shows the output.
- [Shell commands](docs/features/shell.md): at the pi-hand prompt, `!git status` shares the result with your next message. `!!git status` does not.
- [Waiting prompts](docs/features/waiting-prompts.md): write the next prompts while the model works, and edit, reorder or cancel them.
- [Files and pictures](docs/features/files.md): insert a path with `@`, attach a picture with `/image`.
- [Sessions](docs/features/sessions.md): reopen a conversation, or branch off from an earlier prompt.
- [Copy](docs/features/copy.md): get a reply as Markdown, or only the code.

**Options:** [save startup options](docs/features/settings.md) · [change colors or reduce motion](docs/features/themes.md) · [context counters for the model](docs/features/counters.md) · [preview of the next client](docs/features/next-client.md)

**From the release after 0.7.1:** [short commands and Tab completion](docs/features/commands.md) · [the + menu of herdr](docs/features/herdr.md)

[Terminal guide](docs/CLIENT.md) · [Changelog](docs/CHANGELOG.md)

## Development

[Development guide](docs/DEVELOPMENT.md) · [Specification](docs/SPEC.md) · [Plan](docs/PLAN.md)

## Acknowledgements

pi-hand is an independent project, inspired by [Microsoft FreeHand](https://github.com/microsoft/FreeHand) and built on [Pi](https://github.com/earendil-works/pi) with AI assistance. No endorsement is implied.

## License

[MIT](LICENSE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
