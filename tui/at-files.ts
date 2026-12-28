// The files that `@` finds, and their order. at-list.ts shows them.
import { execFile } from "node:child_process";
import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { posix, win32 } from "node:path";

// Folders end with "/", on Windows too. Shortest first, then by the alphabet.
type Paths = Array<string>;
export const sorted = (paths: Iterable<string>) =>
  Array.from(paths).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));

// A name with control, invisible or undecodable characters, or with the quote
// that a path with spaces needs, cannot go into the prompt as it is.
const usable = (path: string) =>
  !/["\uFFFD\p{Cc}\p{Zl}\p{Zp}]|(?![\u200c\u200d])\p{Cf}/u.test(path);

// Never a bare name: Windows would look in the project first. A folder of PATH
// inside the project is as untrusted as the project.
export function searched(cwd: string, path: string, windows: boolean) {
  const { delimiter, relative, isAbsolute } = windows ? win32 : posix;
  return path.split(delimiter).filter((dir) => {
    const absolute = windows ? /^[a-z]:[\\/]/i.test(dir) : isAbsolute(dir);
    const to = absolute ? relative(cwd, dir) : "";
    return isAbsolute(to) || /^\.\.(?:[\\/]|$)/.test(to);
  });
}
export async function findGit(
  cwd: string,
  path = process.env.PATH ?? "",
  windows = process.platform === "win32",
) {
  const { join } = windows ? win32 : posix;
  for (const dir of searched(cwd, path, windows)) {
    const file = join(dir, windows ? "git.exe" : "git");
    const found = await stat(file).catch(() => undefined);
    if (found?.isFile() && (windows || found.mode & 0o111)) {
      return file;
    }
  }
  return;
}

const listing =
  "-c core.fsmonitor=false ls-files -z -t --stage --cached --others --deleted --exclude-standard".split(
    " ",
  );
function runGit(git: string, cwd: string) {
  const limits = { timeout: 2000, maxBuffer: 2 ** 27 };
  return new Promise<string | undefined>((resolve) => {
    execFile(
      git,
      listing,
      { ...limits, cwd, killSignal: "SIGKILL", windowsHide: true },
      (error, out) => resolve(error ? undefined : out),
    );
  });
}
// "H 100644 HASH 0<tab>path" is tracked, R deleted from disk, S not checked out
// and "? path" new. A repository inside this one is a folder without contents.
export function parseGit(out: string) {
  const found = new Set<string>();
  for (const row of out.split("\0")) {
    const path = row.startsWith("?")
      ? row.slice(2)
      : row.slice(row.indexOf("\t") + 1);
    if (row.startsWith("R")) {
      found.delete(path);
    } else if (path && !row.startsWith("S") && usable(path)) {
      found.add(/^\w 160000 /.test(row) ? `${path}/` : path);
    }
  }
  const nested = Array.from(found).filter((path) => path.endsWith("/"));
  for (const path of found) {
    let end = path.lastIndexOf("/", path.length - 2);
    while (end > 0 && !found.has(path.slice(0, end + 1))) {
      found.add(path.slice(0, end + 1));
      end = path.lastIndexOf("/", end - 1);
    }
  }
  return { paths: sorted(found), nested };
}
// Without Git: breadth first, and what was found when a limit is reached.
export async function walk(cwd: string, limit = 50_000, ms = 1000) {
  const end = Date.now() + ms;
  const found: Paths = [];
  const folders = [""];
  for (const folder of folders) {
    if (found.length >= limit || Date.now() > end) {
      break;
    }
    for (const name of await readFolder(posix.join(cwd, folder), false)) {
      if (name === "node_modules/") {
        continue;
      }
      found.push(folder + name);
      if (name.endsWith("/")) {
        folders.push(folder + name);
      }
    }
  }
  return { paths: sorted(found.slice(0, limit)), nested: new Array<string>() };
}
export async function readFolder(dir: string, follow = true) {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const names = entries.map(async (entry) => {
    const folder =
      entry.isDirectory() ||
      (follow &&
        entry.isSymbolicLink() &&
        (
          await stat(posix.join(dir, entry.name)).catch(() => undefined)
        )?.isDirectory());
    return entry.name + (folder ? "/" : "");
  });
  return (await Promise.all(names)).filter(
    (name) => !/^\.git\/?$/.test(name) && usable(name),
  );
}
export async function listFiles(cwd: string, path = process.env.PATH) {
  const git = await findGit(cwd, path);
  const out = git && (await runGit(git, cwd));
  return out ? parseGit(out) : walk(cwd);
}

function inOrder(letters: string, path: string) {
  let at = 0;
  for (const letter of letters) {
    at = path.indexOf(letter, at) + letter.length;
    if (at < letter.length) {
      return false;
    }
  }
  return true;
}
export function rank(paths: Paths, typed: string, limit = 30) {
  const q = typed.toLowerCase();
  const tiers: Array<Paths> = [[], [], [], [], []];
  for (const path of paths) {
    const p = path.toLowerCase();
    const last = p.slice(p.lastIndexOf("/", p.length - 2) + 1);
    const tier = [
      p.startsWith(q),
      last.startsWith(q),
      last.includes(q),
      p.includes(q),
      inOrder(q, p),
    ].indexOf(true);
    // After "src/", its contents and not src/ itself.
    if (!(p === q && q.endsWith("/"))) {
      tiers[tier]?.push(path);
    }
    if (tiers[0]?.length === limit) {
      break;
    }
  }
  return tiers.flat().slice(0, limit);
}

// Outside the project, or in a repository inside it, one folder is read.
export function place(
  raw: string,
  cwd: string,
  nested: Paths = [],
  windows = process.platform === "win32",
) {
  const slashes = windows ? raw.replaceAll("\\", "/") : raw;
  const typed = slashes.replace(/^(?:\.\/)+/, "");
  const base = typed.slice(0, typed.lastIndexOf("/") + 1);
  const { join, resolve } = windows ? win32 : posix;
  const outside =
    /^(?:~?\/(?!\/)|(?:[^/]+\/)*\.\.\/)/.test(base) ||
    (windows && /^[a-z]:\//i.test(base)) ||
    nested.some((folder) => base.startsWith(folder));
  const dir = base.startsWith("~/")
    ? join(homedir(), base.slice(2))
    : resolve(cwd, base);
  return { typed, base, dir: outside ? dir : undefined };
}
