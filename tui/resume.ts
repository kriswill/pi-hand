import { objectJSON } from "../src/values.ts";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readSync,
  readdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { clean } from "./view-style.ts";

// A Windows drive letter is case-insensitive even on case-sensitive folders.
export function sessionPath(path: string) {
  const absolute = resolve(path);
  return process.platform === "win32"
    ? absolute.replace(/^[a-z]:/, (drive) => drive.toUpperCase())
    : absolute;
}

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

// A session can be moved or replaced while the terminal is running. Read just
// the header, not the transcript, and don't follow a link or block on a pipe.
export function sessionHeader(file: string) {
  let fd: number | undefined;
  try {
    fd = openSync(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    if (!fstatSync(fd).isFile()) {
      return;
    }
    const buffer = Buffer.alloc(65_536);
    const bytes = readSync(fd, buffer, 0, buffer.length, 0);
    const header = objectJSON(
      buffer.toString("utf8", 0, bytes).split("\n", 1)[0] ?? "",
    );
    if (header.type === "session" && typeof header.id === "string") {
      return { id: header.id, cwd: header.cwd };
    }
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
    }
  }
  return undefined;
}

// Pi names its files <timestamp>_<uuid>.jsonl. UUIDv7 prefixes are time-based;
// use the random end so sessions started together usually need only eight digits.
function candidates(cwd: string) {
  const dir = SessionManager.create(cwd).getSessionDir();
  return readdirSync(dir).flatMap((name) => {
    const id = name.match(/_([a-f0-9-]+)\.jsonl$/i)?.[1];
    return id && uuid.test(id)
      ? [
          {
            path: join(dir, name),
            id,
            key: keyOf(id),
          },
        ]
      : [];
  });
}

type Candidate = ReturnType<typeof candidates>[number];
function valid(cwd: string, target: Candidate) {
  if (!lstatSync(target.path).isFile()) {
    return false;
  }
  const header = sessionHeader(target.path);
  return (
    header?.id === target.id &&
    typeof header.cwd === "string" &&
    sessionPath(header.cwd) === sessionPath(cwd)
  );
}

const keyOf = (id: string) => id.replaceAll("-", "").toLowerCase();
// Eight digits, or as many as it takes to tell it from every other session.
function shortest(files: Array<Candidate>, key: string) {
  for (let size = 8; size < key.length; size++) {
    const end = key.slice(-size);
    if (!files.some((f) => f.key !== key && f.key.endsWith(end))) {
      return end;
    }
  }
  return key;
}
// Short IDs as --resume accepts them, from one look at the directory.
export function shortIds(cwd: string) {
  let files: Array<Candidate> = [];
  try {
    files = candidates(cwd);
  } catch {
    // Nothing is saved here yet.
  }
  return (id: string) =>
    uuid.test(id) ? shortest(files, keyOf(id)) : clean(id).slice(-36);
}

export function shortSession(cwd: string, file: string, id: string) {
  try {
    const files = candidates(cwd);
    const current = files.find(
      (f) => f.id === id && sessionPath(f.path) === sessionPath(file),
    );
    if (!current || !valid(cwd, current)) {
      return;
    }
    // The same UUID twice has no short form.
    if (!files.some((f) => f !== current && f.key === current.key)) {
      return shortest(files, current.key);
    }
  } catch {
    // Custom storage or an unreadable directory: keep the exact path hint.
  }
  return undefined;
}

export function resolveShortSession(cwd: string, key: string) {
  if (uuid.test(key)) {
    key = key.replaceAll("-", "");
  }
  if (!/^[0-9a-f]{8,32}$/i.test(key)) {
    throw Error(
      "Expected 8–32 hex digits or a full session UUID after --resume.",
    );
  }
  let files: Array<Candidate>;
  try {
    files = candidates(cwd).filter((f) => f.key.endsWith(key.toLowerCase()));
  } catch {
    files = [];
  }
  if (files.length > 1) {
    throw Error("Ambiguous session ID. Use a longer suffix or --session PATH.");
  }
  const target = files[0];
  try {
    if (target && valid(cwd, target)) {
      return target;
    }
  } catch {
    /* Missing or changed since listing. */
  }
  throw Error(
    "No matching saved session in this project. Check the directory or use --session PATH.",
  );
}
