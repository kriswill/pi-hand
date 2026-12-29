// Commits only through the devenv shell, with real commits in temporary
// clones. The shell is simulated: its variable and its entry command come from
// the module that devenv.nix imports. Not part of bun test, like tests/pre-commit.ts.
import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
// Without comments: what is commented out must not count.
const nix = (path: string) =>
  readFileSync(join(root, path), "utf8").replaceAll(
    /\/\*[\s\S]*?\*\/|^\s*#.*$/gmu,
    "",
  );
const imported = /^\s*imports = \[ (\.\/\S+) \];/mu.exec(nix("devenv.nix"));
assert.ok(imported?.[1], "devenv.nix must import the guard");
const module = nix(imported[1]);
const marker = /^\s*env\.(\w+) = "(\w+)";/mu.exec(module);
const entry = /^\s*enterShell = ''(.*?)'';/msu.exec(module);
assert.ok(marker?.[1] && marker[2] && entry?.[1]);
const [, variable, value] = marker;
const enterShell = entry[1];

const work = realpathSync(mkdtempSync(join(tmpdir(), "pi-hand-guard-")));
const primary = join(work, "primary");
const linked = join(work, "linked");
const sibling = join(work, "sibling");
const bin = join(work, "bin");
const log = join(work, "log");
type Env = Record<string, string | undefined>;
const outside: Env = {
  PATH: `${bin}:${process.env.PATH}`,
  HOME: work,
  TMPDIR: work,
  GIT_CONFIG_NOSYSTEM: "1",
};
const shell = (folder: string): Env => ({
  ...outside,
  [variable]: value,
  DEVENV_ROOT: folder,
});
function run(cwd: string, env: Env, ...command: Array<string>) {
  const child = Bun.spawnSync(command, { cwd, env });
  return {
    ok: child.success,
    text: child.stdout.toString() + child.stderr.toString(),
  };
}
function git(cwd: string, ...args: Array<string>) {
  const { ok, text } = run(cwd, outside, "git", ...args);
  assert.ok(ok, `git ${args.join(" ")}:\n${text}`);
  return text;
}
function script(path: string, text: string) {
  writeFileSync(path, `#!/bin/sh\n${text}\n`);
  chmodSync(path, 0o755);
}
const enter = (folder: string, env = shell(folder)) =>
  run(folder, env, "bash", "-ec", enterShell).text;
// What a commit did, and what ran for it: "bun" is one staged-file check.
function commit(cwd: string, env: Env, ...args: Array<string>) {
  writeFileSync(log, "");
  const before = git(cwd, "rev-parse", "HEAD");
  const { ok, text } = run(cwd, env, "git", "commit", "-qm", "x", ...args);
  assert.equal(git(cwd, "rev-parse", "HEAD") !== before, ok);
  return { ok, text, ran: readFileSync(log, "utf8").trim().split("\n") };
}
function accepts(cwd: string, env: Env, ran = ["bun"]) {
  const result = commit(cwd, env, "--allow-empty");
  assert.ok(result.ok, result.text);
  assert.deepEqual(result.ran, ran);
}
function refuses(cwd: string, env: Env, ran = [""]) {
  const result = commit(cwd, env, "--allow-empty");
  assert.ok(!result.ok, "the commit should be refused");
  assert.ok(result.text.includes(`need the devenv shell of ${cwd}\n`));
  assert.match(result.text, /devenv shell\n.*devenv shell -- git commit\n/u);
  assert.deepEqual(result.ran, ran, "Bun must not start");
  return result.text;
}
const config = (folder = primary) =>
  readFileSync(join(folder, ".git/config"), "utf8");

function setUp() {
  mkdirSync(join(primary, "src"), { recursive: true });
  mkdirSync(bin);
  script(
    join(bin, "bun"),
    `echo bun >>'${log}'\nexec '${process.execPath}' "$@"`,
  );
  for (const path of [
    ".githooks",
    "scripts/pre-commit.ts",
    "scripts/devenv-guard.sh",
    "tsconfig.json",
    "oxlint.config.ts",
    "package.json",
  ]) {
    cpSync(join(root, path), join(primary, path), { recursive: true });
  }
  writeFileSync(join(primary, ".gitignore"), "node_modules\n");
  writeFileSync(join(primary, "src/a.ts"), "export const a = 1;\n");
  git(primary, "init", "-q", "-b", "main");
  git(primary, "config", "user.name", "Test");
  git(primary, "config", "user.email", "test@example.invalid");
  git(primary, "add", ".");
  git(primary, "commit", "-qm", "start");
  git(primary, "worktree", "add", "-q", linked);
  git(primary, "worktree", "add", "-q", sibling);
  for (const folder of [primary, linked, sibling]) {
    symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
  }
}

