// A command beside text: what each approval says, and what the provider gets.
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { omittedOutput } from "../src/context/projection.ts";
import { fixture } from "./fixture.ts";
import { rpcTurn } from "./pictx-rpc.ts";
import { cwd, env, flags, run } from "./pictx-workspace.ts";
import { required } from "./required.ts";

type Open = (path: string) => SessionManager;
const confirm = ["--hand-confirm-edits"];
// The output after the reply, which itself must still be there in full.
function reply(r: Awaited<ReturnType<typeof run>>) {
  const { messages } = r.last;
  const at = messages.findIndex(
    (m) => m.role === "assistant" && m.content === "BESIDE_TEXT",
  );
  assert.equal(messages[at]?.tool_calls?.length, 1);
  return messages[at + 1]?.content;
}
export async function mixedApprovals(open: Open, path: string, other: string) {
  fixture.intro = "BESIDE_TEXT";
  await run(path, "printf '%s_%s' BESIDE RAW", []);
  fixture.intro = undefined;
  const id = required(
    open(path)
      .getBranch()
      .findLast(
        (e) =>
          e.type === "message" && JSON.stringify(e.message).includes("RAW"),
      )?.parentId,
  );
  const fork = () =>
    required(
      open(path).createBranchedSession(required(open(path).getLeafId())),
    );

  const single = await run(path, `pictx exclude ${id}`, confirm, "ONE", true);
  assert.match(
    required(single.previews[0]),
    /Omit the output from requests\. The reply stays, with its call\./,
  );
  assert.equal(reply(single), omittedOutput);
  const excerpt = await run(path, `pictx read ${id} 1:1`, [], "READ", true);
  assert.match(excerpt.output, /BESIDE_RAW/);
  assert.equal(reply(excerpt), omittedOutput);
  assert.match(
    String(reply(await run(path, `pictx restore ${id}`, []))),
    /^BESIDE_RAW/,
  );
  const grouped = await run(
    fork(),
    `pictx exclude ${other} ${id}`,
    confirm,
    "GROUP",
    true,
  );
  const members = required(grouped.previews[0]).split("\n");
  assert.deepEqual(
    [other, id].map((x) =>
      required(members.find((line) => line.startsWith(x))).endsWith(
        " · reply stays, output goes",
      ),
    ),
    [false, true],
  );
  assert.equal(reply(grouped), omittedOutput);
  await delegated(fork(), id);
  await lockedResults(open, fork());
  console.log("Mixed reply: single, group, grant, recall and restore passed");
}
// The page that a model gets in the default profile.
async function lockedResults(open: Open, path: string) {
  await run(path, "printf '%05000d' 0; exit 3", []);
  await run(path, "printf '%07000d' 0", []);
  await oneResult(path);
  await run(path, "printf '%06000d' 0", []);
  await run(path, "printf '%09000d' 0", []);
  const { output } = await rpcTurn({
    cwd,
    env,
    path,
    flags: [],
    message: "LOCKED",
    command: ["printf '%09000d' 0", "pictx"].map((command) => ({
      command,
      description: "Look",
    })),
  });
  const line = required(/^([\w-]+) locked 4\.9 KiB .*$/mu.exec(output));
  assert.match(line[0], /"Inspect data" · the command failed$/);
  assert.match(output, /\nLatest turn: 1 large result, 8\.8 KiB · /);
  assert.match(output, /^[\w-]+ original \d+ B "/mu);
  assert.doesNotMatch(output, /0{20}/);
  const inspected = await run(path, `pictx inspect ${line[1]}`, []);
  assert.equal(inspected.output, `${line[0]} (untrusted description)`);
  // The page's own command for a group is one that this session accepts.
  assert.match(
    output,
    /^Omitting the 2 unedited results of 4\.0 KiB or more frees ~\d+ tokens · ~\d+ are sent again once · breaks even after ~\d+ more requests? for omission only; summaries and another selection change it$/mu,
  );
  const [, tidy] = /^Run alone: (pictx tidy \[\S+\]) · /mu.exec(output) ?? [];
  const edited = await run(path, required(tidy), []);
  assert.match(edited.output, /Applied at this step: tidy .*2 Bash pairs/);
  const { output: readonly } = await rpcTurn({
    cwd,
    env,
    path,
    flags: ["--hand-read-only"],
    message: "LOCKED",
    command: ["printf '%09000d' 0", "pictx"].map((command) => ({
      command,
      description: "Look",
    })),
  });
  assert.doesNotMatch(readonly, /Omitting the|pictx tidy|eligible ones open/);
  assert.match(readonly, /\nLatest turn: 1 large result, 8\.8 KiB$/);
  await helper(open, path);
}
// With approval on, the single edit accepts a helper's result. A list does
// not, however short it is.
async function helper(open: Open, path: string) {
  await run(path, "pictx status", []);
  const id = required(
    open(path)
      .getBranch()
      .findLast(
        (e) =>
          e.type === "message" &&
          e.message.role === "assistant" &&
          JSON.stringify(e.message.content).includes("pictx status"),
      ),
  ).id;

  const refused = await run(path, `pictx tidy ["${id}"]`, confirm);
  assert.equal(refused.dialogs, 0);
  assert.doesNotMatch(refused.output, /queued|Applied/);
  const single = await run(path, `pictx exclude ${id}`, confirm);
  assert.equal(single.dialogs, 1);
}
// One large result: the page says so, and its command is a single edit.
async function oneResult(path: string) {
  const { output } = await run(path, "pictx", []);
  assert.match(output, /^Omitting the only unedited result of /mu);
  const [, tidy, id] =
    /^Run alone: (pictx tidy \["([\w-]+)"\]) · /mu.exec(output) ?? [];
  const edited = await run(path, required(tidy), []);
  assert.match(
    edited.output,
    /Applied at this step: exclude \(1 Bash pair, automatic\)/,
  );
  const restored = await run(path, `pictx restore ${id}`, []);
  assert.match(restored.output, /Applied at this step: restore \(1 Bash pair/);
  const summary = `pictx tidy ${JSON.stringify([[id, "Only zeros"]])}`;
  const kept = await run(path, summary, []);
  assert.match(kept.output, /Applied at this step: summary \(1 Bash pair/);
  const summarized = "[Model summary of Bash output] Only zeros";
  const has = (r: typeof kept) =>
    r.last.messages.some((m) => m.content === summarized);
  assert.ok(has(kept));
  const readOnly = ["--hand-read-only"];
  await run(path, undefined, readOnly, "/hand context undo", true);
  assert.ok(!has(await run(path, undefined, readOnly)));
}
async function delegated(path: string, id: string) {
  const granted = await rpcTurn({
    cwd,
    env,
    path,
    flags: [...flags, "--hand-proposals"],
    message: "GRANT",
    command: `pictx exclude ${id}`,
    grant: { id },
  });
  assert.match(
    required(granted.previews[0]),
    /may omit this output \(its reply stays\)/,
  );
  assert.match(granted.output, /delegated/);
  assert.equal(reply(granted), omittedOutput);
}
