// A call ID that comes up again after an edit: what the provider gets. Real Pi
// RPC, a disposable session and a loopback provider.
import { SessionManager } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { omittedOutput } from "../src/context/projection.ts";
import { field } from "../src/values.ts";
import { branch } from "./branches.ts";
import { writeProbe } from "./context-probe.ts";
import { createClient } from "./context-rpc.ts";
import { server as unused } from "./fixture.ts";
import { bash, provider, text } from "./reasoning-provider.ts";
import { required } from "./required.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-reused-")));
const agent = join(home, "agent"),
  cwd = join(home, "project"),
  probe = join(home, "probe.ts");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const { requests, replies, configure, stop } = provider();
const client = createClient(cwd, env, probe);
const open = (path: string) => SessionManager.open(path, home, cwd);
const cmd = "/hand context";
const print = (id: string, output: string) =>
  bash(id, `printf '%s_%s' ${output} RAW`);
const manual = "[Manual summary of Bash output] FACT";

// Every call and result of the last request, in order.
function sent() {
  return required(requests.at(-1)).flatMap(({ content }) => {
    const blocks: Array<unknown> = Array.isArray(content) ? content : [];
    return blocks.flatMap((b) => {
      const type = field(b, "type");
      if (type === "tool_use") {
        const command = String(field(field(b, "input"), "command"));
        return [`${String(field(b, "id"))}: ${command}`];
      }
      if (type !== "tool_result") {
        return [];
      }
      const inner = field(b, "content");
      const shown = Array.isArray(inner) ? field(inner[0], "text") : inner;
      return [`${String(field(b, "tool_use_id"))} = ${String(shown)}`];
    });
  });
}
const exchange = (id: string, output: string, shown?: string) => [
  `${id}: printf '%s_%s' ${output} RAW`,
  `${id} = ${shown ?? `${output}_RAW`}`,
];
const calls = (path: string) =>
  open(path)
    .getBranch()
    .flatMap((e) =>
      e.type === "message" &&
      e.message.role === "assistant" &&
      e.message.content.some((c) => c.type === "toolCall")
        ? [e.id]
        : [],
    );
const last = (path: string) => required(open(path).getBranch().at(-1)).id;

type Prompt = Parameters<Parameters<typeof client>[1]>[0];
// Warnings of a request that goes out without its edits arrive as notes.
async function ask(prompt: Prompt, words: string, expected: Array<string>) {
  assert.doesNotMatch(await prompt(words), /unchanged/);
  // Receipts add their own footer to a result, on a line of its own.
  assert.deepEqual(
    sent().map((line) => line.split("\n")[0]),
    expected,
  );
}
async function act(prompt: Prompt, args: string) {
  assert.match(await prompt(`${cmd} ${args}`, true), /Context saved/);
}
const [a, b, c] = [
  exchange("a", "BUILD"),
  exchange("b", "TEST"),
  exchange("c", "LINT"),
];
const later = exchange("a", "LATER");

// Resumed in a new process, then forked.
async function reopened(path: string, expected: Array<string>) {
  for (const next of [path, branch(open(path))]) {
    await client(next, (prompt) => ask(prompt, "REOPENED", expected));
  }
}
async function edited(
  path: string,
  edits: Array<string>,
  expected: Array<string>,
) {
  await client(path, async (prompt) => {
    for (const edit of edits) {
      await act(prompt, edit);
    }
    await ask(prompt, "EDITED", expected);
    replies.push([print("a", "LATER")]);
    // The request with the new result, then the one after it.
    await ask(prompt, "REUSE", [...expected, ...later]);
    await ask(prompt, "AFTER", [...expected, ...later]);
  });
  await reopened(path, [...expected, ...later]);
}
async function run() {
  const session = join(home, "test.jsonl");
  await client(session, async (prompt) => {
    replies.push(
      [print("a", "BUILD")],
      [print("b", "TEST")],
      [text("Let me look."), print("c", "LINT")],
    );
    await prompt("FIRST");
    await ask(prompt, "SECOND", [...a, ...b, ...c]);
  });
  const [idA = "", idB = "", idC = ""] = calls(session);
  const copy = () => branch(open(session), last(session));
  const [single, short, mixed, group] = [copy(), copy(), copy(), copy()];
  const fact = exchange("b", "TEST", manual);
  await edited(
    single,
    [`exclude ${idA}`, `summarize ${idB} FACT`],
    [...fact, ...c],
  );
  await edited(
    short,
    [`summarize ${idA} FACT`],
    [...exchange("a", "BUILD", manual), ...b, ...c],
  );
  // The ID of the command that has text beside it comes up again.
  await client(mixed, async (prompt) => {
    await act(prompt, `exclude ${idC}`);
    const kept = [...a, ...b, ...exchange("c", "LINT", omittedOutput)];
    const again = exchange("c", "LATER");
    replies.push([print("c", "LATER")]);
    await ask(prompt, "REUSE", [...kept, ...again]);
    await act(prompt, `restore ${idC}`);
    await ask(prompt, "RESTORED", [...a, ...b, ...c, ...again]);
  });
  await grouped(group, idA, idB);
  await client(single, async (prompt) => {
    await act(prompt, `restore ${idA}`);
    await ask(prompt, "RESTORED", [...a, ...fact, ...c, ...later]);
    assert.match(
      await prompt(`${cmd} exclude ${idA}`, true),
      /Protected or unknown/,
    );
  });
  await compacted(copy(), idA);
}
async function grouped(path: string, idA: string, idB: string) {
  const command = `pictx tidy ${JSON.stringify([idA, [idB, "FACT"]])}`;
  const model = manual.replace("Manual", "Model");
  const expected = [
    ...exchange("b", "TEST", model),
    ...c,
    `tidy: ${command}`,
    "tidy = Applied at this step: tidy (2 Bash pairs, automatic). History preserved. Later changes do not show here.",
    ...later,
  ];
  await client(path, async (prompt) => {
    replies.push([bash("tidy", command)]);
    await prompt("GROUP");
    replies.push([print("a", "LATER")]);
    await ask(prompt, "REUSE", expected);
    await ask(prompt, "AFTER", expected);
  });
  await reopened(path, expected);
}
// Pi's compaction retires the edits. One saved after it holds in the same way,
// although the ID was also used before it.
async function compacted(path: string, idA: string) {
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 8 },
    }),
  );
  await client(path, async (prompt) => {
    await act(prompt, `exclude ${idA}`);
    replies.push([print("a", "LATER")]);
    await ask(prompt, "REUSE", [...b, ...c, ...later]);
    await ask(prompt, "AFTER " + "word ".repeat(50), [...b, ...c, ...later]);
    await prompt("/compact");
    await ask(prompt, "COMPACTED", []);
    replies.push([print("a", "NEW")], [print("b", "OTHER")]);
    await prompt("NEW_WORK");
    await prompt("NEXT");
  });
  const [newA = "", newB = ""] = calls(path).slice(-2);
  await edited(
    path,
    [`exclude ${newA}`, `summarize ${newB} FACT`],
    exchange("b", "OTHER", manual),
  );
}
try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  await writeProbe(probe);
  await run();
  console.log(
    "Reused call IDs: omission, summary, group, text beside the command, restore, resume, fork and compaction passed.",
  );
} finally {
  await unused.stop(true);
  await stop();
  await rm(home, { recursive: true, force: true });
}
