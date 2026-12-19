import assert from 'node:assert/strict';
import { resolve } from 'node:path';

// Use npm's names throughout. Only the Bun compiler spells win32 as windows.
const targets = ['linux-x64','linux-arm64','darwin-arm64','win32-x64','win32-arm64'];
export const host = `${process.platform}-${process.arch}`;
export function nativeBuild(mode, selection = host) {
  assert(['full','trim'].includes(mode), 'Expected full or trim for a native pilot');
  assert(selection === 'all' || targets.includes(selection), `Expected all or ${targets.join(', ')}`);
  return { dest:resolve('dist/native',mode,selection), targets:selection === 'all' ? targets : [selection] };
}
