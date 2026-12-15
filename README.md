# pi-hand

[![npm](https://img.shields.io/npm/v/%40kriswill%2Fpi-hand)](https://www.npmjs.com/package/@kriswill/pi-hand)
[![CI](https://github.com/kriswill/pi-hand/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kriswill/pi-hand/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/kriswill/pi-hand/blob/main/LICENSE.md)

pi-hand is a coding terminal for [Pi](https://pi.dev/). **Keep long build logs out of the model’s next request without losing them from your session history.**

![pi-hand reproduces a footer failure, repairs it, trims 300 measurements from working context, compacts the session and passes all three layout checks.](https://raw.githubusercontent.com/kriswill/pi-hand/main/media/demo.gif)

## Quick start

Use Node.js 24, npm and Bash ([Git Bash on Windows](docs/WINDOWS.md)).

```sh
npm install -g @kriswill/pi-hand
pi-hand --demo
```

The offline demo uses scripted replies and runs real Bash commands in a temporary project. No account needed.

Run `pi-hand` in a trusted project to use your Pi profile. Bash can change files. Use `/hand context` to review, exclude or restore older Bash results.

[Terminal guide](docs/CLIENT.md) · [Pi extension](docs/EXTENSION.md) · [Context controls](docs/M3.md) · [Development](docs/DEVELOPMENT.md)

---

Inspired by [Microsoft FreeHand](https://github.com/microsoft/FreeHand) (MIT). Built on [Pi](https://github.com/earendil-works/pi) with AI assistance. Independent of both projects, with no endorsement implied. [MIT license](LICENSE.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)
