// A command beside text or reasoning: what the provider gets before and after
// an edit. Real Pi RPC, a disposable session and a signing loopback provider.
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
import { omittedOutput } from "../src/context/projection.ts";
import { field, isRecord } from "../src/values.ts";
import { branch } from "./branches.ts";
import { writeProbe } from "./context-probe.ts";
import { createClient } from "./context-rpc.ts";
import { server as unused } from "./fixture.ts";
import { bash, provider, text, thinking } from "./reasoning-provider.ts";
import type { Sent } from "./reasoning-provider.ts";
import { required } from "./required.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-mixed-")));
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
const last = () => required(requests.at(-1));
const cmd = "/hand context";

// Pi marks the newest messages for the provider's cache. Only those marks move.
const unmarked = (messages: Array<Sent>) =>
  messages.map((m) => ({
    ...m,
    content: Array.isArray(m.content)
      ? m.content.map((b: unknown) =>
          isRecord(b) ? { ...b, cache_control: undefined } : b,
        )
      : m.content,
  }));
const blocks = ({ content }: Sent): Array<unknown> =>
  Array.isArray(content) ? content : [];
const replyWith = (messages: Array<Sent>, id: string) =>
  messages.find(
    (m) =>
      m.role === "assistant" && blocks(m).some((b) => field(b, "id") === id),
  );
