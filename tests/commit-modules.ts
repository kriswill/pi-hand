// The commit hook and the committed modules, in a temporary repository with real commits.
// Inside `devenv shell` it also builds them.
import assert from "node:assert/strict";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const work = mkdtempSync(join(tmpdir(), "pi-hand-modules-"));
const repo = join(work, "repo");
const temporary = join(work, "tmp");
const plain: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  // Blood keeps its packages there. Git must not read the user's settings.
  HOME: process.env.HOME,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  TMPDIR: temporary,
};
const compiler = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => name.startsWith("BLOOD_")),
);
function run(env: NodeJS.ProcessEnv, ...command: Array<string>) {
  const child = Bun.spawnSync(command, { cwd: repo, env });
  return {
    ok: child.success,
    text: child.stdout.toString() + child.stderr.toString(),
  };
}
function git(...args: Array<string>) {
  const { ok, text } = run(plain, "git", ...args);
  assert.ok(ok, `git ${args.join(" ")}:\n${text}`);
}
function commit(env: NodeJS.ProcessEnv) {
  git("add", "-A");
  return run(env, "git", "commit", "-q", "-m", "change");
}
function refuses(env: NodeJS.ProcessEnv, problem: RegExp) {
  const { ok, text } = commit(env);
  assert.ok(!ok, "the commit should fail");
  assert.match(text, problem);
  assert.match(text, /Not committed/);
}
/** Writes the fingerprint for whatever is there, as somebody could by hand. */
function stamp() {
  const { ok, text } = run(
    plain,
    process.execPath,
    "-e",
    `import { modules, fingerprint } from "./scripts/blood-build.ts";
     await Bun.write(modules.stamp, fingerprint(modules));`,
  );
  assert.ok(ok, text);
}
const source = join(repo, "blood/client/app.blood");
const module = join(repo, "wasm/sessions.wasm");
try {
  mkdirSync(repo);
  mkdirSync(temporary);
  for (const path of [
    ".githooks",
    "scripts/pre-commit.ts",
    "scripts/blood-build.ts",
    "tsconfig.json",
    "oxlint.config.ts",
    "bunfig.toml",
    "package.json",
    "package.lock",
    "workspace.blood",
    "blood-toolchain.json",
    "blood",
    "wasm",
    "tui/hand.wasm",
  ]) {
    cpSync(join(root, path), join(repo, path), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(repo, "node_modules"));
  await Bun.write(join(repo, ".gitignore"), "node_modules\n");
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("add", ".");
  git("commit", "-q", "-m", "start");
  git("config", "core.hooksPath", ".githooks");

  // A changed source without a build, and a deleted one.
  appendFileSync(source, "\n// Only a remark.\n");
  refuses(plain, /blood\/wasm\.sha256 is stale/);
  git("reset", "-q", "--hard");
  rmSync(source);
  refuses(plain, /blood\/wasm\.sha256 is stale/);
  git("reset", "-q", "--hard");
  // A module that did not come from the source.
  appendFileSync(module, new Uint8Array([0, 2, 1, 120]));
  refuses(plain, /blood\/wasm\.sha256 is stale/);
  stamp();
  if (compiler.BLOOD_WASM_CC) {
    const env = { ...plain, ...compiler };
    refuses(env, /wasm\/sessions\.wasm is stale/);
    git("reset", "-q", "--hard");
    appendFileSync(source, "\n// Only a remark.\n");
    stamp();
    const { ok, text } = commit(env);
    assert.ok(ok, text);
    assert.equal(text, "");
  } else {
    // No hash can tell. The user hears that nothing has compared them.
    const { ok, text } = commit(plain);
    assert.ok(ok, text);
    assert.match(text, /not built again/);
  }
  // Blood keeps a folder of its own there.
  const left = readdirSync(temporary).filter((x) => !x.startsWith("blood-"));
  assert.deepEqual(left, []);
  console.log(
    `Commit hook: forgotten builds${compiler.BLOOD_WASM_CC ? " and foreign modules" : ""} refused.`,
  );
} finally {
  rmSync(work, { recursive: true, force: true });
}
