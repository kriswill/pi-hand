import { SessionManager } from "@earendil-works/pi-coding-agent";
import { lstatSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { clean } from "./view.ts";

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
  const current = await projectSessions(cwd, active);
  return current.some(
    (s) =>
      s.path === target.path && s.id === target.id && s.stamp === target.stamp,
  );
}

// Pi owns the directory layout. Do not display prompt text or search across projects.
export async function projectSessions(cwd: string, active: string) {
  const sessions = await SessionManager.list(cwd);
  return sessions.flatMap((s, i) => {
    if (
      !s.cwd ||
      resolve(s.cwd) !== resolve(cwd) ||
      s.id === active ||
      !s.messageCount
    ) {
      return [];
    }
    try {
      const stamp = identity(s.path);
      const title = clean(s.name || `Session ${s.id.slice(-8)}`)
        .replaceAll(/[\p{Cf}\s]+/gu, " ")
        .slice(0, 60);
      return [
        {
          stamp,
          id: s.id,
          path: s.path,
          name: `${i + 1}. ${title}`,
          group: "Session",
          description: `${s.modified.toISOString().slice(0, 16)} UTC · ${s.messageCount} messages`,
        },
      ];
    } catch {
      return [];
    }
  });
}
