import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { SessionInfo } from "@earendil-works/pi-coding-agent";
import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { sessionPath, shortIds } from "./resume.ts";
import { oneLine, parentId, startedFrom } from "./session-file.ts";
import { families } from "./session-list.ts";
import type { Saved } from "./session-list.ts";

export interface Target {
  path: string;
  id: string;
  stamp: string;
}
function identity(path: string) {
  const info = lstatSync(path, { bigint: true });
  if (!info.isFile() || info.nlink !== 1n || realpathSync(path) !== path) {
    throw Error("Not a regular session file");
  }
  return `${info.dev}:${info.ino}:${info.ctimeNs}:${info.size}`;
}
export function unchanged(target: Target) {
  try {
    return identity(target.path) === target.stamp;
  } catch {
    return false;
  }
}
// Pi owns the directory layout. Do not search across projects.
function saved(cwd: string, active: string, found: Array<SessionInfo>) {
  const short = shortIds(cwd);
  return found.flatMap((s): Array<[string, Saved]> => {
    const current = s.id === active;
    if (
      !s.cwd ||
      resolve(s.cwd) !== resolve(cwd) ||
      !(s.messageCount || current)
    ) {
      return [];
    }
    // A fork without a message of its own still has the copied times.
    const made = s.parentSessionPath ? Number(s.created) : 0;
    try {
      const session = {
        stamp: identity(s.path),
        id: s.id,
        path: s.path,
        short: short(s.id),
        name: oneLine(s.name ?? "") || undefined,
        at: Math.max(Number(s.modified) || 0, made || 0),
        current,
      };
      return [[sessionPath(s.path), session]];
    } catch {
      return [];
    }
  });
}
export async function projectSessions(cwd: string, active: string) {
  const found = await SessionManager.list(cwd);
  const sessions = new Map(saved(cwd, active, found));
  const short = shortIds(cwd);
  for (const { path, parentSessionPath: from } of found) {
    const s = sessions.get(sessionPath(path));
    if (!s || !from) {
      continue;
    }
    const start = await startedFrom(path).catch(() => undefined);
    s.parent = sessions.get(sessionPath(from));
    const id = s.parent?.id ?? parentId(from, path);
    s.origin = {
      id: id && short(id),
      name: s.parent ? s.parent.name : "Original not in this project",
      copied: !!start?.copied,
    };
  }
  return families(Array.from(sessions.values()));
}
