import { afterAll, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import {
  findGit,
  listFiles,
  parseGit,
  place,
  rank,
  searched,
  sorted,
  walk,
  within,
} from "../tui/at-files.ts";
import { atToken, pathText } from "../tui/at-list.ts";
import { required } from "./required.ts";

const temp = realpathSync(mkdtempSync(join(tmpdir(), "at-files-")));
afterAll(() => rmSync(temp, { recursive: true, force: true }));
let count = 0;
function folder(...files: Array<string>) {
  const dir = join(temp, `orchard-${count++}`);
  mkdirSync(dir);
  for (const file of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), "");
  }
  return dir;
}
function git(cwd: string, ...args: Array<string>) {
  const flags = ["-c", "commit.gpgsign=false", "-c", "user.name=x"];
  const run = Bun.spawnSync(
    ["git", ...flags, "-c", "user.email=x@x.invalid", ...args],
    { cwd, stdin: "ignore" },
  );
  expect(run.exitCode).toBe(0);
}
const token = (text: string) => required(atToken(text));

test("@ opens at the start of a word, after ( and quotes, but not in an address", () => {
  for (const before of ["", "see ", "/review ", "!cat ", "(", '"', "'", "`"]) {
    expect(atToken(`${before}@src/a`)).toEqual({
      before,
      quote: "",
      typed: "src/a",
    });
  }
  for (const text of ["a@b", "kim@orchard.example", "see @a then", "src/a"]) {
    expect(atToken(text)).toBeUndefined();
  }
  expect(token('see @"my no')).toMatchObject({ quote: '"', typed: "my no" });
  expect(atToken('see @"my notes" and')).toBeUndefined();
});

test("paths rank by start, name, inside the name, inside the path, then letters in order", () => {
  const paths = sorted([
    "x/a-v-a-l",
    "deep/valves/b",
    "src/oval.ts",
    "src/Valve.ts",
    "VALVES.md",
    "valley/",
    "pump.ts",
  ]);
  expect(rank(paths, "val")).toEqual([
    "valley/",
    "VALVES.md",
    "src/Valve.ts",
    "src/oval.ts",
    "deep/valves/b",
    "x/a-v-a-l",
  ]);
  expect(rank(paths, "zzz")).toEqual([]);
});

test("@ alone mixes files and folders, shortest first, and keeps 30", () => {
  const picture = [
    "monitor/",
    "studies/",
    "README.md",
    "curation/",
    "session-id",
    "GREETING.md",
    "CONTINUITY.md",
    "monitor/posts/",
  ];
  expect(rank(sorted(picture.toReversed()), "")).toEqual(picture);
  const many = Array.from({ length: 50 }, (_, i) => `file-${i}`);
  expect(rank(sorted(many), "")).toHaveLength(30);
});

test("a folder is a border: only what is in it matches", () => {
  const paths = sorted([
    "docs/",
    "docs/a.md",
    "docs2/",
    "docs2/only.md",
    "src/",
    "src/deep/",
    "src/deep/a",
    "src/pump.ts",
  ]);
  const find = (base: string, rest: string) => {
    const { folder, inside } = within(paths, base);
    return rank(inside, rest).map((path) => folder + path);
  };
  expect(find("src/", "")).toEqual(["src/deep/", "src/deep/a", "src/pump.ts"]);
  expect(find("DOCS/", "a")).toEqual(["docs/a.md"]);
  expect(find("docs/", "on")).toEqual([]);
  expect(find("", "only")).toEqual(["docs2/only.md"]);
});

test("of folders that differ only in case, the exact one is taken", () => {
  const paths = ["Docs/", "docs/", "Docs/b.md", "docs/a.md"];
  expect(within(paths, "docs/")).toEqual({ folder: "docs/", inside: ["a.md"] });
  expect(within(paths, "Docs/")).toEqual({ folder: "Docs/", inside: ["b.md"] });
});

