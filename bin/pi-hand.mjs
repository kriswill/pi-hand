#!/usr/bin/env node
// npm links this file as pi-hand. Resolve Pi beside this package, never via the caller's cwd.
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
const cli = fileURLToPath(new URL('./bundle/cli.js', import.meta.resolve('@earendil-works/pi-coding-agent')));
if (!existsSync(cli)) throw Error('This pi-hand build requires the Pi 1.10.0 npm package.');
process.env.PI_HAND_NATIVE_ENTRY = cli;
if (process.argv[2] === '--self-test') await import('../tests/native-rpc.mjs');
else await import('../tui/main.mjs');
