import { messageText } from "./fixture.ts";
import { required } from "./required.ts";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configure, fixture, requests, server } from "./fixture.ts";
import { rpcTurn } from "./pictx-rpc.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "hand-telemetry-")));
const agent = join(home, "agent"),
  cwd = join(home, "project");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const flags = ["--hand-pictx", "--hand-feedback", "--hand-telemetry"];
const path = join(home, "sample.jsonl");
const command = [
  "printf READY",
  "pictx status",
  "pictx list largest",
  "pictx find sample",
].map((command) => ({ command, description: "Check sample" }));
const marker = "[pi-hand: turn ";
const next = (name: string) => join(home, name + ".jsonl");
const clean = (value: unknown) =>
  JSON.stringify(value).replaceAll(/Exit code: 0 · [\d.]+s/g, "Exit code: 0");
try {
  await mkdir(agent);
  await mkdir(cwd);
  await configure(agent, true, 100_000, true);
  fixture.usage = true;
  const probe = { cwd, env, path, flags, message: "Probe", command };
  const control = await rpcTurn({
    ...probe,
    flags: ["--hand-pictx"],
    path: next("control"),
  });
  requests.length = 0; // Repeat the exact call IDs.
  const run = await rpcTurn(probe);
  const sizes = run.calls.map((body, i) => {
    const tail = required(body.messages.at(-1));
    assert.equal(tail.role, "system");
    assert.ok(tail.content.startsWith(`${marker}${i + 1} | context ~`));
    assert.ok(
      tail.content.includes(
        `branch in ${i * 100} (cached ${i * 70}, written 0) out ${i * 12} | cost ${i ? "~$" + (i * 19) / 1e5 : "?"} |`,
      ),
    );
    assert.match(tail.content, /work [\d.]+s \| elapsed \d+s \| run \d+s\]$/);
    const before = { ...body, messages: body.messages.slice(0, -1) };
    assert.equal(clean(before), clean(control.calls[i]));
    return (
      Buffer.byteLength(JSON.stringify(body)) -
      Buffer.byteLength(JSON.stringify(before))
    );
  });
  console.log(`Per-call JSON bytes, initial/Bash/status/list/find: ${sizes}`);
  assert.ok(sizes.every((n) => n > 0 && n < 240));
  const resumed = await rpcTurn({ cwd, env, path, flags, message: "Resume" });
  assert.match(
    resumed.output,
    /turn 6 .*branch in 500 \(cached 350, written 0\) out 60/,
  );
  assert.ok(!(await readFile(path, "utf8")).includes(marker));
  assert.ok(
    !JSON.stringify(resumed.first.messages.slice(0, -1)).includes(marker),
  );
  const untrusted = await rpcTurn({
    ...probe,
    flags: [...flags, "--no-approve"],
    path: next("untrusted"),
    command: undefined,
  });
  assert.ok(!JSON.stringify(untrusted.calls).includes(marker));
  const disabled = await rpcTurn({
    ...probe,
    flags: ["--hand-telemetry", "--no-tools"],
    path: next("disabled"),
    command: undefined,
  });
  assert.ok(disabled.output.startsWith(marker));
  assert.equal(disabled.first.tools?.length ?? 0, 0);
  // Exercise the public Pi extension directly, without the standalone RPC adapter.
  for (const [name, extra, expected] of [
    ["default", ["--hand"], true],
    ["trial", ["--hand", "--no-hand-telemetry"], false],
    ["both", ["--hand", "--hand-telemetry", "--no-hand-telemetry"], false],
    ["reversed", ["--hand", "--no-hand-telemetry", "--hand-telemetry"], false],
    ["inert", [], false],
    ["flag-only", ["--hand-telemetry"], false],
    ["untrusted", ["--hand", "--no-approve"], false],
  ] as const) {
    const native = await rpcTurn({
      cwd,
      env,
      stock: true,
      path: next(`native-${name}`),
      message: "Probe",
      flags: ["-e", join(import.meta.dir, ".."), ...extra],
    });
    assert.equal(JSON.stringify(native.calls).includes(marker), expected, name);
    if (expected) {
      assert.ok(native.output.startsWith(marker));
    }
  }
  const forced = join(home, "forced.ts");
  await writeFile(
    forced,
    `export default pi => pi.on('before_agent_start', e => { e.systemPromptOptions.forceSystemPrompt = 'FIXED'; });`,
  );
  const override = await rpcTurn({
    ...probe,
    flags: [...flags, "-e", forced],
    path: next("forced"),
    command: "printf READY",
  });
  assert.equal(override.first.messages[0]?.content, "FIXED");
  assert.ok(!JSON.stringify(override.calls).includes(marker));
  assert.ok(override.output.includes("[pi-hand: context ~"));
  await olderHistory();
  const { focusTrials } = await import("./focus-trials.ts");
  await focusTrials({ cwd, env, path: next("focused") });
  const large = next("large");
  await writeFile(join(cwd, "log"), "x".repeat(20_000));
  await rpcTurn({ ...probe, path: large, command: "cat log" });
  const review = await rpcTurn({
    ...probe,
    path: large,
    flags: [...flags, "--hand-strategy", "actionable"],
    command: [required(command[0]), required(command[0])],
  });
  assert.match(
    messageText(required(required(review.calls[1]).messages.at(-2))),
    /1 eligible Bash, .*pictx inspect/,
  );
  assert.ok(!JSON.stringify(review.last).includes("eligible Bash,"));
  assert.ok(
    review.calls.every((b) =>
      messageText(required(b.messages.at(-1))).startsWith(marker),
    ),
  );
  const proactive = next("proactive");
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: {
        reserveTokens: 5555,
        modelOverrides: { "localtest/fixture": { reserveTokens: 1000 } },
      },
    }),
  );
  const auto = { ...probe, flags: ["--hand-telemetry"], path: proactive };
  await rpcTurn({ ...auto, command: "cat log" });
  const prior = SessionManager.open(proactive, home, cwd).getBranch();
  const id = required(
    prior.find((e) => e.type === "message" && e.message.role === "assistant"),
  ).id;
  const actions = [
    "printf START",
    "printf STILL",
    "pictx review",
    `pictx exclude ${id}`,
    "printf HIGH",
    "printf COOL",
    "printf HIGH",
  ];
  const runPolicy = await rpcTurn({
    ...auto,
    approve: true,
    inputs: [70_000, 74_000, 76_000, 85_000, 86_000, 60_000, 85_000],
    command: actions.map((command) => ({
      command,
      description: "Context test",
    })),
  });
  const tails = runPolicy.calls.map((b) =>
    messageText(required(b.messages.at(-1))),
  );
  const defaultBytes = runPolicy.calls.map(
    (body) => Buffer.byteLength(JSON.stringify(body.messages.at(-1))) + 1,
  );
  console.log(`Default tail JSON bytes: ${defaultBytes}`);
  assert.ok(defaultBytes.every((n) => n > 0 && n < 512));
  assert.match(
    required(tails[0]),
    /eligible 1\/\d+B max \d+B .*LARGE: pictx review/,
  );
  assert.match(
    required(tails[1]),
    /until compact ~28\d{3} .*REVIEW: pictx review/,
  );
  assert.doesNotMatch(required(tails[2]), /REVIEW|HIGH|LARGE/);
  assert.match(required(tails[2]), /review due/);
  assert.doesNotMatch(required(tails[3]), /review due/);
  assert.match(required(tails[3]), /last review turn \d+, growth ~\d+/);
  assert.match(
    required(tails[4]),
    /eligible 0\/0B .*edits 1 active 1 projected removed ~[1-9]\d+ tokens .*HIGH: no candidates/,
  );
  assert.doesNotMatch(required(tails[5]), /HIGH/);
  assert.match(required(tails[7]), /HIGH: no candidates/);
  assert.equal(runPolicy.dialogs, 0);
  assert.ok(!JSON.stringify(runPolicy.last).includes("x".repeat(1000)));
  assert.ok(!(await readFile(proactive, "utf8")).includes("until compact"));
  const resumedPolicy = await rpcTurn({ ...auto, command: undefined });
  assert.match(resumedPolicy.output, /edits 1 active 1 .*last review none/);
  console.log("Model-facing inventory:", tails[0], tails[4]);
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({ compaction: { enabled: false } }),
  );
  const off = await rpcTurn({ ...auto, command: undefined });
  assert.match(off.output, /until compact off/);
  const small = { ...auto, path: next("small") };
  await rpcTurn({ ...small, command: "printf SMALL" });
  const smallId = required(
    SessionManager.open(small.path, home, cwd)
      .getBranch()
      .find((e) => e.type === "message" && e.message.role === "assistant"),
  ).id;
  const restored = await rpcTurn({
    ...small,
    approve: true,
    inputs: [86_000, 87_000, 88_000],
    command: [
      `pictx exclude ${smallId}`,
      `pictx restore ${smallId}`,
      "printf DONE",
    ].map((command) => ({ command, description: "Small pair transition" })),
  });
  const notices = restored.calls.map((b) =>
    messageText(required(b.messages.at(-1))),
  );
  assert.match(required(notices[1]), /eligible 0\/.*HIGH: no candidates/);
  assert.match(required(notices[2]), /eligible 1\/.*review due/);
  assert.doesNotMatch(required(notices[3]), /review due|HIGH|LARGE/);
  fixture.usage = false;
  const unknown = await rpcTurn({
    ...probe,
    path: next("unknown"),
    command: "printf READY",
  });
  assert.match(unknown.output, /branch tokens \? \| cost \?/);
  await configure(agent);
  const fallback = await rpcTurn({
    ...probe,
    path: next("fallback"),
    command: "printf READY",
  });
  assert.ok(!JSON.stringify(fallback.calls).includes(marker));
  assert.match(fallback.output, /\[pi-hand: context ~/);
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}