function oldGit() {
  const before = config();
  const real = Bun.which("git");
  const old = join(work, "old");
  mkdirSync(old);
  script(
    join(old, "git"),
    `case " $* " in *" hook "*) echo "git: 'hook' is not a git command" >&2; exit 1;; *" --version "*) echo git version 2.39.5; exit;; esac\nexec '${real}' "$@"`,
  );
  const env = { ...shell(linked), PATH: `${old}:${outside.PATH}` };
  assert.match(enter(linked, env), /2\.39\.5 does not run it.*Git 2\.54/u);
  assert.equal(config(), before);
  accepts(linked, outside, [""]);
  git(primary, "config", "core.hooksPath", ".githooks");
  accepts(linked, outside);
  git(primary, "config", "--unset", "core.hooksPath");
}

function sourceArchive() {
  const outer = join(work, "outer");
  const unpacked = join(outer, "unpacked");
  mkdirSync(join(unpacked, "scripts"), { recursive: true });
  git(outer, "init", "-q");
  const before = config(outer);
  const path = "scripts/devenv-guard.sh";
  cpSync(join(root, path), join(unpacked, path));
  assert.match(enter(unpacked), /needs a Git checkout of pi-hand/u);
  assert.equal(config(outer), before);
}

// Someone's own hook of the guard's name stays, wherever it is set.
function sameName() {
  const key = "hook.pi-hand-devenv";
  const mine = `echo mine >>'${log}'`;
  for (const scope of ["--global", "--local"]) {
    git(primary, "config", scope, `${key}.command`, mine);
    assert.match(enter(linked), /already has other settings/u);
    git(primary, "config", scope, `${key}.event`, "pre-commit");
    const before = config();
    const text = enter(linked);
    assert.match(text, /already has other settings\. Nothing changed/u);
    assert.match(
      text,
      /git config --remove-section hook\.pi-hand-devenv \(with --global .*Then enter the shell again/u,
    );
    assert.ok(text.includes(`${scope.slice(2)}\t${key}.command ${mine}\n`));
    const guard = "scripts/devenv-guard.sh";
    assert.ok(!run(linked, shell(linked), "bash", guard, "install").ok);
    assert.equal(config(), before);
    accepts(linked, outside, ["mine"]);
    git(primary, "config", scope, "--remove-section", key);
  }
}

// A wrapper's Git variables must not lead the installer to its repository.
function inheritedVariables() {
  const outer = join(work, "outer");
  const before = config(outer);
  for (const name of ["GIT_DIR", "GIT_COMMON_DIR"]) {
    const env = { ...shell(linked), [name]: join(outer, ".git") };
    const text = enter(linked, env);
    assert.equal(config(outer), before, `${name} must not count`);
    assert.equal(/now need its devenv shell/u.test(text), name === "GIT_DIR");
  }
}

function worktrees() {
  // Only the worktree whose shell was entered is guarded.
  refuses(linked, outside);
  accepts(linked, shell(linked));
  accepts(primary, outside, [""]);
  accepts(sibling, outside, [""]);
  // Entering twice changes nothing and says nothing.
  const before = config();
  assert.equal(enter(linked), "");
  assert.equal(config(), before);
  enter(primary);
  assert.equal(config(), before);
  refuses(primary, outside);
  accepts(primary, shell(primary));
  accepts(sibling, outside, [""]);

  // Another worktree's shell does not count, nor half of a shell.
  const text = refuses(linked, shell(primary));
  assert.ok(text.includes(`This shell belongs to ${primary}\n`));
  refuses(linked, { ...outside, DEVENV_ROOT: linked });
  refuses(linked, { ...outside, [variable]: value });
  // The folder counts, not its spelling.
  symlinkSync(linked, join(work, "alias"));
  accepts(linked, shell(join(work, "alias")));
  // From a subfolder, Git runs the guard at the top.
  assert.ok(!commit(join(linked, "src"), outside, "--allow-empty").ok);
}

function stagedCheck() {
  const file = join(linked, "src/a.ts");
  for (const how of ["-a", "src/a.ts"]) {
    writeFileSync(file, "export   const a = 2\n");
    const bad = commit(linked, shell(linked), how);
    assert.ok(!bad.ok);
    assert.match(bad.text, /src\/a\.ts[\s\S]*Fix the files above/u);
    writeFileSync(file, `export const a = "${how}";\n`);
    assert.deepEqual(commit(linked, outside, how).ran, [""]);
    const good = commit(linked, shell(linked), how);
    assert.ok(good.ok, good.text);
    assert.equal(git(linked, "status", "--porcelain"), "");
  }
}

function existingHooks() {
  // "bun run hooks" from before: still one check, and none without a shell.
  git(primary, "config", "core.hooksPath", ".githooks");
  accepts(linked, shell(linked));
  refuses(linked, outside);
  accepts(sibling, outside);
  // Switched off by the user: it stays off, and the older check is back.
  git(primary, "config", "hook.pi-hand-devenv.enabled", "false");
  assert.match(enter(linked), /neither hook\.pi-hand-devenv\.enabled nor/u);
  accepts(linked, outside);
  git(primary, "config", "--unset", "hook.pi-hand-devenv.enabled");
  git(primary, "config", "--unset", "core.hooksPath");

  // Someone's own hooks, in the folder and in the settings, keep running.
  script(join(primary, ".git/hooks/pre-commit"), `echo folder >>'${log}'`);
  git(primary, "config", "hook.own.event", "pre-commit");
  git(primary, "config", "hook.own.command", `echo own >>'${log}'`);
  const before = config();
  enter(linked);
  assert.equal(config(), before);
  accepts(linked, shell(linked), ["bun", "own", "folder"]);
  refuses(linked, outside, ["own", "folder"]);
  git(primary, "config", "--remove-section", "hook.own");
  rmSync(join(primary, ".git/hooks/pre-commit"));
}

// The first entry in a new worktree of a clone whose settings are not fresh.
function firstEntries() {
  const key = "hook.pi-hand-devenv";
  const fresh = (name: string) => {
    git(primary, "worktree", "add", "-q", join(work, name));
    return join(work, name);
  };
  const complete = config();
  // Switched off and on again: the switch is the person's, and no obstacle.
  git(primary, "config", `${key}.enabled`, "true");
  const switched = config();
  const first = fresh("first");
  assert.match(enter(first), /now need its devenv shell/u);
  assert.equal(config(), switched);
  refuses(first, outside);
  git(primary, "config", "--unset", `${key}.enabled`);

  // An interrupted entry left only the command.
  git(primary, "config", "--unset", `${key}.event`);
  const second = fresh("second");
  enter(second);
  assert.equal(config(), complete);
  refuses(second, outside);

  // Another entry holds the lock: for good, then for a moment. Newer Git also
  // waits by itself, older Git may not.
  git(primary, "config", "--global", "core.configLockTimeout", "0");
  git(primary, "config", "--remove-section", key);
  const third = fresh("third");
  const lock = join(primary, ".git/config.lock");
  writeFileSync(lock, "");
  assert.match(enter(third), /No commit guard: cannot write .*config\.lock/u);
  accepts(third, outside, [""]);
  const release = `(sleep 0.2; rm '${lock}') &\n${enterShell}\nwait`;
  const { text } = run(third, shell(third), "bash", "-ec", release);
  git(primary, "config", "--global", "--unset", "core.configLockTimeout");
  assert.match(text, /now need its devenv shell/u);
  refuses(third, outside);
}

function moved() {
  const away = join(work, "away");
  git(primary, "worktree", "move", linked, away);
  refuses(away, outside);
  refuses(away, shell(linked));
  assert.equal(enter(away), "");
  accepts(away, shell(away));
  // The primary checkout has no command for it: move, then repair the links.
  const elsewhere = join(work, "else where [1]");
  renameSync(primary, elsewhere);
  git(elsewhere, "worktree", "repair", away, sibling);
  refuses(elsewhere, outside);
  refuses(elsewhere, shell(primary));
  accepts(elsewhere, shell(elsewhere));
  refuses(away, outside);
  accepts(sibling, outside, [""]);
  missingGuard(elsewhere, away);
}

function missingGuard(main: string, folder: string) {
  const guard = "scripts/devenv-guard.sh";
  const olderCheck = (on: boolean) =>
    git(
      main,
      "config",
      ...(on ? ["core.hooksPath", ".githooks"] : ["--unset", "core.hooksPath"]),
    );
  // Deleted or emptied but not staged: the branch still has a guard, so
  // nothing passes.
  for (const [on, empty] of [
    [true, false],
    [false, false],
    [true, true],
    [false, true],
  ] as const) {
    olderCheck(on);
    rmSync(join(folder, guard), { force: true });
    if (empty) {
      writeFileSync(join(folder, guard), "");
    }
    for (const env of [outside, shell(folder)]) {
      const { ok, text, ran } = commit(folder, env, "--allow-empty");
      assert.ok(!ok, "a missing guard must refuse");
      assert.match(
        text,
        /^Not committed\. .*git restore scripts\/devenv-guard\.sh\n.*devenv shell, .*devenv shell -- git commit\n$/u,
      );
      assert.deepEqual(ran, [""]);
    }
  }
  git(folder, "restore", guard);
  refuses(folder, outside);
  // A branch without the guard: only its own check, if it is turned on.
  git(folder, "rm", "-q", "--cached", guard);
  accepts(folder, outside, [""]);
  olderCheck(true);
  accepts(folder, outside);
}

// Asked of the host's Git itself, not of the installer under test.
const configuredHooks = () =>
  run(
    primary,
    outside,
    "git",
    "-c",
    "hook.probe.event=pre-commit",
    "-c",
    "hook.probe.command=true",
    "hook",
    "list",
    "pre-commit",
  ).text.includes("probe\n");

try {
  setUp();
  oldGit();
  sourceArchive();
  if (configuredHooks()) {
    sameName();
    inheritedVariables();
    worktrees();
    stagedCheck();
    existingHooks();
    firstEntries();
    moved();
    console.log(
      "Devenv guard: worktrees, siblings, other shells, moves, existing hooks and old Git passed.",
    );
  } else {
    console.log(
      "Devenv guard: old Git and source archive passed. SKIPPED, needs Git 2.54: worktrees, siblings, other shells, moves and existing hooks.",
    );
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
