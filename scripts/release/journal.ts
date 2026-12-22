import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { requireThat, versionOf } from "./io.ts";
import type { Evidence } from "./state.ts";
export function location(version: string) {
  const root = process.env.XDG_STATE_HOME || join(homedir(), ".local/state");
  const dir = resolve(root, "pi-hand/releases", versionOf(version));
  requireThat(
    root.startsWith("/") && !dir.startsWith(process.cwd() + "/"),
    "Expected an absolute state directory outside the checkout",
  );
  return dir;
}
export function pending(version: string) {
  return existsSync(join(location(version), "pending.json"));
}
export function directory(version: string) {
  const dir = location(version);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const st = lstatSync(dir);
  requireThat(
    st.isDirectory() && !(st.mode & 0o077) && st.uid === process.getuid?.(),
    "Unsafe private state directory",
  );
  return dir;
}
export function save(dir: string, name: string, body: string) {
  const file = join(dir, name);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, body, { mode: 0o600, flag: "wx" });
  renameSync(tmp, file);
}
export function event(dir: string, action: string, e: Evidence) {
  const file = join(dir, "events.jsonl");
  requireThat(
    !existsSync(file) || lstatSync(file).isFile(),
    "Unsafe event file",
  );
  appendFileSync(
    file,
    JSON.stringify({
      at: new Date().toISOString(),
      action,
      version: e.version,
      commit: e.target ?? e.prHead ?? e.main,
      base: e.main,
      reviewedHead: e.prHead,
      qualification: e.qualified,
      validation: e.validation?.id,
      deployment: e.deployment?.id,
    }) + "\n",
    { mode: 0o600 },
  );
}
// Keep a durable fence across crashes. Never infer that a timed-out write failed.
export function guarded<T>(
  dir: string,
  e: Evidence,
  action: string,
  fn: () => T,
) {
  const lock = join(dir, "pending.json");
  requireThat(
    !existsSync(lock),
    "Unresolved mutation. Inspect pending.json and reconcile before clearing the fence.",
  );
  writeFileSync(
    lock,
    JSON.stringify({
      action,
      version: e.version,
      commit: e.target ?? e.prHead ?? e.main,
      base: e.main,
      reviewedHead: e.prHead,
      at: new Date().toISOString(),
    }),
    { flag: "wx", mode: 0o600, flush: true },
  );
  event(dir, `begin:${action}`, e);
  const result = fn();
  event(dir, `returned:${action}`, e);
  unlinkSync(lock);
  return result;
}