function resultOf(messages: Array<Sent>, id: string) {
  const block = messages
    .flatMap(blocks)
    .find((b) => field(b, "tool_use_id") === id);
  const content = field(block, "content");
  return Array.isArray(content) ? field(content[0], "text") : content;
}
// Everything before the new prompt, with the outputs that an edit replaced.
function expected(
  before: Array<Sent>,
  outputs: Record<string, string>,
  gone: Array<string> = [],
) {
  return unmarked(before).flatMap((m) => {
    const content = blocks(m).flatMap((b) => {
      const id = field(b, "tool_use_id") ?? field(b, "id");
      if (typeof id === "string" && gone.includes(id)) {
        return [];
      }
      const output = typeof id === "string" ? outputs[id] : undefined;
      return isRecord(b) && m.role === "user" && output !== undefined
        ? [{ ...b, content: output }]
        : [b];
    });
    return content.length || !Array.isArray(m.content)
      ? [{ ...m, content: Array.isArray(m.content) ? content : m.content }]
      : [];
  });
}
const mixed = ["all", "reason", "prose"];
function check(
  before: Array<Sent>,
  outputs: Record<string, string>,
  gone?: Array<string>,
) {
  const now = last();
  for (const id of mixed) {
    // Text, reasoning, signature and call as raw bytes, cache marks included.
    assert.equal(
      JSON.stringify(replyWith(now, id)),
      JSON.stringify(replyWith(before, id)),
    );
  }
  const same = expected(before, outputs, gone);
  assert.equal(
    JSON.stringify(unmarked(now).slice(0, same.length)),
    JSON.stringify(same),
  );
}
try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  await writeProbe(probe);
  await savedEdits();
  await wire();
  console.log(
    "Mixed replies: saved edits, summary, omission, group, undo, restore, resume, fork and compaction passed.",
  );
} finally {
  await unused.stop(true);
  await stop();
  await rm(home, { recursive: true, force: true });
}
// Written and sent by 68ca29a, before such a reply could be edited.
async function savedEdits() {
  const assets = join(import.meta.dir, "assets");
  const saved = await readFile(join(assets, "saved-edits.jsonl"), "utf8");
  const path = join(home, "saved.jsonl");
  await writeFile(
    path,
    saved.replace('"cwd":"CWD"', () => `"cwd":${JSON.stringify(cwd)}`),
  );
  await client(path, async (prompt) => {
    await prompt("/hand telemetry off");
    assert.doesNotMatch(await prompt("NEXT"), /unchanged/);
  });
  const golden: unknown = JSON.parse(
    await readFile(join(assets, "saved-edits.json"), "utf8"),
  );
  assert.equal(JSON.stringify(last()), JSON.stringify(golden));
}
function print(id: string) {
  return bash(id, `printf '%s_%s' ${id} RAW`);
}
// The real replies come through Pi, so it stores them as it always does.
async function converse(session: string) {
  replies.push(
    [thinking("WHY_ALL"), text("Let me look."), print("all")],
    [thinking("WHY_REASON"), print("reason")],
    [text("Now this."), print("prose")],
    [print("alone")],
    [thinking("WHY_TWO"), print("two_a"), print("two_b")],
    [text("This fails."), bash("fails", "exit 3")],
  );
  let before: Array<Sent> = [];
  await client(session, async (prompt) => {
    await prompt("FIRST");
    replies.push([text("Latest."), print("latest")]);
    await prompt("SECOND");
    await prompt("THIRD");
    before = last();
  });
  const ids = new Map(
    open(session)
      .getBranch()
      .flatMap((e) =>
        e.type === "message" && e.message.role === "assistant"
          ? e.message.content.flatMap((c) =>
              c.type === "toolCall" ? [[c.id, e.id] as const] : [],
            )
          : [],
      ),
  );
  assert.match(String(resultOf(before, "all")), /^all_RAW/);
  return { before, id: (call: string) => required(ids.get(call)) };
}
async function wire() {
  const session = join(home, "test.jsonl");
  const { before, id } = await converse(session);
  const original = branch(open(session));
  const fact = "[Manual summary of Bash output] FACT";
  await client(session, async (prompt) => {
    const act = async (args: string) => {
      assert.match(await prompt(`${cmd} ${args}`, true), /Context saved/);
      await prompt("AFTER " + args.split(" ")[0]);
    };
    for (const call of ["two_a", "fails"]) {
      assert.match(
        await prompt(`${cmd} exclude ${id(call)}`, true),
        /Protected or unknown/,
      );
    }
    for (const call of mixed) {
      await act(`exclude ${id(call)}`);
      check(before, { [call]: omittedOutput });
      await act("undo");
      check(before, {});
      await act(`summarize ${id(call)} FACT`);
      check(before, { [call]: fact });
      await act(`restore ${id(call)}`);
      check(before, {});
    }
    await act(`exclude ${id("alone")}`);
    check(before, {}, ["alone"]);
    await act("undo");
    await act(`exclude ${id("all")}`);
  });
  // A new process resumes the edit, and a fork inherits it.
  for (const path of [session, branch(open(session))]) {
    await client(path, async (prompt) => {
      await prompt("RESUMED");
      check(before, { all: omittedOutput });
    });
  }
  await groups(original, before, id);
  await compaction(branch(open(session)), id("all"));
}
async function groups(
  path: string,
  before: Array<Sent>,
  id: (call: string) => string,
) {
  const other = branch(open(path));
  const outputs = {
    all: omittedOutput,
    reason: "[Model summary of Bash output] FACT",
  };
  await client(path, async (prompt) => {
    const tidy = JSON.stringify([
      id("all"),
      [id("reason"), "FACT"],
      id("alone"),
    ]);
    replies.push([text("Tidy."), bash("tidy", `pictx tidy ${tidy}`)]);
    await prompt("GROUP");
    check(before, outputs, ["alone"]);
    assert.match(
      String(resultOf(last(), "tidy")),
      /Applied at this step: tidy/,
    );
    await prompt("LATER");
    check(before, outputs, ["alone"]);
  });
  await client(other, async (prompt) => {
    const pair = `${id("all")} ${id("prose")}`;
    replies.push([bash("omit", `pictx exclude ${pair}`)]);
    await prompt("OMIT_TWO");
    check(before, { all: omittedOutput, prose: omittedOutput });
  });
}
async function compaction(path: string, id: string) {
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 64 },
    }),
  );
  await client(path, async (prompt) => {
    const start = requests.length;
    await prompt("/compact");
    // Pi's own summary reads the original, as for a command alone.
    assert.match(JSON.stringify(requests.slice(start)), /all_RAW/);
    assert.match(await prompt(`${cmd} verify`), /0 active/);
    await prompt("COMPACTED");
    assert.match(JSON.stringify(last()), /SUMMARY_FIXTURE/);
    assert.match(
      await prompt(`${cmd} exclude ${id}`, true),
      /Protected or unknown/,
    );
  });
}
