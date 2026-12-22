import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { dirname, join, relative, isAbsolute, sep } from "node:path";
import { checkouts, git, herdrSpace, settings } from "./worktree-config.ts";

function printLine(line: string) {
  process.stdout.write(line + "\n");
}
const usage = `bun run worktree NAME [--start | --herdr]
bun run worktree list
bun run worktree remove NAME

Create a branch from the current commit and install locked dependencies.
--start runs bun start here (or via PI_HAND_WORKTREE_LAUNCH).
--herdr opens a background tab in the originating space.
Removal keeps the branch. See docs/DEVELOPMENT.md for .env settings.`;

function inside(root: string, path: string) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}
function validate(name: string) {
  if (
    !/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/u.test(name) ||
    git(process.cwd(), "check-ref-format", "--branch", name) !== name
  ) {
    throw Error(
      "Use a valid Git branch name with letters, digits, _, -, / or .",
    );
  }
}
function remove(cwd: string, name: string, path: string) {
  const trees = checkouts(cwd);
  const entry = trees.find((e) => e.branch === name);
  if (
    !entry ||
    entry.path !== path ||
    entry.path === trees[0]?.path ||
    inside(path, cwd)
  ) {
    throw Error(
      "Refusing removal: expected a different linked worktree with this exact branch and destination",
    );
  }
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw Error(
      "Worktree directory missing. Inspect git worktree prune --dry-run.",
    );
  }
  if (
    git(path, "ls-files", "-v", "-z")
      .split("\0")
      .some((f) => /^[a-zS] /u.test(f))
  ) {
    throw Error(
      "Refusing removal: check assume-unchanged and skip-worktree files.",
    );
  }
  // Git silently deletes ignored files, and may skip untracked status.
  const ignored = git(
    path,
    "ls-files",
    "-z",
    "--others",
    "--ignored",
    "--exclude-standard",
    "--directory",
  ).split("\0");
  if (ignored.some((f) => f && f !== "node_modules/")) {
    throw Error(
      "Move ignored files other than node_modules out of the worktree before removal",
    );
  }
  git(cwd, "-c", "status.showUntrackedFiles=all", "worktree", "remove", path);
  printLine(`Removed ${path}; kept branch ${name}.`);
}
// Canonicalize existing ancestors without creating a rejected directory.
function prospective(path: string): string {
  let ancestor = path;
  while (!lstatSync(ancestor, { throwIfNoEntry: false })) {
    const parent = dirname(ancestor);
    if (parent === ancestor) {
      throw Error("Missing worktree volume");
    }
    ancestor = parent;
  }
  return join(realpathSync(ancestor), relative(ancestor, path));
}
function create(cwd: string, name: string, path: string, command?: string) {
  const commit = git(cwd, "rev-parse", "--verify", "HEAD");
  const trees = checkouts(cwd);
  if (
    lstatSync(path, { throwIfNoEntry: false }) ||
    trees.some(
      (e) => e.path === path || e.branch === name || inside(e.path, path),
    )
  ) {
    throw Error(
      "Choose a new branch and unused destination outside existing worktrees",
    );
  }
  mkdirSync(dirname(path), { recursive: true });
  if (realpathSync(dirname(path)) !== dirname(path)) {
    throw Error("Worktree destination changed");
  }
  const run = (program: string, args: Array<string>) =>
    execFileSync(program, args, { cwd, stdio: "inherit" });
  if (command) {
    run(command, [name, path, commit]);
  } else {
    run("git", ["worktree", "add", "-b", name, "--", path, commit]);
  }
  const created = checkouts(cwd).find((e) => e.path === path);
  if (
    !created ||
    created.branch !== name ||
    created.head !== commit ||
    realpathSync(path) !== path
  ) {
    throw Error(
      "Creator did not register the requested branch, directory and commit. Check git worktree list.",
    );
  }
  printLine(`Worktree: ${path}`);
  execFileSync(
    process.execPath,
    ["--no-env-file", "install", "--frozen-lockfile", "--ignore-scripts"],
    { cwd: path, stdio: "inherit" },
  );
}
function start(path: string, name: string, space?: string) {
  if (space) {
    const tab = {
      space,
      name,
      folder: path,
      argv: [process.execPath, "start"],
      focus: false,
    };
    execFileSync("herdr-app", ["do", "tab.new", JSON.stringify(tab)], {
      stdio: "inherit",
    });
    return;
  }
  process.chdir(path);
  if (process.platform !== "win32" && process.execve) {
    process.execve(process.execPath, [process.execPath, "start"], process.env);
  }
  execFileSync(process.execPath, ["start"], { stdio: "inherit" });
}
function options(args: Array<string>) {
  const [action, option] = args;
  if (!action || action === "list" || args.length > 2) {
    throw Error(usage);
  }
  if (action === "remove") {
    if (!option) {
      throw Error(usage);
    }
    return { name: option, mode: "remove" };
  }
  if (option !== undefined && option !== "--start" && option !== "--herdr") {
    throw Error(usage);
  }
  return { name: action, mode: option };
}
function main(args: Array<string>) {
  const cwd = realpathSync(process.cwd());
  if (!args.length || args[0] === "--help") {
    printLine(usage);
    return;
  }
  if (args[0] === "list" && args.length === 1) {
    printLine(git(cwd, "worktree", "list"));
    return;
  }
  const { name, mode } = options(args);
  const primary = checkouts(cwd)[0]?.path;
  if (!primary) {
    throw Error(usage);
  }
  const config = settings(primary);
  validate(name);
  const leaf = name.replaceAll("/", "-");
  if (mode === "remove") {
    return remove(cwd, name, join(realpathSync(config.directory), leaf));
  }
  const space =
    mode === "--herdr" || (mode && config.launch === "herdr")
      ? herdrSpace()
      : undefined;
  const path = join(prospective(config.directory), leaf);
  create(cwd, name, path, config.command);
  if (mode) {
    start(path, name, space);
  } else {
    printLine("Change into the worktree and run bun start.");
  }
}
try {
  // Repository selectors inherited from hooks must not redirect checks or
  // the creator to a different index, worktree or object store.
  const overrides = git(process.cwd(), "rev-parse", "--local-env-vars").split(
    /\r?\n/u,
  );
  for (const key of overrides) {
    if (process.env[key] !== undefined) {
      throw Error(`Unset ${key} before using the worktree helper.`);
    }
  }
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(
    (error instanceof Error ? error.message : "Worktree command failed") + "\n",
  );
  process.exitCode = 1;
}
