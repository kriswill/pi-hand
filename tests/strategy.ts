import { messageText } from "./fixture.ts";
import { field } from "../src/values.ts";
import { branch as forkSession, firstAssistant } from "./branches.ts";
import { required } from "./required.ts";
// Compare scripted actions, not model decisions. All measurements use actual RPC request copies.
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
import { instruction, reminder } from "../src/context/strategy.ts";
import { configure, fixture, requests, server } from "./fixture.ts";
import { rpcTurn } from "./pictx-rpc.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-strategy-")));
const agent = join(home, "agent"),
  cwd = join(home, "project");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const flags = ["--hand-feedback", "--hand-pictx", "--hand-proposals"];
const pressure = ["--hand-strategy", "pressure-aware"];
const actionable = ["--hand-strategy", "actionable"];
const size = ["--hand-strategy", "size-aware"];
const adaptive = ["--hand-strategy", "adaptive"];
const instructed = ["--hand-strategy", "instructed"];
const run = async (
  path: string,
  strategy: Array<string>,
  inputs: Array<number>,
  base = flags,
) => {
  const turn = await rpcTurn({
    cwd,
    env,
    path,
    flags: [...base, ...strategy],
    inputs,
    message: "Continue the build checks.",
    command: "printf CHECK",
  });
  assert.equal(turn.errors + turn.dialogs, 0);
  const saved = await readFile(path, "utf8");
  assert.ok(!saved.includes(reminder) && !saved.includes("eligible Bash,"));
  for (const entry of SessionManager.open(path, home, cwd).getBranch()) {
    if (JSON.stringify(entry).includes(instruction)) {
      assert.ok(entry.type === "message" && entry.message.role === "system");
    }
    if (entry.type === "custom" && entry.customType === "pi-hand:context") {
      assert.notEqual(field(entry.data, "origin"), "model");
    }
  }
  const first = turn.first.messages[0];
  for (const body of turn.calls) {
    assert.deepEqual(body.messages[0], first);
    assert.deepEqual(body.tools, turn.first.tools);
    assert.doesNotMatch(
      JSON.stringify(body.messages.slice(0, -1)),
      /eligible Bash,|Consider pictx list/,
    );
  }
  const results = turn.calls
    .slice(1)
    .map((b) => messageText(required(b.messages.at(-1))));
  const estimates = results.map((s) => Number(s.match(/context ~(\d+)/)?.[1]));
  const triggered = results.flatMap((s, i) =>
    s.includes(reminder) || s.includes("eligible Bash,") ? [i] : [],
  );
  return { ...turn, triggered, estimates };
};