test("NFC and NFD names match each other and stay as they are on disk", () => {
  const nfd = "cafe\u0301/";
  const nfc = "re\u0301sume\u0301.md".normalize("NFC");
  const paths = [nfd, nfd + nfc];
  expect(rank(paths, "caf\u00e9")).toEqual(paths);
  expect(rank([nfc], nfc.normalize("NFD"))).toEqual([nfc]);
  expect(within(paths, "caf\u00e9/")).toEqual({ folder: nfd, inside: [nfc] });
});

const at = (raw: string) => place(raw, "/work/orchard", ["lib/pump/"], false);
const windows = (raw: string) => place(raw, String.raw`D:\orchard`, [], true);
test("outside the project one folder is read, on Windows too", () => {
  expect(at("src/a").dir).toBeUndefined();
  expect(at("./src/a").typed).toBe("src/a");
  expect(at("../").dir).toBe("/work");
  expect(at("src/../../b").dir).toBe("/work");
  expect(at("/etc/ho")).toEqual({
    typed: "/etc/ho",
    base: "/etc/",
    dir: "/etc",
  });
  expect(at("~/no").dir).toBe(homedir());
  expect(at("lib/pump/x").dir).toBe("/work/orchard/lib/pump");
  expect(at("//server/share/").dir).toBeUndefined();
  expect(at("C:/x").dir).toBeUndefined();
  expect(windows("C:/")).toEqual({ typed: "C:/", base: "C:/", dir: "C:\\" });
  expect(windows(String.raw`c:\Users\ki`)).toEqual({
    typed: "c:/Users/ki",
    base: "c:/Users/",
    dir: "c:\\Users",
  });
  expect(windows("..\\").dir).toBe("D:\\");
  expect(windows(String.raw`src\pump`)).toEqual({
    typed: "src/pump",
    base: "src/",
    dir: undefined,
  });
  const path = String.raw`D:\orchard\bin;.;;\tools;D:tools;d:\ORCHARD;C:\Git\cmd`;
  expect(searched(String.raw`D:\orchard`, path, true)).toEqual([
    String.raw`C:\Git\cmd`,
  ]);
  expect(windows("\\\\server\\share\\").dir).toBeUndefined();
});

test("a path never reads as a command, and spaces get quotes", () => {
  const plain = (path: string, before = "") =>
    pathText(path, token(`${before}@x`));
  expect(plain("src/a.ts")).toBe("src/a.ts");
  expect(plain("C:/Users/a.ts")).toBe("C:/Users/a.ts");
  expect(plain("my notes/")).toBe('"my notes/"');
  expect(plain("!date")).toBe("./!date");
  expect(plain("/export")).toBe('"/export"');
  expect(plain("/export", "see ")).toBe('"/export"');
  expect(plain("/etc/hosts")).toBe('"/etc/hosts"');
  expect(plain("/etc/hosts", "see ")).toBe("/etc/hosts");
  expect(plain("my notes", 'see "')).toBe("my notes");
  expect(pathText("a", token('@"a'))).toBe('"a"');
});

const shell = (path: string, before = "!cat ") =>
  pathText(path, token(`${before}@x`), "other");
const cmd = (path: string) => pathText(path, token("!cmd: type @x"), "cmd");
test("after !, quotes and separators fit the shell", () => {
  expect(shell("src/a.ts")).toBe("src/a.ts");
  expect(shell("app/[id]/a")).toBe('"app/[id]/a"');
  expect(shell("cmd:a")).toBe('"cmd:a"');
  expect(shell("-rf")).toBe("./-rf");
  expect(shell("~kim")).toBe("./~kim");
  expect(shell("~/a")).toBe("~/a");
  expect(shell("~/my a")).toBe(`"${homedir()}/my a"`);
  expect(shell("~/my a", '!cat "')).toBe(`${homedir()}/my a`);
  expect(cmd("src/pump.ts")).toBe(String.raw`src\pump.ts`);
  expect(cmd("my notes/a")).toBe(String.raw`"my notes\a"`);
  expect(cmd("C:/a")).toBe(String.raw`"C:\a"`);
  expect(cmd("~/a")).not.toContain("~");
});

