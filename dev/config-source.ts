// Choose configuration paths once per launch. Nothing here opens a config file.
// A checkout session always works in its own checkout, so that folder is also
// the only project whose settings it can use.
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, posix, resolve, win32 } from "node:path";
import { field, objectJSON } from "../src/values.ts";

export type Host = {
  platform: string;
  home: string;
  env: Record<string, string | undefined>;
};
export const currentHost = (): Host => ({
  platform: process.platform,
  home: homedir(),
  env: process.env,
});
export type Explicit = {
  explicit: string;
  via: "--config" | "PI_HAND_CONFIG";
};
export type Layered = { personal?: string; project?: string };
// Paths only. A later run rereads these files but never selects others.
export type Pin = Explicit | Layered;

// Drive-absolute or a real UNC share. Rooted (\x), drive-relative (C:x) and
// device paths depend on process state, so they cannot identify a user folder.
const windowsRoot = (path: string) =>
  /^[a-z]:[\\/]/iu.test(path) || /^\\\\[^\\/?.][^\\/]*\\[^\\/]+/u.test(path);
function userDirectory(host: Host, windows: string, xdg: string, dir: string) {
  const { platform, home, env } = host;
  if (platform === "win32") {
    const root = env[windows];
    return root && windowsRoot(root) ? win32.join(root, "pi-hand") : undefined;
  }
  // The XDG specification says to ignore relative values.
  const root = env[xdg];
  if (root && posix.isAbsolute(root)) {
    return posix.join(root, "pi-hand");
  }
  return posix.isAbsolute(home) ? posix.join(home, dir, "pi-hand") : undefined;
}
export function personalFile(host: Host) {
  const dir = userDirectory(host, "APPDATA", "XDG_CONFIG_HOME", ".config");
  const path = host.platform === "win32" ? win32 : posix;
  return dir && path.join(dir, "config.toml");
}
export const stateHome = (host: Host) =>
  userDirectory(host, "LOCALAPPDATA", "XDG_STATE_HOME", ".local/state");

function entry(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    const code = field(error, "code");
    // Anything unreadable still occupies the name. Never look past it.
    return code === "ENOENT" || code === "ENOTDIR" ? undefined : "unknown";
  }
}
// The first .git of any kind: repository, linked worktree or submodule.
export function repository(dir: string): string | undefined {
  if (entry(join(dir, ".git"))) {
    return dir;
  }
  const parent = dirname(dir);
  return parent === dir ? undefined : repository(parent);
}
export function explicitPin(
  value: string,
  via: Explicit["via"],
  checkout: string,
): Explicit {
  if (!value.trim() || value.includes("\0")) {
    throw Error(`${via} needs a file path.`);
  }
  const path = resolve(checkout, value);
  try {
    // A later directory link change must not redirect this session.
    return { explicit: join(realpathSync(dirname(path)), basename(path)), via };
  } catch {
    return { explicit: path, via };
  }
}
export function layeredPin(checkout: string, host = currentHost()): Layered {
  const project = join(checkout, ".pi-hand", "config.toml");
  return {
    personal: personalFile(host),
    // A file that appears later must not join a running session.
    project: entry(project) ? project : undefined,
  };
}

export const pinFlag = "--hand-settings";
const isPath = (value: unknown): value is string =>
  typeof value === "string" && resolve(value) === value;
export function readPin(text: string): Pin {
  const value = objectJSON(text);
  const get = (key: string) => {
    const path = field(value, key);
    if (path !== undefined && !isPath(path)) {
      throw Error("Invalid pinned configuration.");
    }
    return path;
  };
  const explicit = get("explicit"),
    personal = get("personal"),
    project = get("project");
  const via = field(value, "via");
  if (!explicit && via === undefined) {
    return { personal, project };
  }
  if (
    explicit &&
    !personal &&
    !project &&
    (via === "--config" || via === "PI_HAND_CONFIG")
  ) {
    return { explicit, via };
  }
  throw Error("Invalid pinned configuration.");
}