try {
  await mkdir(agent);
  await mkdir(cwd);
  await configure(agent);
  fixture.usage = true;
  const path = join(home, "seed.jsonl");
  await writeFile(join(cwd, "log"), "build data\n".repeat(1600));
  await rpcTurn({
    cwd,
    env,
    path,
    flags,
    command: "cat log",
    message: "Review the obsolete build.",
  });
  const base = SessionManager.open(path, home, cwd);
  const fork = () => forkSession(base);
  const calibration = await run(fork(), [], [100]);
  // Use the measured tool-result overhead to hit the exact threshold on both builds.
  const offset = required(calibration.estimates[0]) - 100;
  async function compare(
    label: string,
    session: SessionManager,
    ramp: Array<number>,
    variants: Array<[Array<string>, Array<number>]>,
  ) {
    const inputs = ramp.map((n) => n - offset);
    const count = requests.length;
    const capture = async (
      strategy: Array<string>,
      expected: Array<number>,
    ) => {
      requests.length = count; // identical fixture call IDs on sibling branches
      const result = await run(forkSession(session), strategy, inputs);
      assert.deepEqual(result.estimates, ramp);
      assert.deepEqual(result.triggered, expected, `${label}: ${strategy[1]}`);
      const bodies = result.calls.map(normalizeDuration);
      for (const body of bodies) {
        assert.equal(
          body.split(instruction).length - 1,
          Number(strategy === instructed),
        );
      }
      return bodies;
    };
    const pair = firstAssistant(session);
    const passive = await capture([], []);
    const originalBytes = Buffer.byteLength(
      messageText(
        required(
          required(requests[count]).messages.find((m) => m.role === "tool"),
        ),
        // The line below it is not part of the output.
      ).replace(/\n\n\[pi-hand: context ~\d+\/\d+ tokens\]$/u, ""),
    );
    for (const [strategy, expected] of variants) {
      const bodies = await capture(strategy, expected);
      const cost = bodies.map((body, i) => {
        if (strategy === actionable && expected.includes(i - 1)) {
          const n = originalBytes;
          const note = `; 1 eligible Bash, ${n} B; largest ${n} B: pictx inspect ${pair.id}`;
          assert.ok(
            body.replace(note, "") === passive[i],
            `wrong feedback: ${body.slice(-180)}`,
          );
          return Buffer.byteLength(note);
        }
        const clean = body
          .replace(String.raw`\n` + instruction, "")
          .replace("; " + reminder, "");
        assert.ok(clean === passive[i], `unrelated change at request ${i}`);
        return Buffer.byteLength(body) - Buffer.byteLength(clean);
      });
      console.log(
        `${label}: ${strategy[1]} vs passive: ${cost.join(",")} bytes; total +${cost.reduce((a, b) => a + b)} bytes`,
      );
      assert.ok(Math.max(...cost) <= 96);
    }
  }
  const ramp = [
    69_999, 70_000, 74_000, 60_000, 70_001, 59_999, 71_000, 58_000, 72_000,
  ];
  await compare("thresholds", base, ramp, [
    [["--hand-strategy", "passive"], []],
    [instructed, []],
    [pressure, [1, 6]],
    [size, [0]],
    [adaptive, [1, 6]],
    [actionable, [1, 6]],
  ]);
  const growth = [
    8000, 35_000, 60_000, 69_999, 70_000, 74_000, 58_000, 72_000, 73_000,
  ];
  for (const n of [4096, 17_271, 36_864]) {
    const seed = join(home, `size-${n}.jsonl`);
    await writeFile(join(cwd, "log"), "x".repeat(n));
    const prior = await rpcTurn({
      cwd,
      env,
      path: seed,
      flags,
      command: "cat log",
      message: "Review the build.",
    });
    assert.equal(prior.errors + prior.dialogs, 0);
    assert.ok(prior.output.startsWith("x".repeat(n)));
    await compare(`${n} B`, SessionManager.open(seed, home, cwd), growth, [
      [pressure, [4, 7]],
      [size, n === 4096 ? [] : [0]],
      [adaptive, n === 4096 ? [4, 7] : [0, 4]],
      [actionable, n === 4096 ? [4, 7] : [0, 4]],
    ]);
  }
  // A provider can use one call ID again and again: still one reminder, not one each.
  fixture.callId = "same";
  const four = await run(fork(), pressure, [71_000, 72_000, 73_000, 74_000]);
  fixture.callId = undefined;
  assert.deepEqual(four.triggered, [0]);
  const tiny = join(home, "small.jsonl");
  assert.deepEqual((await run(tiny, pressure, [71_000])).triggered, []);
  assert.deepEqual((await run(tiny, pressure, [71_000])).triggered, []);
  for (const strategy of [pressure, instructed, size, adaptive, actionable]) {
    for (const baseFlags of [
      ["--hand-feedback"],
      ["--hand-pictx"],
      [...flags, "--no-approve"],
      [...flags, "--system-prompt", "EXPLICIT"],
      [...flags, "--no-tools"],
    ]) {
      const result = await run(
        fork(),
        strategy,
        [strategy === adaptive || strategy === actionable ? 8000 : 71_000],
        baseFlags,
      );
      assert.deepEqual(result.triggered, []);
      assert.ok(!JSON.stringify(result.first).includes(instruction));
    }
  }
  for (const mode of [pressure, size, adaptive, actionable]) {
    for (const override of ["forceSystemPrompt", "customPrompt"]) {
      const late = join(home, override + ".ts");
      await writeFile(
        late,
        `export default pi => { pi.on('before_agent_start', event => {
      event.systemPromptOptions.${override} = 'LATE_OVERRIDE';
    }); };`,
      );
      const input = mode === pressure ? 71_000 : 8000;
      const result = await run(fork(), mode, [input], [...flags, "-e", late]);
      assert.match(JSON.stringify(result.last.messages[0]), /LATE_OVERRIDE/);
      assert.equal(result.estimates[0], input + offset);
      assert.deepEqual(result.triggered, []);
    }
  }
  // Strategy selection cannot grant proposal permission, even when a reminder was delivered.
  const discover = ["--hand-pictx", "--hand-feedback"];
  const target = firstAssistant(base);
  for (const mode of [pressure, size, adaptive, actionable]) {
    const readOnly = fork();
    assert.deepEqual(
      (await run(readOnly, mode, [mode === pressure ? 71_000 : 8000], discover))
        .triggered,
      [0],
    );
    const denied = await rpcTurn({
      cwd,
      env,
      path: readOnly,
      flags: [...discover, ...mode],
      message: "Review this output.",
      command: `pictx exclude ${target.id}`,
      approve: true,
    });
    assert.equal(denied.dialogs, 0);
    assert.ok(
      denied.last.messages.some(
        (m) => m.role === "tool" && m.content.startsWith("build data"),
      ),
    );
  }
  const changed = fork();
  await run(changed, [], [100]); // supersede the seeded user turn
  const manual = (message: string) =>
    rpcTurn({ cwd, env, path: changed, flags, message, approve: true });
  assert.ok(
    (await manual(`/hand context exclude ${target.id}`)).notes.some((n) =>
      n.includes("saved"),
    ),
  );
  for (const mode of [pressure, size, adaptive, actionable]) {
    assert.deepEqual(
      (await run(changed, mode, [mode === pressure ? 71_000 : 8000])).triggered,
      [],
    );
  }
  assert.ok(
    (await manual("/hand context undo")).notes.some((n) => n.includes("saved")),
  );
  for (const mode of [pressure, size, adaptive, actionable]) {
    assert.deepEqual(
      (await run(changed, mode, [mode === pressure ? 71_000 : 8000])).triggered,
      [],
    );
  }
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}

function normalizeDuration(body: object) {
  return JSON.stringify(body).replaceAll(
    /Exit code: 0 · [\d.]+s/g,
    "Exit code: 0",
  );
}