async function olderHistory() {
  const local = {
    cwd,
    env,
    path: next("older"),
    flags: ["--hand-telemetry"],
    message: "Prior work",
  };
  await writeFile(join(cwd, "sample"), "a".repeat(1120));
  await rpcTurn({
    ...local,
    command: Array.from({ length: 4 }, () => ({
      command: "cat sample",
      description: "OLD_PRIVATE",
    })),
  });
  const recent = await rpcTurn({
    ...local,
    message: "New work",
    command: "printf CURRENT",
  });
  assert.doesNotMatch(recent.output, /older 4\//);
  const later = await rpcTurn({
    ...local,
    message: "Continue",
    command: "pictx review older 2",
  });
  const text = messageText(required(later.first.messages.at(-1)));
  assert.match(text, /older 4\/\d+B ID:bytes (?:[\w-]+:\d+ ){2}[\w-]+:\d+;/);
  assert.doesNotMatch(text, /OLD_PRIVATE|CURRENT/);
  const page = messageText(required(later.last.messages.at(-2)));
  assert.match(page, /Older originals .*page 2\/2/);
  assert.doesNotMatch(page, /PRIVATE|CURRENT/);
  assert.doesNotMatch(later.output, /older 4\//);
  assert.ok(!(await readFile(local.path, "utf8")).includes("ID:bytes"));
  const locked = await rpcTurn({
    ...local,
    flags: [...local.flags, "--hand-read-only"],
  });
  assert.doesNotMatch(locked.output, /older 4\//);
}
