import { present } from "../src/values.ts";
import type { Workspace } from "../src/client-channel.ts";
// Operator-only, process-local checkpoints. Never traverse workspace links or
// write through an existing file. Keep the displaced version on successful undo.
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

const token = () => randomBytes(6).toString("hex");
const limit = 64 * 1024;
function read(path: string) {
  if (!lstatSync(path).isFile() || realpathSync(path) !== path) {
    throw Error("Expected a regular file without symbolic links.");
  }
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW,
  );
  try {
    const info = fstatSync(fd, { bigint: true });
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      info.size > BigInt(limit) ||
      info.uid !== BigInt(present(process.getuid)()) ||
      Number(info.mode) & 0o7000
    ) {
      throw Error(
        "Expected a single-link owned text file, at most 64 KiB, without special mode bits.",
      );
    }
    const data = readFileSync(fd);
    const text = data.toString("utf8");
    if (
      data.length !== Number(info.size) ||
      !data.equals(Buffer.from(text)) ||
      /(?![\t\n])[\p{Cf}\p{Zl}\p{Zp}\p{Cc}]/u.test(
        text.replaceAll("\r\n", "\n"),
      )
    ) {
      throw Error("Only stable UTF-8 text is supported.");
    }
    return {
      text,
      mode: Number(info.mode) & 0o777,
      key: `${info.dev}:${info.ino}:${info.mtimeNs}:${info.mode}`,
    };
  } finally {
    closeSync(fd);
  }
}
type Version = ReturnType<typeof read>;
function matches(a: Version, b: Version) {
  return a.key === b.key && a.text === b.text;
}
// ASCII-only escaped source rows survive terminal word-wrap without hiding
// whitespace, lookalikes or combining characters. Literal backslashes double.
const literal = (s: string) =>
  JSON.stringify(s).replaceAll(
    /[^!-~]/g,
    (c) => String.raw`\u` + c.charCodeAt(0).toString(16).padStart(4, "0"),
  );
function diff(before: Version, after: Version) {
  const a = before.text.split("\n"),
    b = after.text.split("\n");
  let i = 0,
    j = 0;
  while (i < a.length && a[i] === b[i]) {
    i++;
  }
  while (
    j < Math.min(a.length, b.length) - i &&
    a[a.length - j - 1] === b[b.length - j - 1]
  ) {
    j++;
  }
  // One contiguous hunk, including unchanged lines between separated changes.
  const rows = [
    `@@ line ${i + 1} (escaped) @@`,
    ...a.slice(i, a.length - j).map((s) => `- ${literal(s)}`),
    ...b.slice(i, b.length - j).map((s) => `+ ${literal(s)}`),
  ];
  if (before.mode !== after.mode) {
    rows.unshift(`Mode ${before.mode.toString(8)} → ${after.mode.toString(8)}`);
  }
  return rows.join("\n");
}
export class Checkpoint {
  private base?: { file: string; path: string; version: Version };
  private review?: { version: Version; code: string };
  private readonly root: string;
  constructor(root: string) {
    this.root = realpathSync(root);
  }
  allows(grant: Workspace | undefined, session: string | undefined) {
    if (!grant || !session) {
      return false;
    }
    try {
      return (
        grant.id === session &&
        grant.cwd === this.root &&
        realpathSync(this.root) === this.root
      );
    } catch {
      return false;
    }
  }
  clear() {
    this.base = undefined;
    this.review = undefined;
  }
  get active() {
    return !!this.base;
  }
  private create(arg: string) {
    if (!arg) {
      return this.base
        ? `Checkpoint: ${this.base.file}. /diff to review, /discard to forget.`
        : "Use /checkpoint relative/path before making changes.";
    }
    if (this.base) {
      throw Error("Use /discard to forget the current checkpoint first.");
    }
    if (
      !arg.split("/").every((s) => /^[\w][\w. -]*$/.test(s) && !s.endsWith(" "))
    ) {
      throw Error("Use a non-hidden project-relative file path.");
    }
    const path = resolve(this.root, arg);
    this.base = { file: arg, path, version: read(path) };
    return `Checkpoint saved in memory: ${arg}. Use /diff after changes.`;
  }
  command(cmd: string, arg: string) {
    if (cmd === "/checkpoint") {
      return this.create(arg);
    }
    if (cmd === "/discard") {
      this.clear();
      return "Checkpoint forgotten. No files changed.";
    }
    if (!this.base) {
      throw Error("No checkpoint. Use /checkpoint relative/path first.");
    }
    const { file, path, version } = this.base;
    const approval = this.review;
    this.review = undefined;
    const current = read(path);
    if (cmd === "/diff") {
      if (current.text === version.text && current.mode === version.mode) {
        return `Unchanged: ${file}`;
      }
      const code = token();
      this.review = { version: current, code };
      return `${literal(file)} · all changes since checkpoint, including yours\n${diff(version, current)}\nRestore checkpoint and retain current file in a private backup: /undo ${code}`;
    }
    if (
      cmd !== "/undo" ||
      !approval ||
      approval.code !== arg ||
      !matches(current, approval.version)
    ) {
      throw Error(
        "Missing or stale confirmation. Run /diff and check all changes first.",
      );
    }
    return this.restore(file, path, version, current);
  }
  private restore(
    file: string,
    path: string,
    version: ReturnType<typeof read>,
    current: ReturnType<typeof read>,
  ) {
    const folder = join(this.root, `.pi-hand-${token()}`),
      backup = join(folder, "before-undo"),
      replacement = join(folder, "restored");
    mkdirSync(folder, { mode: 0o700 });
    const fd = openSync(replacement, "wx", 0o600);
    try {
      writeFileSync(fd, version.text);
      fchmodSync(fd, version.mode);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (!matches(read(path), current)) {
      throw Error("File changed during undo; stopped.");
    }
    renameSync(path, backup);
    try {
      if (!matches(read(backup), current)) {
        throw Error("Concurrent change");
      }
      // link fails if another writer has already recreated the destination.
      linkSync(replacement, path);
    } catch {
      throw Error(
        `Conflict; no overwrite. Inspect ${backup} and ${replacement} before continuing.`,
      );
    }
    this.clear();
    unlinkSync(replacement);
    return `Restored ${file}. Displaced version: ${backup}`;
  }
}
