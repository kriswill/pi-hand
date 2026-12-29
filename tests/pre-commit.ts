// The commit hook in a temporary repository with real commits. Not part of
// bun test: GitHub does not run format, lint or types.
import assert from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const work = mkdtempSync(join(tmpdir(), "pi-hand-hook-"));
const repo = join(work, "repo");
const temporary = join(work, "tmp");
const env = {
  PATH: process.env.PATH,
  HOME: work,
  TMPDIR: temporary,
  GIT_CONFIG_NOSYSTEM: "1",
};
function run(...command: Array<string>) {
  const child = Bun.spawnSync(command, { cwd: repo, env });
  return {
    ok: child.success,
    text: child.stdout.toString() + child.stderr.toString(),
  };
}
function git(...args: Array<string>) {
  const { ok, text } = run("git", ...args);
  assert.ok(ok, `git ${args.join(" ")}:\n${text}`);
  return text;
}
const write = (path: string, text: string) =>
  writeFileSync(join(repo, path), text);
const read = (path: string) => readFileSync(join(repo, path), "utf8");
const commit = (...args: Array<string>) =>
  run("git", "commit", "-q", "-m", "change", ...args);
function accepts(...args: Array<string>) {
  const { ok, text } = commit(...args);
  assert.ok(ok, text);
  assert.equal(text, "");
}
const state = () =>
  git("ls-files", "-s") + git("diff") + git("status", "--porcelain");
// A refused commit changes neither the index nor any file.
function refuses(problem: RegExp, ...args: Array<string>) {
  const before = state();
  const { ok, text } = commit(...args);
  assert.ok(!ok, "the commit should fail");
  assert.match(text, problem);
  assert.match(text, /Not committed/);
  assert.equal(state(), before);
}
const good = (name: string) => `export const ${name} = 1;\n`;
const ugly = "export   const ugly = 1\n";
const wrongType =
  'const list = ["a"];\nexport const first: string = list[0];\n';
const wrongLint = "export function bad() {\n  Promise.resolve(1);\n}\n";
try {
  for (const path of ["src", "scripts", "dev", "tests", "tui", "bin"]) {
    mkdirSync(join(repo, path), { recursive: true });
  }
  mkdirSync(temporary);
  for (const path of [
    ".githooks",
    "scripts/pre-commit.ts",
    "tsconfig.json",
    "oxlint.config.ts",
    "bunfig.toml",
    "package.json",
  ]) {
    cpSync(join(root, path), join(repo, path), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(repo, "node_modules"));
  write(".gitignore", "node_modules\n");
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  // Old problems in files that a commit does not touch are not its business.
  write("src/old.ts", ugly + wrongType);
  git("add", ".");
  git("commit", "-q", "-m", "start");

  // Installing keeps hooks that are already there.
  const other = join(repo, ".git/hooks/pre-push");
  writeFileSync(other, "#!/bin/sh\n");
  const install = ["bun", "run", "hooks"];
  assert.match(run(...install).text, /Nothing changed/);
  rmSync(other);
  git("config", "core.hooksPath", "elsewhere");
  assert.match(run(...install).text, /Nothing changed: .* elsewhere/);
  assert.equal(git("config", "core.hooksPath"), "elsewhere\n");
  git("config", "--unset", "core.hooksPath");
  for (let twice = 0; twice < 2; twice++) {
    assert.ok(run(...install).ok);
    assert.equal(git("config", "--local", "core.hooksPath"), ".githooks\n");
  }

  // A source archive inside another repository must not touch that repository.
  const unpacked = join(work, "outer/unpacked");
  mkdirSync(join(unpacked, "scripts"), { recursive: true });
  for (const path of ["scripts/pre-commit.ts", "package.json"]) {
    cpSync(join(root, path), join(unpacked, path));
  }
  git("init", "-q", join(work, "outer"));
  for (const hook of ["missing", "present"]) {
    if (hook === "present") {
      cpSync(join(root, ".githooks"), join(unpacked, ".githooks"), {
        recursive: true,
      });
    }
    const { ok, text } = run("bun", "run", `--cwd=${unpacked}`, "hooks");
    assert.ok(!ok, `a ${hook} hook must not be installed`);
    assert.match(text, /needs a Git checkout of pi-hand/);
    assert.doesNotMatch(
      git("-C", unpacked, "config", "--local", "--list"),
      /hookspath/i,
    );
  }

  for (const [text, problem] of [
    [ugly, /src\/new\.ts/],
    [wrongType, /TS2322/],
    [wrongLint, /no-floating-promises/],
  ] as const) {
    write("src/new.ts", text);
    git("add", "src/new.ts");
    refuses(problem);
  }
  // The staged text counts, not the file: in both directions.
  write("src/new.ts", good("fine"));
  refuses(/no-floating-promises/);
  git("add", "src/new.ts");
  write("src/new.ts", wrongLint);
  accepts();
  assert.equal(read("src/new.ts"), wrongLint);
  assert.equal(git("show", "HEAD:src/new.ts"), good("fine"));
  // git commit FILE and -a use an index of their own.
  refuses(/no-floating-promises/, "-a");
  refuses(/no-floating-promises/, "src/new.ts");
  write("src/new.ts", good("changed"));
  accepts("-a");

  // An import is read from the index too, but its own errors are not reported.
  write("src/user.ts", 'export { first } from "./old.ts";\n');
  git("add", "src/user.ts");
  accepts();
  // A new name is checked, a deleted file is not.
  renameSync(join(repo, "src/old.ts"), join(repo, "src/moved file.ts"));
  write("src/user.ts", good("alone"));
  git("add", "-A");
  refuses(/src\/moved file\.ts/);
  git("rm", "-q", "--cached", "src/moved file.ts");
  accepts();
  rmSync(join(repo, "src/moved file.ts"));

  // Nothing to check: other files, links and files outside tsconfig.json.
  write("notes.md", "*  not   formatted\n");
  git("add", "notes.md");
  accepts();
  symlinkSync("missing.ts", join(repo, "src/link.ts"));
  write("bin/tool.mjs", good("tool"));
  git("add", "-A");
  accepts();
  accepts("--allow-empty");
  rmSync(join(repo, "node_modules"));
  write("src/last.ts", good("last"));
  git("add", "src/last.ts");
  refuses(/bun install --frozen-lockfile/);
  assert.deepEqual(readdirSync(temporary), []);
  console.log(
    "Commit hook: staged text only, renames, deletions, partial staging and existing hooks passed.",
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
