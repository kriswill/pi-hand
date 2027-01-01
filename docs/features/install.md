# Install, check and update pi-hand

Install the standalone terminal with npm or Bun. Pi is included. Already installed? [Update pi-hand](#update) or [troubleshoot the installation](#troubleshooting).

## Install

Choose one installer. Both need Bash. Keep `--ignore-scripts`: pi-hand doesn’t need dependency install scripts.

**npm** requires Node.js 24. On Windows, pi-hand needs Git Bash.

```sh
npm install -g --ignore-scripts @kriswill/pi-hand
```

In [Windows PowerShell](../WINDOWS.md), use this instead and replace `pi-hand` with `pi-hand.cmd` below:

```powershell
npm.cmd install -g --ignore-scripts @kriswill/pi-hand
```

**Bun 1.5.0 or later** works on Linux and macOS without Node.js. Run both commands from **your home folder** so Bun doesn’t pick a project’s own `pi-hand`.

```sh
bun add -g --ignore-scripts @kriswill/pi-hand && bun run pi-hand --setup
```

## Check the installation

Run `pi-hand --self-test`. It needs no account or network. Then try `pi-hand --demo`. Type `/quit` to exit.

## Update

In pi-hand, `/update` checks for updates without installing them. To install one, close all sessions and run `pi-hand --update` in your shell. Check the version and destination before typing `yes`.

Updating manually? Repeat the install command above, including `--setup` for Bun.

## Troubleshooting

- **Wrong copy?** `pi-hand --doctor` shows which one runs. [Switch installers](../CLIENT.md#switching-between-npm-and-bun) without losing saved sessions.
- **`Script not found`?** [Add Bun’s global bin folder to your PATH](../CLIENT.md#bun-global-installs).
- **`EEXIST`?** Check which name is taken. From the release after 0.7.1 it may be [`ph`](../CLIENT.md#the-short-name-ph), short for `pi-hand`. Don’t use `--force`: it overwrites the existing file.

[What the self-test checks](../CLIENT.md#check-the-installation) · [Update options](../CLIENT.md#updates) · [Back to Install](../../README.md#install)
