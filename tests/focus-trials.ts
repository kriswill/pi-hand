import assert from "node:assert/strict";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { branch, firstAssistant } from "./branches.ts";
import { rpcTurn } from "./pictx-rpc.ts";
import { createClient } from "./context-rpc.ts";
import { fixture, requests } from "./fixture.ts";
import { required } from "./required.ts";
import { field } from "../src/values.ts";

type Probe = { cwd: string; env: NodeJS.ProcessEnv; path: string };
const allowed = ["--hand-focus", "--hand-telemetry"];
const yes = JSON.stringify({ finding: "FOCUSED_REPLY", quote: "31 vs 32" });
const secret = "PARENT_ONLY";
export async function focusTrials(opts: Probe) {
  const home = required(opts.env.HOME);
  const open = (path: string) => SessionManager.open(path, home, opts.cwd);
  const args = { ...opts, flags: allowed, message: secret };
  await writeFile(join(opts.cwd, "data"), "31 vs 32");
  await rpcTurn({ ...args, command: "cat data" });
  const session = open(opts.path),
    id = firstAssistant(session).id;
  const command = `pictx focus ${id} What failed?`;
  try {
    fixture.summaryReply = yes;
    const path = branch(session);
    const main = await rpcTurn({ ...args, path, command, extraRequests: 1 });
    assert.equal(main.errors + main.dialogs, 0);
    assert.match(JSON.stringify(main.first.messages[0]), /pictx focus/);
    const side = required(main.calls[1]);
    assert.deepEqual(
      side.messages.map((m) => m.role),
      ["system", "user"],
    );
    assert.ok(!side.tools?.length);
    assert.match(JSON.stringify(side), /31 vs 32/);
    assert.match(JSON.stringify(side), /What failed/);
    assert.doesNotMatch(
      JSON.stringify(side),
      /PARENT_ONLY|pi-hand: turn|pictx focus/,
    );
    assert.equal(
      field(side, "max_tokens") ?? field(side, "max_completion_tokens"),
      512,
    );
    assert.match(
      JSON.stringify(main.last.messages.at(-2)),
      /Untrusted focus result.*FOCUSED_REPLY/,
    );
    assert.match(main.output, /turn 4 .*branch in 400 /);
    const entries = open(path).getBranch();
    assert.equal(
      entries.filter((e) => e.type === "usage" && e.kind === "focus").length,
      1,
    );
    const resumed = await rpcTurn({ ...args, path });
    assert.doesNotMatch(JSON.stringify(resumed.first), /FOCUSED_REPLY/);
    assert.doesNotMatch(await readFile(path, "utf8"), /FOCUSED_REPLY/);
    await unavailable(opts, session, command, id);
    await boundaries(opts, session, command);
    await budget(opts, session, command);
  } finally {
    fixture.summaryReply = undefined;
  }
}
async function unavailable(
  opts: Probe,
  session: SessionManager,
  command: string,
  id: string,
) {
  const probe = { ...opts, message: "Probe", command };
  for (const flags of [
    [],
    [...allowed, "--hand-pictx"],
    [...allowed, "--hand-read-only"],
    [...allowed, "--no-approve"],
  ]) {
    const result = await rpcTurn({ ...probe, path: branch(session), flags });
    // Pi preserves the old system declaration when resuming and appends a new one.
    const current = required(
      result.first.messages.findLast(
        (m) => m.role === "system" && !m.content.startsWith("[pi-hand:"),
      ),
    );
    assert.doesNotMatch(JSON.stringify(current), /pictx focus/);
    assert.equal(result.calls.length, 2);
    assert.doesNotMatch(JSON.stringify(result.last), /FOCUSED_REPLY/);
  }
  const hidden = branch(session);
  await rpcTurn({
    ...probe,
    path: hidden,
    command: `pictx exclude ${id}`,
    flags: allowed,
  });
  const denied = await rpcTurn({ ...probe, path: hidden, flags: allowed });
  assert.doesNotMatch(JSON.stringify(denied.first), /31 vs 32/);
  assert.match(JSON.stringify(denied.last), /Focus unavailable/);
  fixture.summaryReply = JSON.stringify({
    finding: "FORGED_REPLY",
    quote: "not in data",
  });
  const path = branch(session);
  const invalid = await rpcTurn({
    ...probe,
    path,
    flags: allowed,
    extraRequests: 1,
  });
  assert.match(JSON.stringify(invalid.last), /Focus unavailable/);
  assert.doesNotMatch(JSON.stringify(invalid.last), /FORGED_REPLY/);
  assert.equal(
    SessionManager.open(path, required(opts.env.HOME), opts.cwd)
      .getBranch()
      .filter((e) => e.type === "usage" && e.kind === "focus").length,
    1,
  );
}

async function boundaries(
  opts: Probe,
  session: SessionManager,
  command: string,
) {
  fixture.summaryReply = yes;
  const probe = { ...opts, flags: allowed, message: "Probe", command };
  const forced = join(required(opts.env.HOME), "focus-forced.ts");
  await writeFile(
    forced,
    `export default pi => pi.on('before_agent_start', e => { e.systemPromptOptions.forceSystemPrompt = 'NO SIDE CALLS'; });`,
  );
  const disabled = await rpcTurn({
    ...probe,
    flags: [...allowed, "-e", forced],
    path: branch(session),
  });
  assert.equal(disabled.calls.length, 2);
  const large = join(required(opts.env.HOME), "large-focus.jsonl");
  await writeFile(join(opts.cwd, "large-focus"), "a".repeat(8193));
  await rpcTurn({ ...probe, path: large, command: "cat large-focus" });
  const source = firstAssistant(
    SessionManager.open(large, required(opts.env.HOME), opts.cwd),
  );
  const denied = await rpcTurn({
    ...probe,
    path: large,
    command: `pictx focus ${source.id} What happened?`,
  });
  assert.match(JSON.stringify(denied.last), /Focus unavailable/);
}

async function budget(opts: Probe, session: SessionManager, command: string) {
  const stub = join(required(opts.env.HOME), "focus-probe.ts");
  await writeFile(stub, "export default function probe() {}");
  const client = createClient(opts.cwd, opts.env, stub);
  const path = branch(session);
  try {
    await client(
      path,
      async (prompt) => {
        for (const [i, expected] of [3, 3, 2].entries()) {
          const n = requests.length;
          fixture.bashCall = {
            command,
            description: "Check a focused diagnostic",
          };
          fixture.repeat = n + 1;
          fixture.summaryReply = i === 0 ? "{}" : yes;
          await prompt("Inspect only");
          const calls = requests.slice(n);
          assert.equal(calls.length, expected);
          assert.equal(
            calls.filter((b) => !b.tools?.length).length,
            expected - 2,
          );
          assert.equal(
            JSON.stringify(calls.at(-1)).includes("FOCUSED_REPLY"),
            i === 1,
          );
        }
      },
      false,
      ["--hand-focus"],
    );
    assert.equal(
      SessionManager.open(path, required(opts.env.HOME), opts.cwd)
        .getBranch()
        .filter((e) => e.type === "usage" && e.kind === "focus").length,
      2,
    );
  } finally {
    fixture.bashCall = undefined;
    fixture.repeat = undefined;
  }
}
