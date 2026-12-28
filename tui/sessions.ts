import { SessionManager } from "@earendil-works/pi-coding-agent";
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
export async function revalidate(cwd: string, active: string, target: Target) {
  if (!unchanged(target)) {
    return false;
  }
  const current = await savedSessions(cwd, active);
  return current.some(
    (s) =>
      s.path === target.path && s.id === target.id && s.stamp === target.stamp,
  );
}

// Pi owns the directory layout. Do not search across projects.
async function savedSessions(cwd: string, active: string) {
  const sessions = await SessionManager.list(cwd);
  const short = shortIds(cwd);
  return sessions.flatMap((s): Array<Saved> => {
    const current = s.id === active;
    if (
      !s.cwd ||
      resolve(s.cwd) !== resolve(cwd) ||
      !(s.messageCount || current)
    ) {
      return [];
    }
    try {
      return [
        {
          stamp: identity(s.path),
          id: s.id,
          path: s.path,
          short: short(s.id),
          name: oneLine(s.name ?? "") || undefined,
          // A fork without a message of its own still has the copied times.
          at: Math.max(
            Number(s.modified) || 0,
            (s.parentSessionPath && Number(s.created)) || 0,
          ),
          current,
          parentPath: s.parentSessionPath,
        },
      ];
    } catch {
      return [];
    }
  });
}
export async function projectSessions(cwd: string, active: string) {
  const sessions = await savedSessions(cwd, active);
  const short = shortIds(cwd);
  const paths = new Map(sessions.map((s) => [sessionPath(s.path), s]));
  for (const s of sessions) {
    if (!s.parentPath) {
      continue;
    }
    const start = await startedFrom(s.path).catch(() => undefined);
    s.parent = paths.get(sessionPath(s.parentPath));
    const id = s.parent?.id ?? parentId(s.parentPath, s.path);
    s.origin = { id: id && short(id), copied: start?.copied ?? false };
  }
  return families(sessions);
}
