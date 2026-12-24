// Bounded reads of one regular file. Messages name the rule, never the contents.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import type { BigIntStats } from "node:fs";
import { homedir } from "node:os";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { field } from "../src/values.ts";

export class ConfigProblem extends Error {
  constructor(
    message: string,
    readonly missing = false,
  ) {
    super(message);
  }
  static is(value: unknown): value is ConfigProblem {
    return (
      typeof value === "object" &&
      value !== null &&
      Object.prototype.isPrototypeOf.call(this.prototype, value)
    );
  }
}
function need(ok: boolean, message: string) {
  if (!ok) {
    throw new ConfigProblem(message);
  }
}
export const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");
function within(parent: string, path: string) {
  const name = relative(parent, path);
  return name !== ".." && !name.startsWith(".." + sep) && !isAbsolute(name);
}
// Paths can contain anything a repository chooses to put in them.
export const printable = (path: string) =>
  path.replaceAll(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, "�");
export type Kind = "selected" | "personal" | "project";
const owner = BigInt(process.getuid?.() ?? -1);

function real(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}
function stat(path: string) {
  try {
    return lstatSync(path, { bigint: true });
  } catch (error) {
    const code = field(error, "code");
    throw code === "ENOENT" || code === "ENOTDIR"
      ? new ConfigProblem("file not found", true)
      : new ConfigProblem("cannot be read; check its permissions");
  }
}
// From the user's home (or configured root) down. Others must not be able to
// swap a directory. Contents are not secret, so ordinary 0755 is fine.
export function checkOwned(dir: string, root = dirname(dir)) {
  const home = real(homedir());
  let part = home && within(home, dir) ? home : root;
  for (const child of ["", ...relative(part, dir).split(sep)]) {
    part = join(part, child);
    const s = stat(part);
    const name = `directory ${printable(part)}`;
    need(s.isDirectory(), `${name} is a link or special file`);
    need(s.uid === owner, `${name} is not owned by you`);
    need(
      (s.mode & 0o022n) === 0n,
      `${name} can be changed by other users; remove group/other write access`,
    );
  }
}
function checkFile(s: BigIntStats, kind: Kind) {
  const chosen = kind === "selected";
  need(!s.isSymbolicLink(), "is a link; use a regular file");
  need(s.isFile(), "is not a regular file");
  need(s.size <= 8192n, "is larger than 8 KiB");
  // A deliberate --config may name a root-managed, shared read-only file.
  need(s.uid === owner || (chosen && s.uid === 0n), "is not owned by you");
  need(chosen || s.nlink === 1n, "has more than one hard link");
  // Project contents need approval of these exact bytes instead.
  need(
    kind === "project" || (s.mode & 0o022n) === 0n,
    "can be changed by other users; remove group/other write access",
  );
}
function checkParent(path: string, kind: Kind) {
  if (kind === "personal") {
    checkOwned(dirname(path));
  } else if (kind === "project") {
    need(stat(dirname(path)).isDirectory(), "is inside a linked .pi-hand");
  }
}
function open(path: string) {
  try {
    return openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
  } catch {
    throw new ConfigProblem("cannot be read; check its permissions");
  }
}
// Resolve links above the user's root once, e.g. a relocated home directory.
function canonical(path: string, kind: Kind) {
  if (kind !== "personal") {
    return path;
  }
  const home = homedir();
  const base = within(home, path) ? home : dirname(dirname(path));
  return join(real(base) ?? base, relative(base, path));
}
export function readConfig(name: string, kind: Kind) {
  const path = canonical(name, kind);
  const s = stat(path); // A missing file never fails for its directory's mode.
  checkParent(path, kind);
  checkFile(s, kind);
  const fd = open(path);
  try {
    const changed = "changed while being read; try again";
    const same = (now: BigIntStats) =>
      now.ino === s.ino && now.dev === s.dev && now.ctimeNs === s.ctimeNs;
    need(same(fstatSync(fd, { bigint: true })), changed);
    const buffer = Buffer.alloc(Number(s.size) + 1);
    const n = readSync(fd, buffer, 0, buffer.length, 0);
    need(
      BigInt(n) === s.size && same(fstatSync(fd, { bigint: true })),
      changed,
    );
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        buffer.subarray(0, n),
      );
    } catch {
      throw new ConfigProblem("is not UTF-8 text");
    }
  } finally {
    closeSync(fd);
  }
}
