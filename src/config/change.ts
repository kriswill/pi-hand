// Replaces a settings file by one with another value, or leaves it as it is. What a launch
// would refuse to read is not written either.
import { randomBytes } from "node:crypto";
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { field } from "../values.ts";
import { edited } from "./edit.ts";
import {
  canonical,
  checkOwned,
  ConfigProblem,
  readBytes,
  within,
} from "./file.ts";
import type { Kind } from "./file.ts";

function exists(path: string) {
  try {
    return !!lstatSync(path);
  } catch (error) {
    const code = field(error, "code");
    return code !== "ENOENT" && code !== "ENOTDIR";
  }
}
/** The file as it is, or nothing if there is none. */
function read(path: string, kind: Kind) {
  let bytes: Buffer;
  try {
    bytes = readBytes(path, kind);
  } catch (error) {
    if (ConfigProblem.is(error) && error.missing) {
      return undefined;
    }
    throw error;
  }
  // A named file may be root's or have a second link to be read. Replacing it would
  // change whose it is, or leave the other name with the old text.
  const { uid, nlink } = lstatSync(path);
  if (nlink !== 1) {
    throw new ConfigProblem("has more than one hard link");
  }
  if (process.getuid && uid !== process.getuid()) {
    throw new ConfigProblem("is not owned by you");
  }
  try {
    accessSync(path, constants.W_OK);
  } catch {
    throw new ConfigProblem("is read-only");
  }
  return bytes;
}
function decoded(bytes: Buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    throw new ConfigProblem("is not UTF-8 text");
  }
}
/** Makes the folder, for the user only, unless the way there is one that the reader refuses. */
function makeFolder(dir: string, kind: Kind) {
  let there = dir;
  while (!exists(there) && dirname(there) !== there) {
    there = dirname(there);
  }
  const top = dirname(dir);
  if (kind === "personal" && (there === dir || there === top)) {
    checkOwned(there, top);
  } else if (kind === "personal" && within(homedir(), there)) {
    checkOwned(there, there);
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
}
function writeNew(path: string, text: string, mode: number) {
  const fd = openSync(path, "wx", 0o600);
  try {
    writeFileSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  chmodSync(path, mode);
}
function replace(
  path: string,
  kind: Kind,
  old: Buffer | undefined,
  text: string,
  before: () => void,
) {
  const mode = old ? lstatSync(path).mode & 0o7777 : 0o600;
  if (!old) {
    makeFolder(dirname(path), kind);
  }
  const fresh = join(
    dirname(path),
    `.config-${randomBytes(6).toString("hex")}.toml`,
  );
  try {
    writeNew(fresh, text, mode);
    // All rules for a file hold for the new one, its size included.
    if (readBytes(fresh, kind).toString() !== text) {
      throw new ConfigProblem("could not be written");
    }
    before();
    const now = read(path, kind);
    if (old ? !now?.equals(old) : now) {
      throw new ConfigProblem("has changed in the meantime; try again");
    }
    renameSync(fresh, path);
  } catch (error) {
    rmSync(fresh, { force: true });
    throw error;
  }
}
/** False if the file says so already. `before` runs right before the file is compared
 * with what was read, for a test. */
export async function change(
  name: string,
  kind: Kind,
  key: readonly [string, string],
  value: string | boolean | undefined,
  before = () => {},
) {
  try {
    const path = canonical(name, kind);
    const old = read(path, kind);
    const text = old ? decoded(old) : "";
    const next = await edited(text, key, value);
    if (next === text) {
      return false;
    }
    replace(path, kind, old, next, before);
    return true;
  } catch (error) {
    if (ConfigProblem.is(error) || typeof field(error, "code") !== "string") {
      throw error;
    }
    throw new ConfigProblem(
      `cannot be written (${String(field(error, "code"))})`,
    );
  }
}