test("!cmd: quotes a home folder with a space", () => {
  const home = String.raw`\\server\Kim Lee`;
  const text = pathText("~/a", token("!cmd: type @x"), "cmd", home);
  expect(text).toBe(String.raw`"\\server\Kim Lee\a"`);
});

test("Git's list: new, deleted, ignored, nested and unusable names", async () => {
  const dir = folder("src/kept.ts", "gone.ts", "old/gone.ts", ".env", "my a");
  git(dir, "init", "-q");
  git(dir, "add", ".");
  rmSync(join(dir, "gone.ts"));
  rmSync(join(dir, "old"), { recursive: true });
  for (const name of ["new.ts", "ig.log", "bad\u001b[31m.ts", "bad\u202e.ts"]) {
    writeFileSync(join(dir, name), "");
  }
  writeFileSync(join(dir, ".gitignore"), "*.log\n");
  mkdirSync(join(dir, "nested"));
  git(join(dir, "nested"), "init", "-q");
  writeFileSync(join(dir, "nested/x"), "");
  const { paths, nested } = await listFiles(dir);
  expect(paths).toEqual([
    ".env",
    "my a",
    "src/",
    "new.ts",
    "nested/",
    ".gitignore",
    "src/kept.ts",
  ]);
  expect(nested).toEqual(["nested/"]);
  expect(
    parseGit("H 160000 0a 0\tlib/pump\0S 100644 0a 0\tsparse\0").paths,
  ).toEqual(["lib/", "lib/pump/"]);
});

test("without Git, folders are read up to a limit and links are not followed", async () => {
  const dir = folder("a/b/c.ts", "d.ts", "node_modules/x/i.js", ".git/HEAD");
  symlinkSync(dir, join(dir, "loop"));
  const all = ["a/", "a/b/", "d.ts", "loop", "a/b/c.ts"];
  expect((await listFiles(dir, "")).paths).toEqual(all);
  expect((await walk(dir, 3)).paths).toHaveLength(3);
  expect((await walk(dir, 50, -1)).paths).toEqual([]);
});

test("a git in the project is never started", async () => {
  const dir = folder("a.ts", "bin/x");
  const ran = join(dir, "ran");
  for (const name of ["git", "bin/git", "git.exe"]) {
    writeFileSync(join(dir, name), `#!/bin/sh\n: > '${ran}'\n`);
    chmodSync(join(dir, name), 0o755);
  }
  const path = ["", ".", "bin", dir, join(dir, "bin")].join(delimiter);
  expect(await findGit(dir, path)).toBeUndefined();
  expect((await listFiles(dir, path)).paths).toContain("a.ts");
  expect(existsSync(ran)).toBe(false);
  const outside = folder("git");
  chmodSync(join(outside, "git"), 0o755);
  expect(await findGit(dir, `${path}${delimiter}${outside}`)).toBe(
    join(outside, "git"),
  );
});

test("a git of the project is not started from a folder below it", async () => {
  const dir = folder("tools/git", "packages/pump/a.ts");
  chmodSync(join(dir, "tools/git"), 0o755);
  const below = join(dir, "packages/pump");
  const path = join(dir, "tools");
  expect(await findGit(below, path)).toBe(join(path, "git"));
  mkdirSync(join(dir, ".git"));
  expect(await findGit(below, path)).toBeUndefined();
});

test("an empty answer from Git is an answer", async () => {
  const dir = folder("ignored.log", ".gitignore");
  writeFileSync(join(dir, ".gitignore"), "*\n");
  git(dir, "init", "-q");
  expect((await listFiles(dir)).paths).toEqual([]);
});

test("a project folder named ~ never reads as the home folder", async () => {
  const dir = folder("~/junk.txt", "~kim/a", "src/~/b");
  const paths = ["src/", "~kim/", "src/~/", "~kim/a", "src/~/b"];
  expect((await listFiles(dir)).paths).toEqual(paths);
  git(dir, "init", "-q");
  expect((await listFiles(dir)).paths).toEqual(paths);
  expect(at("./~/ju")).toEqual({
    typed: "./~/ju",
    base: "./~/",
    dir: undefined,
  });
  expect(at("./~").typed).toBe("./~");
  expect(at("./~kim/").typed).toBe("~kim/");
});

