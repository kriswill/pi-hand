// Run the real CLI against disposable binaries. No network or publisher on PATH.
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { field, objectJSON, present } from "../src/values.ts";
import {
  base,
  meta,
  repo,
  sha,
  state,
  tag,
  url,
  version,
} from "./release-fixture.ts";

const published = {
  ...meta,
  private: false,
  license: "MIT",
  dependencies: { "smol-toml": "1.9.1" },
};
async function fixture(home: string) {
  const manifest = {
    ...published,
    repository: { url: `git+${url}.git` },
    pi: {
      image: `https://raw.githubusercontent.com/${repo}/v${version}/media/demo.gif`,
    },
  };
  const tgz = await new Bun.Archive(
    {
      "package/package.json": JSON.stringify(manifest),
      "package/LICENSE.md": "notice",
      "package/THIRD_PARTY_NOTICES.md": "notice",
    },
    { compress: "gzip" },
  ).bytes();
  writeFileSync(join(home, "pi-hand.tgz"), tgz);
  await Bun.Archive.write(join(home, "npm.zip"), { "pi-hand.tgz": tgz });
  const windows = "pi-hand-windows.zip";
  await Bun.Archive.write(join(home, "windows.zip"), {
    [windows]: "windows",
    [`${windows}.sha256`]: `${Bun.SHA256.hash("windows", "hex")}  ${windows}\n`,
  });
  writeFileSync(
    join(home, "notes"),
    "Guide /v1.2.3/ --ignore-scripts pi-hand --self-test",
  );
  writeFileSync(
    join(home, "state"),
    JSON.stringify({ writes: [], assets: {} }),
  );
  const checkout = join(home, "checkout");
  mkdirSync(checkout);
  symlinkSync(join(import.meta.dir, "../scripts"), join(checkout, "scripts"));
  writeFileSync(join(checkout, "package.json"), JSON.stringify(meta, null, 2));
  for (const tool of ["git", "gh", "curl"]) {
    writeFileSync(
      join(home, tool),
      `#!${present(Bun.which("bash"))}\nexec "$BUN_BIN" --no-env-file "$STAND_IN" ${tool} "$@"\n`,
      { mode: 0o700 },
    );
  }
  for (const tool of [
    "bash",
    "jq",
    "tar",
    "gzip",
    "zip",
    "mkdir",
    "sha256sum",
    "mktemp",
    "rm",
    "node",
    "sleep",
  ]) {
    symlinkSync(present(Bun.which(tool)), join(home, tool));
  }
}
function commands(home: string) {
  const receipts = join(home, "pi-hand/releases", version);
  function cli(cmd: string, at = "", fail = false, apply = true) {
    const args = [
      process.execPath,
      "--no-env-file",
      "scripts/release/cli.ts",
      cmd,
      version,
      "--json",
    ];
    if (!["status", "recover", "audit"].includes(cmd)) {
      args.push(
        "--expect",
        cmd === "pr" ? tag : sha,
        "--file",
        join(home, "notes"),
      );
      if (apply) {
        args.push("--apply");
      }
    }
    const result = invoke(home, args, at);
    assert.equal(
      result.exitCode,
      fail ? 1 : 0,
      `${cmd} ${at}: ${result.stdout} ${result.stderr}`,
    );
    return objectJSON(result.stdout.toString());
  }
  function crash(cmd: string, at: string) {
    const response = cli(cmd, at, true);
    const before = state(home).writes;
    assert.equal(
      before.at(-1),
      at === "delayed" ? "dispatch" : at,
      JSON.stringify(response),
    );
    assert.equal(cli("recover").action, "reconcile");
    cli(cmd, "", true);
    assert.deepEqual(state(home).writes, before);
    // Simulate operator reconciliation of exactly one known pending mutation.
    renameSync(join(receipts, "pending.json"), join(home, `${at}.json`));
  }
  return {
    cli,
    crash,
    events: () => readFileSync(join(receipts, "events.jsonl"), "utf8"),
  };
}
// A refused text stops before the fence, in the preview too.
function refuse(
  home: string,
  { cli, events }: Pick<ReturnType<typeof commands>, "cli" | "events">,
) {
  const file = join(home, "notes");
  const notes = readFileSync(file, "utf8");
  const before = events();
  writeFileSync(file, notes.replace("--self-test", ""));
  for (const apply of [false, true]) {
    const { message } = cli("draft", "", true, apply);
    assert.match(String(message), /lack pi-hand --self-test/u);
  }
  assert.equal(events(), before);
  writeFileSync(file, notes);
  assert.equal(cli("status").action, "draft");
}
function rehearse(home: string) {
  const { cli, crash, events } = commands(home);
  cli("pr", "outage", true);
  assert.deepEqual(state(home).writes, []);
  crash("pr", "branch");
  const receipt = objectJSON(readFileSync(join(home, "branch.json"), "utf8"));
  assert.equal(receipt.commit, tag);
  assert.equal(receipt.reviewedHead, tag);
  assert.equal(receipt.base, base);
  assert.equal(objectJSON(present(events().split("\n")[0])).commit, tag);
  crash("pr", "pr");
  assert.equal(cli("recover").action, "review");
  writeFileSync(
    join(home, "state"),
    JSON.stringify({ ...state(home), merged: true }),
  );
  cli("validate", "", false, false);
  assert.deepEqual(state(home).writes, ["branch", "pr"]);
  crash("validate", "delayed");
  assert(events().includes("dispatched:72"));
  assert.equal(cli("status").action, "tag");
  crash("tag", "push");
  assert.equal(cli("status").action, "approval");
  // Model an owner-approved deployment; never expose a publisher to the CLI.
  writeFileSync(
    join(home, "state"),
    JSON.stringify({ ...state(home), published: true }),
  );
  refuse(home, { cli, events });
  crash("draft", "draft");
  const assets = Array.from({ length: 6 }, (_, i) => `asset${i + 1}`);
  for (const name of assets) {
    crash("draft", name);
  }
  crash("publish-page", "page");
  assert.deepEqual(field(cli("audit").result, "missing"), []);
  crash("cleanup", "cleanup");
  assert.equal(cli("recover").action, "audit");
  assert.equal(cli("audit").state, "COMPLETE");
  assert.deepEqual(state(home).writes, [
    "branch",
    "pr",
    "dispatch",
    "sign",
    "reserve",
    "push",
    "draft",
    ...assets,
    "page",
    "cleanup",
  ]);
  console.log(
    "Offline release: lost replies, restart reconciliation and six partial uploads passed; no duplicate writes.",
  );
}
const home = mkdtempSync(join(tmpdir(), "hand-rehearsal-"));
try {
  await fixture(home);
  rehearse(home);
} finally {
  rmSync(home, { recursive: true, force: true });
}

function invoke(home: string, args: Array<string>, at: string) {
  return Bun.spawnSync(args, {
    cwd: join(home, "checkout"),
    env: {
      HOME: home,
      XDG_STATE_HOME: home,
      PATH: home,
      FIXTURE: home,
      INTERRUPT: at,
      BUN_BIN: process.execPath,
      STAND_IN: join(import.meta.dir, "release-fixture.ts"),
    },
    timeout: 45_000,
    stdout: "pipe",
    stderr: "pipe",
  });
}
