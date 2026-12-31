// Format, lint and types of the staged files, as they will be committed, and
// whether the modules still come from the code in blood/. The checks read a copy of the index, so unstaged work and the index stay as they
// are. bun run ci still checks the whole project.
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const hooks = ".githooks";
const sources =
  /^(?:(?:oxlint\.config|start)\.ts|(?:src|tui|tests|scripts|bin|windows|dev)\/.*\.(?:ts|mjs))$/;
// The checker refuses files that tsconfig.json does not include.
const typed =
  /^(?:start\.ts|(?:src|tui|tests|scripts)\/.*\.ts|dev\/[^/]*\.ts)$/;
// What the committed modules are built from, and themselves.
const compiled =
  /^(?:blood\/|wasm\/|tui\/hand\.wasm$|package\.lock$|workspace\.blood$|blood-toolchain\.json$|devenv\.(?:nix|lock|yaml)$|scripts\/blood-build\.ts$)/;
const say = (text: string) => process.stderr.write(`${text}\n`);

function git(...args: Array<string>) {
  const run = Bun.spawnSync(["git", ...args], { stderr: "inherit" });
  if (!run.success) {
    throw Error(`git ${args[0]} failed`);
  }
  return run.stdout.toString();
}
// Never switch off hooks that are already there.
function install() {
  // In a source archive, Git would answer for a repository around it.
  if (
    !existsSync(`${hooks}/pre-commit`) ||
    git("rev-parse", "--show-prefix").trim()
  ) {
    say("Nothing changed: the commit hook needs a Git checkout of pi-hand.");
    return false;
  }
  const { stdout } = Bun.spawnSync([
    "git",
    "config",
    "--get",
    "core.hooksPath",
  ]);
  const path = stdout.toString().trim();
  const own = resolve(git("rev-parse", "--git-common-dir").trim(), "hooks");
  const others =
    existsSync(own) &&
    readdirSync(own).some((name) => !name.endsWith(".sample"));
  if (path !== hooks && (path || others)) {
    say(
      `Nothing changed: you already have Git hooks in ${path || own}. Call ${hooks}/pre-commit from yours.`,
    );
    return false;
  }
  git("config", "--local", "core.hooksPath", hooks);
  say("Commits in this clone now check their staged files.");
  return true;
}
// A renamed file counts as new, and as deleted.
const staged = (kinds: string) =>
  git(
    "diff",
    "--cached",
    "--name-only",
    "--no-renames",
    `--diff-filter=${kinds}`,
    "-z",
  ).split("\0");

function snapshot() {
  const copy = mkdtempSync(join(tmpdir(), "pi-hand-commit-"));
  process.on("exit", () => rmSync(copy, { recursive: true, force: true }));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => process.exit(1));
  }
  git("checkout-index", "--all", `--prefix=${copy}/`);
  symlinkSync(resolve("node_modules"), join(copy, "node_modules"), "junction");
  return copy;
}
// Without a file, Bun would check the whole project.
const passes = (cwd: string, command: string, files: Array<string>) =>
  !files.length ||
  runs(cwd, [...command.split(" "), ...files.map((path) => `./${path}`)]);
async function runs(cwd: string, command: Array<string>) {
  // Git points its own variables at the real repository.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const child = Bun.spawn([process.execPath, ...command], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
  const output = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  const passed = (await child.exited) === 0;
  if (!passed) {
    say(output.join("").replaceAll(`${cwd}/`, "").trim());
  }
  return passed;
}
async function check() {
  const paths = staged("AMT").filter((path) => sources.test(path));
  const builds = staged("ADMT").some((path) => compiled.test(path));
  if (!paths.length && !builds) {
    return true;
  }
  if (!existsSync("node_modules")) {
    say(
      "Not committed. The checks need: bun install --frozen-lockfile --ignore-scripts",
    );
    return false;
  }
  const copy = snapshot();
  const files = paths.filter((path) => lstatSync(join(copy, path)).isFile());
  const results = await Promise.all([
    passes(copy, "fmt --check", files),
    passes(
      copy,
      "lint --no-script --config=oxlint.config.ts --max-warnings=0",
      files.filter((path) => path !== "oxlint.config.ts"),
    ),
    passes(
      copy,
      "check --no-script --no-follow-imports --no-pretty",
      files.filter((path) => typed.test(path)),
    ),
    !builds ||
      runs(copy, ["--no-env-file", "scripts/blood-build.ts", "--modules"]),
  ]);
  if (builds && !process.env.BLOOD_WASM_CC) {
    say(
      "The modules were not built again to compare them. That needs `devenv shell`.",
    );
  }
  const passed = !results.includes(false);
  if (!passed) {
    say("Not committed. Fix the files above and stage them again.");
  }
  return passed;
}
const passed = process.argv[2] === "--install" ? install() : await check();
process.exitCode = passed ? 0 : 1;
