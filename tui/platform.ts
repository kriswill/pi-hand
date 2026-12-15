import { homedir } from 'node:os';
import { existsSync, writeFileSync } from 'node:fs';
import { join, win32, posix } from 'node:path';

const nativeEntry = process.env.PI_HAND_NATIVE_ENTRY;
if (typeof Bun === 'undefined') delete process.env.PI_HAND_NATIVE_ENTRY;

// Use the actual CLI entry point instead of passing arguments through a .cmd
// shim. Keep PATH-based Pi selection unchanged on Linux and macOS.
export function backend(host = 'pi') {
  if (typeof Bun !== 'undefined') return { bin: host };
  if (!nativeEntry) throw Error('Launch through the installed Windows client.');
  return { bin: process.execPath, entry: nativeEntry };
}

// No real provider, user settings or login environment in the demo/guest probe.
export function isolatedEnv(home: string, agent: string, windows = process.platform === 'win32') {
  const env: NodeJS.ProcessEnv = { HOME:home, TMPDIR:home, PATH:process.env.PATH,
    PI_CODING_AGENT_DIR:agent, PI_OFFLINE:'1' };
  if (windows) {
    for (const key of ['SystemRoot','WINDIR','ComSpec','PATHEXT','ProgramFiles','ProgramFiles(x86)','ProgramW6432','PROCESSOR_ARCHITECTURE']) {
      if (process.env[key]) env[key] = process.env[key];
    }
    Object.assign(env, { USERPROFILE:home, APPDATA:home, LOCALAPPDATA:home, TEMP:home, TMP:home });
  }
  return env;
}

// Drive-absolute paths only. Never interpret pasted names as UNC/device paths,
// alternate streams or implicitly relative to another drive's current directory.
export function drivePath(path: string) {
  return /^[a-z]:[\\/]/i.test(path) && !/[:*?"<>|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path.slice(2));
}

export function resumeCommand(root:string, file:string, windows = process.platform === 'win32', npm = false) {
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(root + file)) return;
  if (windows) {
    // PowerShell treats curly quotes as syntax too. Skip ambiguous hints.
    if (!drivePath(root) || !drivePath(file) || /[\u2018-\u201b]/u.test(root + file)) return;
    const quote = (s:string) => "'" + s.replaceAll("'", "''") + "'";
    const launcher = npm ? `node ${quote(win32.join(root,'bin','pi-hand.mjs'))}` : `& ${quote(win32.join(root,'pi-hand.ps1'))}`;
    return `${launcher} --session ${quote(file)}`;
  }
  const quote = (s:string) => "'" + s.replaceAll("'", "'\\''") + "'";
  const launcher = npm ? `node ${quote(posix.join(root,'bin','pi-hand.mjs'))}` : quote(join(root,'pi-hand'));
  return `${launcher} --session ${quote(file)}`;
}

// Pi's official installer optionally provisions Portable Git outside PATH.
// Carry just that shell choice into the disposable demo, not the real profile.
export function fixtureShell(agent: string, settings: Record<string,unknown> = {}) {
  const shellPath = join(homedir(), '.pi', 'agent', 'win-git-bash', 'bin', 'bash.exe');
  if (process.platform === 'win32' && existsSync(shellPath)) settings.shellPath = shellPath;
  if (Object.keys(settings).length) writeFileSync(join(agent,'settings.json'), JSON.stringify(settings), {flag:'wx'});
}
