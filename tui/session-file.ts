import { parseSkillBlock } from "@earendil-works/pi-coding-agent";
import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { basename, dirname } from "node:path";
import { field, objectJSON } from "../src/values.ts";
import type { JsonObject } from "../src/values.ts";
import { sessionHeader, shortIds } from "./resume.ts";
import { clean } from "./view-style.ts";

// The session that this one was opened from. Without a copied entry it is not a
// fork: an extension only noted where it started.
export type Origin = { id?: string; name?: string; copied: boolean };

export const oneLine = (text: string) =>
  clean(text)
    .replaceAll(/[\p{Cf}\s]+/gu, " ")
    .trim();
export const relation = ({ id, copied }: Origin) =>
  `${copied ? "fork of" : "started from"} ${id ?? "another session"}`;

// Read in the background, one entry at a time. Like sessionHeader, follow no
// link and don't block on a pipe.
async function* entries(path: string, signal?: AbortSignal) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    if (!(await file.stat()).isFile()) {
      return;
    }
    for await (const line of file.readLines()) {
      if (signal?.aborted) {
        return;
      }
      const entry = parsed(line);
      if (entry) {
        yield entry;
      }
    }
  } finally {
    await file.close();
  }
}
// Another process may be writing the last line.
function parsed(line: string) {
  try {
    return objectJSON(line);
  } catch {
    return undefined;
  }
}
const time = (entry: JsonObject) => Date.parse(String(entry.timestamp));

function userPrompt({ type, message }: JsonObject) {
  if (type !== "message" || field(message, "role") !== "user") {
    return;
  }
  const content = field(message, "content");
  if (typeof content === "string") {
    return { text: content, pictures: 0 };
  }
  const parts: Array<unknown> = Array.isArray(content) ? content : [];
  const texts = parts.filter((part) => field(part, "type") === "text");
  return {
    text: texts.map((part) => String(field(part, "text"))).join(""),
    pictures: parts.filter((part) => field(part, "type") === "image").length,
  };
}
// As it was typed: Pi saves a skill's instructions with the request.
export function typedPrompt(text: string) {
  const skill = parseSkillBlock(text);
  return oneLine(
    (skill ? `/skill:${skill.name} ${skill.userMessage ?? ""}` : text).slice(
      0,
      2000,
    ),
  );
}

// Pi copies entries with their time, so what is older than the header is copied.
export async function startedFrom(path: string) {
  let header: JsonObject | undefined;
  for await (const entry of entries(path)) {
    if (header) {
      return { parent: parentOf(header), copied: time(entry) < time(header) };
    }
    header = entry;
    if (!parentOf(header)) {
      return;
    }
  }
  return header && { parent: parentOf(header), copied: false };
}
const parentOf = ({ type, parentSession }: JsonObject) =>
  type === "session" && typeof parentSession === "string"
    ? parentSession
    : undefined;

// Pi's file names hold the ID, so a moved original still has one. Only a file
// beside the session is opened for it.
export function parentId(path: string, file: string) {
  const named = /_([a-f0-9-]{36})\.jsonl$/iu.exec(basename(path))?.[1];
  try {
    return (
      named ??
      (dirname(path) === dirname(file) ? sessionHeader(path)?.id : undefined)
    );
  } catch {
    return undefined;
  }
}

async function savedName(path: string) {
  let name: unknown;
  for await (const entry of entries(path)) {
    if (entry.type === "session_info") {
      name = entry.name;
    }
  }
  return typeof name === "string" ? oneLine(name) || undefined : undefined;
}
async function findOrigin(cwd: string, file: string) {
  const start = await startedFrom(file);
  if (!start?.parent) {
    return;
  }
  const { parent, copied } = start;
  const id = parentId(parent, file);
  // Only this project's sessions are opened for their name.
  const name =
    dirname(parent) === dirname(file)
      ? await savedName(parent).catch(() => undefined)
      : undefined;
  return { id: id && shortIds(cwd)(id), name, copied };
}

type Traced = {
  state?: RpcSessionState;
  origin?: Origin;
  tracing?: Promise<void>;
};
// Find where the session on screen comes from. /status waits for the answer.
export function trace(session: Traced, cwd: string, state: RpcSessionState) {
  const { sessionId, sessionFile } = state;
  session.origin = undefined;
  if (!sessionFile) {
    session.tracing = undefined;
    return;
  }
  const work = findOrigin(cwd, sessionFile)
    .catch(() => undefined)
    .then((origin) => {
      if (session.state?.sessionId === sessionId) {
        session.origin ??= origin;
      }
      if (session.tracing === work) {
        session.tracing = undefined;
      }
    });
  session.tracing = work;
}

// How many pictures came with each prompt. Pi's fork returns only the text.
export async function promptPictures(path: string) {
  const counts = new Map<string, number>();
  for await (const entry of entries(path)) {
    const prompt = userPrompt(entry);
    if (prompt && typeof entry.id === "string") {
      counts.set(entry.id, prompt.pictures);
    }
  }
  return counts;
}

export async function latestPrompt(
  path: string,
  copied: boolean,
  signal: AbortSignal,
) {
  let header: JsonObject | undefined;
  let last: ReturnType<typeof userPrompt>;
  for await (const entry of entries(path, signal)) {
    header ??= entry;
    if (!copied || time(entry) >= time(header)) {
      last = userPrompt(entry) ?? last;
    }
  }
  if (last) {
    return `Latest prompt: ${typedPrompt(last.text) || "a picture without text"}`;
  }
  return copied ? "No new messages since the fork" : "No prompts yet";
}
