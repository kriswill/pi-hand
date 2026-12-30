import { objectJSON } from "../src/values.ts";
import { branch as forkSession, firstAssistant } from "./branches.ts";
import { required } from "./required.ts";
// Isolated real RPC sessions; inspect the literal payload, not just the tool callback.
import { SessionManager } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { rpcTurn } from "./pictx-rpc.ts";
import { configure } from "./fixture.ts";

import {
  home,
  agent,
  cwd,
  env,
  run,
  session,
  bytes,
  flags,
} from "./pictx-workspace.ts";
await mkdir(agent);
await mkdir(cwd);
await configure(agent, true);
await writeFile(join(cwd, "AGENTS.md"), "PROJECT_MARK");
const open = (path = session) => SessionManager.open(path, home, cwd);
await run(session, `printf '%s%s' PRIVATE _RESULT`, [], "FIRST");
const base = open();
const pair = firstAssistant(base);
const id = pair.id;
const fork = () => forkSession(open(), base.getLeafId());
const baseline = (await run(fork(), undefined, [])).first;
const feedback = (await run(fork(), undefined, ["--hand-feedback"])).first;
assert.deepEqual(feedback, baseline);
const enabled = (await run(fork())).first;
assert.deepEqual(
  enabled.tools?.map((t) => t.function.name),
  baseline.tools?.map((t) => t.function.name),
);
assert.match(JSON.stringify(baseline.tools), /Independent checks/);
assert.doesNotMatch(JSON.stringify(enabled.tools), /Independent checks/);
assert.deepEqual(enabled.messages.slice(1), baseline.messages.slice(1));
assert.doesNotMatch(
  JSON.stringify(enabled.messages[0]),
  /Read-only metadata|Context policy/,
);
const prompt = JSON.stringify(baseline.messages[0]);
const explicit = Buffer.from(JSON.stringify(enabled));
const defaults = Buffer.from(JSON.stringify(baseline));
const shared = defaults.findIndex((byte, i) => explicit[i] !== byte);
assert.ok(shared > 0);
console.log(
  `Default vs --hand-pictx: ${defaults.length - explicit.length} JSON bytes; ${shared} shared prefix bytes`,
);
// Installed sessions show the inline reference by default, without a file.
assert.match(prompt, /pictx · Working context.*Bare pictx in Bash lists/);
assert.doesNotMatch(prompt, /Run pictx alone|Context policy|pictx read/);
const page = await run(fork(), "pictx", []);
assert.match(page.output, /Earlier eligible Bash only/);
assert.ok(page.output.includes(id));
for (const cmd of [
  "pictx review",
  "pictx list largest",
  `pictx inspect ${id}`,
]) {
  const trial = await run(fork(), cmd, []);
  assert.match(trial.output, /Bash|description/);
  assert.doesNotMatch(trial.output, /PRIVATE|printf|AGENTS/);
}
for (const mode of [[], ["--hand-confirm-edits"], ["--hand-pictx"]]) {
  for (const cmd of [`pictx exclude ${id}`, `pictx read ${id} 1:1`]) {
    const trial = await run(fork(), cmd, [
      ...mode,
      "--hand-read-only",
      "--hand-proposals",
      "--hand-recall",
    ]);
    assert.doesNotMatch(
      JSON.stringify(trial.first.messages[0]),
      /pictx exclude|pictx read|Context policy/,
    );
    assert.equal(trial.dialogs, 0);
    assert.match(
      trial.output,
      mode.includes("--hand-pictx") ? /pictx status/ : /Run pictx/,
    );
  }
}
for (const stock of [false, true]) {
  const locked = await rpcTurn({
    cwd,
    env,
    path: fork(),
    stock,
    message: "Read only",
    command: `pictx exclude ${id}`,
    flags: stock
      ? ["-e", join(import.meta.dir, ".."), "--hand"]
      : ["--system-prompt", "CUSTOM"],
  });
  assert.equal(locked.dialogs, 0);
  assert.match(locked.output, /unavailable/);
  assert.doesNotMatch(
    JSON.stringify(locked.first.messages[0]),
    /Context policy/,
  );
}
for (const flags of [[], ["--hand-confirm-edits"], ["--hand-read-only"]]) {
  const review = await run(fork(), `pictx review ${id}`, flags);
  const guidance = JSON.stringify(review.first.messages[0]);
  const readonly = flags.includes("--hand-read-only");
  assert.match(guidance, readonly ? /Run pictx alone/ : /Bare pictx in Bash/);
  assert.equal(guidance.includes("Read-only metadata"), readonly);
  assert.equal(review.output.includes("pictx exclude"), !readonly);
  assert.equal(review.output.includes("Edit alone (automatic)"), !flags.length);
  assert.equal(
    review.output.includes("Edit alone (proposal)"),
    flags.includes("--hand-confirm-edits"),
  );
  assert.doesNotMatch(review.output, /pictx read/);
  assert.equal(review.dialogs, 0);
}
const deniedDefault = await run(fork(), "pictx review", ["--no-approve"]);
assert.match(deniedDefault.output, /unavailable/);
assert.doesNotMatch(
  JSON.stringify(deniedDefault.first.messages[0]),
  /Context policy|pictx status/,
);
const disabled = (await run(fork(), undefined, [...flags, "--no-tools"])).first;
assert.doesNotMatch(JSON.stringify(disabled.messages[0]), /pictx status/);
assert.equal(disabled.tools?.length ?? 0, 0);
const untrusted = await run(fork(), "pictx list", [...flags, "--no-approve"]);
assert.match(untrusted.output, /unavailable/);
assert.doesNotMatch(
  JSON.stringify(untrusted.first.messages[0]),
  /pictx status/,
);
const branch = fork();
const list = await run(branch, "pictx list");
assert.match(
  list.output,
  /1 Bash pair \(newest\) · page 1\/1 · current turn excluded/,
);
assert.ok(list.output.includes(id));
assert.doesNotMatch(list.output, /PRIVATE|printf|AGENTS/);
assert.match(
  JSON.stringify(enabled.messages[0]),
  /list \[largest\|oldest\].*find TEXT/,
);
const found = await run(fork(), 'pictx find "inspect data" --min-size 1');
assert.equal(
  (await run(fork(), "pictx find inspect data --min-size 1")).output,
  found.output,
);
assert.equal(
  found.output.split("\n")[0],
  "1 match (descriptions only) · page 1/1 · current turn excluded",
);
assert.equal(
  (await run(fork(), "pictx find inspect data --min-size 8K")).output,
  "0 matches (descriptions only) · current turn excluded",
);
assert.equal(objectJSON(required(found.output.split("\n")[1])).id, id);
assert.doesNotMatch(found.output, /PRIVATE|printf|AGENTS/);
assert.equal(
  (await run(fork(), "pictx find PRIVATE")).output,
  "0 matches (descriptions only) · current turn excluded",
);
assert.match(
  (await run(fork(), "pictx list largest", [...flags, "--no-approve"])).output,
  /unavailable/,
);
assert.match(
  (await run(fork(), "pictx find data; echo BAD")).output,
  /standalone Bash/i,
);
const sibling = required(open().createBranchedSession(required(pair.parentId)));
const overview = await run(fork(), "pictx review");
assert.match(overview.output, /1 unlocked original Bash pair,/);
assert.ok(overview.output.includes(id));
assert.match(JSON.stringify(overview.first.messages[0]), /review, verify/);
const adviceDetail = await run(fork(), `pictx review ${id}`);
assert.match(adviceDetail.output, /No edit proposals available/);
for (const r of [overview, adviceDetail]) {
  assert.equal(r.dialogs + r.errors, 0);
  assert.doesNotMatch(r.output, /PRIVATE|printf|Inspect data|AGENTS/);
  assert.ok(Buffer.byteLength(r.output) <= 768);

  console.log(
    `Review: ${bytes(r.last) - bytes(r.first)} B call and result; ${Buffer.byteLength(r.output)} B response`,
  );
}
assert.match(
  (await run(sibling, `pictx review ${id}`)).output,
  /Unknown or protected/,
);
assert.match(
  (await run(fork(), "pictx review", [...flags, "--no-approve"])).output,
  /unavailable/,
);
const impact = await run(branch, `pictx impact ${id}`);
assert.match(
  impact.output,
  /^original; lock: none.*before ~\d+, pair ~\d+, after ~\d+/,
);
assert.doesNotMatch(impact.output, /PRIVATE|printf|inspect data/i);
assert.ok(Buffer.byteLength(impact.output) <= 256);
assert.equal(impact.dialogs, 0);
const delta =
  Buffer.byteLength(JSON.stringify(impact.last)) -
  Buffer.byteLength(JSON.stringify(impact.first));
console.log(
  `Impact: ${impact.output}; ${Buffer.byteLength(impact.output)} B result, +${delta} B call and result`,
);
assert.match(
  (await run(sibling, `pictx impact ${id}`)).output,
  /Unknown or protected/,
);
assert.match(
  (await run(fork(), `pictx impact ${id}`, [...flags, "--no-approve"])).output,
  /unavailable/,
);
const detail = await run(branch, `pictx inspect ${id}`);
assert.equal(objectJSON(detail.output).id, id);
assert.match(
  (await run(sibling, `pictx inspect ${id}`)).output,
  /Unknown or protected/,
);
assert.match((await run(fork(), "pictx verify")).output, /verify: 1 eligible/);
assert.match((await run(fork(), "pictx status")).output, /status: 1 eligible/);
assert.match(
  (await run(fork(), "pictx list; echo NOT_EXECUTED")).output,
  /standalone Bash/i,
);
assert.equal(
  open(branch)
    .getBranch()
    .filter((e) => e.type === "custom" && e.customType === "pi-hand:context")
    .length,
  0,
);
export { open, fork, id };
