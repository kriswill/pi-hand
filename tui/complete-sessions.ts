// This folder's saved sessions for Tab. It only reads, and stops in time: the folder can
// hold any number of files of any size.
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readSync,
  readdirSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { field, objectJSON } from "../src/values.ts";
import type { Candidate } from "./complete.ts";
import { sessionHeader, sessionPath, shortIds } from "./resume.ts";
import { oneLine } from "./session-file.ts";
import { middle, when } from "./session-list.ts";

const most = 50;
/** When to stop looking at files, for titles and at all, in ms since the reading began.
 * Loading Pi comes before that, and can take as long on a slow computer. */
const limits = { files: 400, titles: 700, end: 1000 };
const late = (limit: number) => performance.now() >= limit;

type Found = { file: string; id: string; at: number };
/** The latest first. Out of time, the file's name says when a session began. */
function latest(dir: string, limit: number) {
  const names = readdirSync(dir).flatMap((name) => {
    const id = /_([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.jsonl$/iu.exec(
      name,
    )?.[1];
    return id ? [{ name, id }] : [];
  });
  const times = new Map<string, number>();
  for (const { id } of names) {
    times.set(id, (times.get(id) ?? 0) + 1);
  }
  const files: Array<Found> = [];
  const rest: Array<Found> = [];
  for (const { name, id } of names.toSorted((a, b) =>
    a.name < b.name ? 1 : -1,
  )) {
    // resume refuses an ID that is there twice.
    if (times.get(id) !== 1) {
      continue;
    }
    const file = join(dir, name);
    const at = late(limit) ? 0 : changed(file);
    (at ? files : rest).push({ file, id, at });
  }
  return [...files.toSorted((a, b) => b.at - a.at), ...rest];
}
const changed = (file: string) =>
  statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;

const chunk = 262_144;
// Pi writes each entry as a line of its own, with the type first. Text in a message
// cannot look like this: its line breaks are escaped.
const naming = Buffer.from('\n{"type":"session_info"');
const message = '\n{"type":"message"';
/** The latest name, from the end of the file. Undefined for a session without messages. */
function title(file: string, limit: number) {
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const { size } = fstatSync(fd);
    const buffer = Buffer.alloc(chunk);
    const read = (from: number) =>
      buffer.subarray(0, readSync(fd, buffer, 0, chunk, from));
    if (size <= chunk && !read(0).includes(message)) {
      return undefined;
    }
    for (let end = size; end > 0 && !late(limit);) {
      const from = Math.max(0, end - chunk);
      const at = read(from).lastIndexOf(naming);
      if (at >= 0) {
        return named(read(from + at + 1).toString());
      }
      // The start of a line can be on both sides.
      end = from && from + naming.length;
    }
    return "";
  } finally {
    closeSync(fd);
  }
}
function named(text: string) {
  try {
    const name = field(objectJSON(text.split("\n", 1)[0] ?? ""), "name");
    return typeof name === "string" ? oneLine(name.slice(0, 2000)) : "";
  } catch {
    return "";
  }
}

/** One that resume would open, or nothing. */
function candidate(
  cwd: string,
  { file, id, at }: Found,
  limit: number,
): Omit<Candidate, "value"> | undefined {
  try {
    const header = sessionHeader(file);
    if (
      header?.id !== id ||
      typeof header.cwd !== "string" ||
      sessionPath(header.cwd) !== sessionPath(cwd)
    ) {
      return undefined;
    }
    const name = title(file, limit);
    return name === undefined
      ? undefined
      : {
          about: middle(name || "Unnamed", 50) + (at ? ` · ${when(at)}` : ""),
        };
  } catch {
    // Removed or replaced since, or not a session.
    return undefined;
  }
}

export function savedSessions(
  cwd: string,
  { files, titles, end } = limits,
): Array<Candidate> {
  const start = performance.now();
  const found: Array<Candidate> = [];
  const dir = SessionManager.create(cwd).getSessionDir();
  let all: Array<Found>;
  try {
    all = latest(dir, start + files);
  } catch {
    // Nothing is saved here yet, or nobody may look.
    return found;
  }
  const short = shortIds(cwd);
  for (const session of all) {
    if (found.length === most || late(start + end)) {
      break;
    }
    const facts = candidate(cwd, session, start + titles);
    if (facts) {
      found.push({ value: short(session.id), ...facts });
    }
  }
  return found;
}
