// Choose configuration paths once per launch. Nothing here opens a config file.
// The project is the folder pi-hand was started in, never one of its parents.
import { lstatSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, relative, resolve, win32 } from "node:path";
import type { Changed } from "./flags.ts";
import { field, objectJSON } from "../values.ts";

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
// trust says how to save Pi trust, where that is not just a pi command.
export type Layered = { personal?: string; project?: string; trust?: string };
// Settings were not safe to read at launch. Holds the reason, for the user.
export type Unread = { unread: string };
export type Files = Explicit | Layered;
// Where the launcher keeps approvals and finds Pi's profile. Pi must not work
// these out again: Bun may have read a project's .env for the pi on PATH.
export type Places = { state?: string; agent: string };
// A later run rereads these files but never selects others.
export type Pin = ((Files & Places) | Unread) & Changed;

// Drive-absolute or a real UNC share. Rooted (\x), drive-relative (C:x) and
// device paths depend on process state, so they cannot identify a user folder.
const windowsRoot = (path: string) =>
  /^[a-z]:[\\/]/iu.test(path) || /^\\\\[^\\/?.][^\\/]*\\[^\\/]+/u.test(path);
function userDirectory(
  host: Host,
  windows: string,
  xdg: string,
  dir: string,
  name = "pi-hand",
) {
  const { platform, home, env } = host;
  if (platform === "win32") {
    const root = env[windows];
    return root && windowsRoot(root) ? win32.join(root, name) : undefined;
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
// %LOCALAPPDATA%\pi-hand is the Windows ZIP's install folder. State there would
// block an installation and vanish with an uninstall.
export const stateHome = (host: Host) =>
  userDirectory(
    host,
    "LOCALAPPDATA",
    "XDG_STATE_HOME",
    ".local/state",
    "pi-hand-state",
  );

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
/** A project's file, by its name, also if somebody names it by hand. Some systems do not
 * tell capital letters apart. */
export const isProjectFile = (path: string) =>
  /(?:^|[\\/])\.pi-hand[\\/]config\.toml$/iu.test(path);
export function explicitPin(
  value: string,
  via: Explicit["via"],
  launch: string,
): Explicit {
  if (!value.trim() || value.includes("\0")) {
    throw Error(`${via} needs a file path.`);
  }
  const path = resolve(launch, value);
  // A .pi-hand that is a link keeps its name, or the file would pass for another.
  const fixed = isProjectFile(path) ? dirname(dirname(path)) : dirname(path);
  try {
    // A later directory link change must not redirect this session.
    return { explicit: join(realpathSync(fixed), relative(fixed, path)), via };
  } catch {
    return { explicit: path, via };
  }
}
export function layeredPin(folder: string, host = currentHost()): Layered {
  const project = join(folder, ".pi-hand", "config.toml");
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
  const unread = field(value, "unread");
  const { typed: _, ...others } = { typed: undefined, ...value };
  if (typeof unread === "string" && Object.keys(others).length === 1) {
    return { unread };
  }
  const state = field(value, "state"),
    agent = field(value, "agent");
  if (
    unread !== undefined ||
    !isPath(agent) ||
    (state !== undefined && !isPath(state))
  ) {
    throw Error("Invalid pinned configuration.");
  }
  return { ...readFiles(value), state, agent };
}
function readFiles(value: object): Files {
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
  const via = field(value, "via"),
    trust = field(value, "trust");
  if (
    !explicit &&
    via === undefined &&
    (trust === undefined || typeof trust === "string")
  ) {
    return { personal, project, trust };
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
