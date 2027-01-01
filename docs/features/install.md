# Install, update and check

pi-hand comes as one package. Install it with npm or with Bun, not both.

## Turn it on

| With | You need | Command |
| --- | --- | --- |
| npm | Node.js 24 | `npm install -g --ignore-scripts @kriswill/pi-hand` |
| Bun | Linux or macOS, no Node.js | `bun add -g --ignore-scripts @kriswill/pi-hand && bun run pi-hand --setup` |

On Windows, type `npm.cmd` and `pi-hand.cmd` in PowerShell.

`--ignore-scripts` keeps the packages that come along from running programs during the install. pi-hand needs none of them.

## Use it

- **Check it:** `pi-hand --self-test`. It needs no account and no network.
- **Look for an update:** `/update` in a session. It installs nothing.
- **Update:** close all sessions, then `pi-hand --update`. Type `yes` to install.
- **Update by hand:** run the install command again.
- **See which copy runs:** `pi-hand --doctor`.
- **Change from npm to Bun:** `npm uninstall -g @kriswill/pi-hand`, then install with Bun.
- **Change from Bun to npm:** `bun remove -g @kriswill/pi-hand`, then install with npm.

Your sessions and settings stay when you change.

**If the install stops with `EEXIST`:** From the release after 0.7.1, pi-hand also installs the short command `ph`. Something else already has that name. Find out what it is, remove it if you do not need it, and try again. Do not use `--force`: it replaces what is there.

## More

- [Back to the README](../../README.md)
- [Updates](../CLIENT.md#updates): system-wide installs, and turning the check off
- [The self-test](../CLIENT.md#check-the-installation): what it checks
- [Bun installs](../CLIENT.md#bun-global-installs): `Script not found` and other folders
- [npm and Bun](../CLIENT.md#switching-between-npm-and-bun): two copies at once
- [The name `ph`](../CLIENT.md#the-short-name-ph): more about `EEXIST`
- [Windows](../WINDOWS.md): every step in PowerShell
