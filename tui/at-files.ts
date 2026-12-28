// The files that `@` finds, and their order. at-list.ts shows them.
import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

// Folders end with "/", on Windows too. Shortest first, then by the alphabet.
type Paths = Array<string>;
type Files = { paths: Paths; nested?: Paths };
export const sorted = (paths: Iterable<string>) =>
  Array.from(paths).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));

// A name with control, invisible or undecodable characters, or with the quote
// that a path with spaces needs, cannot go into the prompt as it is.
const usable = (path: string) =>
  !/["\uFFFD\p{Cc}\p{Zl}\p{Zp}]|(?![\u200c\u200d])\p{Cf}/u.test(path);

// Never a bare name: Windows would look in the project first. A folder of PATH
// inside the project is as untrusted as the project.
export function searched(project: string, path: string, windows: boolean) {
  const { delimiter, relative, isAbsolute } = windows ? win32 : posix;
  return path.split(delimiter).filter((dir) => {
    const absolute = windows ? /^[a-z]:[\\/]/i.test(dir) : isAbsolute(dir);
    const to = absolute ? relative(project, dir) : "";
    return isAbsolute(to) || /^\.\.(?:[\\/]|$)/.test(to);
  });
}
const about = (path: string) => stat(path).catch(() => undefined);
export async function findGit(
  cwd: string,
  path: string,
  windows = process.platform === "win32",
) {
  const os = windows ? win32 : posix;
  const parents: Paths = [];
  for (let dir = cwd; !parents.includes(dir); dir = os.dirname(dir)) {
    parents.push(dir);
  }
  const marks = parents.map((dir) => about(os.join(dir, ".git")));
  const project = parents[(await Promise.all(marks)).findIndex(Boolean)] ?? cwd;
  for (const dir of searched(project, path, windows)) {
    const file = os.join(dir, windows ? "git.exe" : "git");
    const found = await about(file);
    if (found?.isFile() && (windows || found.mode & 0o111)) {
      return file;
    }
  }
  return;
}

const listing =
  "-c core.fsmonitor=false ls-files -z -t -s -c -o -d --exclude-standard";
// A prepared repository could name a program that fetches what it lacks.
const offline = { GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "none" };
function runGit(git: string, cwd: string) {
  const options = {
    cwd,
    env: { ...process.env, ...offline },
    timeout: 2000,
    killSignal: "SIGKILL",
    maxBuffer: 2 ** 27,
    windowsHide: true,
  } as const;
  // A damaged program makes execFile throw.
  return new Promise<string>((resolve, reject) => {
    execFile(git, listing.split(" "), options, (error, out) =>
      error ? reject(error) : resolve(out),
    );
  }).catch(() => undefined);
}
// "H 100644 HASH 0<tab>path" is tracked, R deleted from disk, S not checked out
// and "? path" new. A repository inside this one is a folder without contents.
export function parseGit(out: string) {
  const found = new Set<string>();
  for (const row of out.split("\0")) {
    const path = row.slice(row.startsWith("?") ? 2 : row.indexOf("\t") + 1);
    if (row.startsWith("R")) {
      found.delete(path);
    } else if (path && !row.startsWith("S") && usable(path)) {
      found.add(/^\w 160000 /.test(row) ? `${path}/` : path);
    }
  }
  const nested = Array.from(found).filter((path) => path.endsWith("/"));
  // This also visits the folders that it adds.
  for (const path of found) {
    found.add(path.slice(0, path.lastIndexOf("/", path.length - 2) + 1));
  }
  found.delete("");
  return { paths: sorted(found), nested };
}
// Without Git: breadth first, and what was found when a limit is reached.
export async function walk(cwd: string, limit = 50_000, ms = 1000) {
  const end = Date.now() + ms;
  const found = [""];
  for (const folder of found) {
    if (found.length > limit || Date.now() > end) {
      break;
    }
    const inside = !folder || folder.endsWith("/");
    const dir = posix.join(cwd, folder);
    for (const name of inside ? await readFolder(dir, false) : []) {
      if (name !== "node_modules/") {
        found.push(folder + name);
      }
    }
  }
  return { paths: sorted(found.slice(1, limit + 1)) };
}
export async function readFolder(dir: string, follow = true) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const names = entries.map(async (entry) => {
    const folder =
      entry.isDirectory() ||
      (follow &&
        entry.isSymbolicLink() &&
        (await about(posix.join(dir, entry.name)))?.isDirectory());
    return entry.name + (folder ? "/" : "");
  });
  return (await Promise.all(names)).filter(
    (name) => !/^\.git\/?$/.test(name) && usable(name),
  );
}
export async function listFiles(
  cwd: string,
  path = process.env.PATH ?? "",
): Promise<Files> {
  const git = await findGit(cwd, path);
  const out = git && (await runGit(git, cwd));
  // Empty also when a larger repository ignores this folder.
  const files =
    out || (out === "" && (await about(posix.join(cwd, ".git"))))
      ? parseGit(out)
      : await walk(cwd);
  // Shells and Pi's tools would read a project folder "~" as the home folder.
  const paths = files.paths.filter((name) => !/^~(?:\/|$)/.test(name));
  return { ...files, paths };
}

// Without case, and an accent typed as one character finds the two of macOS.
const plain = (text: string) => text.normalize("NFC").toLowerCase();
export function rank(paths: Paths, typed: string, limit = 30) {
  const q = plain(typed);
  const letters = Array.from(q);
  const tiers: Array<Paths> = [[], [], [], [], []];
  for (const path of paths) {
    const p = plain(path);
    const last = p.slice(p.lastIndexOf("/", p.length - 2) + 1);
    let at = -1;
    const tier = [
      p.startsWith(q),
      last.startsWith(q),
      last.includes(q),
      p.includes(q),
      letters.every((letter) => (at = p.indexOf(letter, at + 1)) >= 0),
    ].indexOf(true);
    tiers[tier]?.push(path);
    if (tiers[0]?.length === limit) {
      break;
    }
  }
  return tiers.flat().slice(0, limit);
}

// A folder is a border: after "src/" only what is in it matches.
export function within(paths: Paths, base: string) {
  const same = plain(base);
  const folder =
    paths.find((path) => path === base) ??
    paths.find((path) => plain(path) === same) ??
    "";
  const inside = paths.filter((x) => x.startsWith(folder) && x !== folder);
  return { folder, inside: inside.map((path) => path.slice(folder.length)) };
}

// Outside the project, or in a repository inside it, one folder is read.
export function place(
  raw: string,
  cwd: string,
  nested: Paths = [],
  windows = process.platform === "win32",
) {
  const slashes = windows ? raw.replaceAll("\\", "/") : raw;
  const typed = slashes.replace(/^(?:\.\/)+(?!~(?:\/|$))/, "");
  const base = typed.slice(0, typed.lastIndexOf("/") + 1);
  const { join, resolve } = windows ? win32 : posix;
  const outside =
    /^(?:~?\/(?!\/)|(?:[^/]+\/)*\.\.\/)/.test(base) ||
    (windows && /^[a-z]:\//i.test(base)) ||
    nested.some((folder) => plain(base).startsWith(plain(folder)));
  const dir = base.startsWith("~/")
    ? join(homedir(), base.slice(2))
    : resolve(cwd, base);
  return { typed, base, dir: outside ? dir : undefined };
}
