// Saved sessions: this reads the files, and sessions.wasm says what is in them. Agrees with
// blood/client/host.blood.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
} from "node:fs";
import { dirname, join, normalize } from "node:path";
import { field, objectJSON } from "../src/values.ts";
import type { JsonObject } from "../src/values.ts";
import type { Blood } from "./wasm-module.ts";

const piece = 1_048_576;
const windows = process.platform === "win32";
/** Windows ignores case. */
export function samePath(a: string, b: string) {
  const [left, right] = [normalize(a), normalize(b)];
  return windows ? left.toLowerCase() === right.toLowerCase() : left === right;
}
/** Changes when the file does. Fails for a link: Pi's own files are not links. */
export function stampOf(path: string) {
  const info = lstatSync(path, { bigint: true });
  // Not the native one: on Windows that also writes out short names such as RUNNER~1.
  const real = realpathSync(path);
  if (!info.isFile() || info.nlink !== 1n || !samePath(real, path)) {
    throw Error("Not a regular session file");
  }
  return [info.dev, info.ino, info.ctimeNs, info.mtimeNs, info.size].join(":");
}
/** What a file says, or its first entries. Follows no link and does not wait on a pipe. */
export function read(blood: Blood, path: string, limit = 0): JsonObject {
  // Windows has neither flag, and then they are 0.
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = constants;
  const fd = openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  const id = blood.long("scan_open", limit);
  try {
    const info = fstatSync(fd);
    if (!info.isFile()) {
      throw Error("Not a regular session file");
    }
    const bytes = Buffer.allocUnsafe(limit ? 65_536 : piece);
    for (let done = false; !done;) {
      const length = readSync(fd, bytes);
      done =
        !length ||
        blood.lend(bytes.subarray(0, length), (at) =>
          blood.number("scan_feed", id, at, length),
        ) !== 0;
    }
    return objectJSON(
      blood.told((to, room) =>
        blood.number("scan_facts", id, info.mtimeMs, to, room),
      ),
    );
  } finally {
    blood.number("scan_close", id);
    closeSync(fd);
  }
}

export type Found = {
  ok: boolean;
  names: Array<string>;
  nested: Array<string>;
  facts: Array<JsonObject>;
  text: string;
  data: string;
  mime: string;
  keeps: boolean;
};
export const nothing: Found = {
  ok: false,
  names: [],
  nested: [],
  facts: [],
  text: "",
  data: "",
  mime: "",
  keeps: false,
};
/** A folder that is not there has no sessions. Another one that cannot be read is a failure. */
function namesIn(folder: string) {
  try {
    return readdirSync(folder);
  } catch (error) {
    if (field(error, "code") === "ENOENT") {
      return [];
    }
    throw error;
  }
}
/** Every session in a folder. One that cannot be read is left out. */
export function sessions(blood: Blood, folder: string): Found {
  const names = namesIn(folder);
  const facts = names.flatMap((name) => {
    if (!name.endsWith(".jsonl")) {
      return [];
    }
    const path = join(folder, name);
    try {
      // First: a change while it is read is a change.
      const stamp = stampOf(path);
      return [{ ...read(blood, path), path, stamp }];
    } catch {
      return [];
    }
  });
  return { ...nothing, ok: true, names, facts };
}
/** A session, and what it was opened from if that is beside it. */
export function describe(blood: Blood, path: string): Found {
  const names = namesIn(dirname(path));
  const facts: Array<JsonObject> = [];
  try {
    facts.push({ ...read(blood, path, 2), path });
    const parent = facts[0]?.parent;
    if (
      typeof parent === "string" &&
      parent &&
      normalize(dirname(parent)) === normalize(dirname(path))
    ) {
      facts.push({ ...read(blood, parent), path: normalize(parent) });
    }
  } catch {
    // The overview then says less.
  }
  return { ...nothing, ok: true, names, facts };
}
/** The file and ID that `--resume` names in this project. */
export function resume(blood: Blood, folder: string, wanted: string) {
  const request = new TextEncoder().encode(
    JSON.stringify({ names: namesIn(folder), wanted }),
  );
  const found = objectJSON(
    blood.lend(request, (at) =>
      blood.told((to, room) =>
        blood.number("sessions_match", at, request.length, to, room),
      ),
    ),
  );
  const [file, id, why] = ["file", "id", "why"].map((key) =>
    String(found[key]),
  );
  const path = join(folder, file ?? "");
  if (!file || !opens(blood, path, id ?? "")) {
    throw Error(why);
  }
  return { path, id: id ?? "" };
}
/** The short ID that finds this very file again, or nothing. */
export function shortFor(
  blood: Blood,
  folder: string,
  { file, id }: { file: string; id: string },
) {
  try {
    const request = new TextEncoder().encode(
      JSON.stringify({ names: namesIn(folder), wanted: id }),
    );
    const key = blood.lend(request, (at) =>
      blood.told((to, room) =>
        blood.number("sessions_short", at, request.length, to, room),
      ),
    );
    return samePath(resume(blood, folder, key).path, file) ? key : "";
  } catch {
    // Custom storage: the exact path does as well.
    return "";
  }
}
function opens(blood: Blood, path: string, id: string) {
  try {
    const facts = read(blood, path, 1);
    return facts.id === id && samePath(String(facts.cwd), process.cwd());
  } catch {
    return false;
  }
}