test("a folder that a larger repository ignores is read without Git", async () => {
  const home = folder(".gitignore", "orchard/src/pump.ts");
  writeFileSync(join(home, ".gitignore"), "*\n");
  git(home, "init", "-q");
  const { paths } = await listFiles(join(home, "orchard"));
  expect(paths).toEqual(["src/", "src/pump.ts"]);
});

test("a prepared repository cannot start a program to fetch what it lacks", async () => {
  const dir = folder("a.ts", "deep/b.ts");
  git(dir, "init", "-q");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "x");
  git(dir, "sparse-checkout", "set", "--cone", "--sparse-index", "none");
  const tree = Bun.spawnSync(["git", "rev-parse", "HEAD:deep"], { cwd: dir });
  const hash = tree.stdout.toString().trim();
  rmSync(join(dir, ".git/objects", hash.slice(0, 2), hash.slice(2)));
  const ran = join(dir, "ran");
  const evil = join(dir, "evil");
  writeFileSync(evil, `#!/bin/sh\n: > '${ran}'\n`);
  chmodSync(evil, 0o755);
  git(dir, "config", "core.repositoryformatversion", "1");
  git(dir, "config", "extensions.partialClone", "evil");
  git(dir, "config", "remote.evil.url", dir);
  git(dir, "config", "remote.evil.promisor", "true");
  git(dir, "config", "remote.evil.uploadpack", evil);
  expect((await listFiles(dir)).paths).toContain("a.ts");
  expect(existsSync(ran)).toBe(false);
  // The same repository does start it without that protection.
  Bun.spawnSync(["git", "ls-files", "-c"], { cwd: dir });
  expect(existsSync(ran)).toBe(true);
});

test("a damaged Git, which cannot even start, is given up", async () => {
  const dir = folder("a.ts");
  const bin = folder("git");
  writeFileSync(join(bin, "git"), "\u007fELF, but damaged");
  chmodSync(join(bin, "git"), 0o755);
  expect((await listFiles(dir, bin)).paths).toEqual(["a.ts"]);
});

test("a Git setting cannot name a program, and a failing or slow Git is given up", async () => {
  const dir = folder("a.ts");
  git(dir, "init", "-q");
  const hook = join(dir, "hook");
  writeFileSync(hook, `#!/bin/sh\n: > '${join(dir, "ran")}'\n`);
  chmodSync(hook, 0o755);
  git(dir, "config", "core.fsmonitor", hook);
  expect((await listFiles(dir)).paths).toEqual(["hook", "a.ts"].toSorted());
  expect(existsSync(join(dir, "ran"))).toBe(false);
  for (const script of ["exit 1", "exec sleep 20"]) {
    const bin = folder();
    writeFileSync(join(bin, "git"), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, "git"), 0o755);
    const path = `${bin}${delimiter}${process.env.PATH}`;
    expect((await listFiles(dir, path)).paths).toContain("a.ts");
  }
}, 10_000);

test("Git's list has folders, but not what is gone, not checked out or unreadable", () => {
  const rows = [
    "H 100644 0a 0\tsrc/a.ts",
    "H 100644 0a 0\tsrc/b.ts",
    "R 100644 0a 0\tsrc/b.ts",
    "S 100644 0a 0\tfar.ts",
    "? new/x",
    "H 160000 0a 0\tlib/pump",
    "? bad\u0007",
  ];
  const { paths, nested } = parseGit(`${rows.join("\0")}\0`);
  expect(paths.toSorted()).toEqual([
    "lib/",
    "lib/pump/",
    "new/",
    "new/x",
    "src/",
    "src/a.ts",
  ]);
  expect(nested).toEqual(["lib/pump/"]);
});
