// The page after Pi's own compactions, compared with the request as sent.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { field } from "../src/values.ts";
import type { RequestBody } from "./fixture.ts";
import { compactTurn, rpcTurn } from "./pictx-rpc.ts";
import { agent, cwd, env, flags, run } from "./pictx-workspace.ts";
import { required } from "./required.ts";

type Sent = RequestBody["messages"];
// Pi's estimate, worked out again from what the provider received.
export function tokens(m: Sent[number]) {
  const text =
    typeof m.content === "string"
      ? m.content
      : (m.content ?? []).map((part) => field(part, "text")).join("");
  const calls = (m.tool_calls ?? []).map(
    (c) => c.function.name + c.function.arguments,
  );
  return Math.ceil((text + calls.join("")).length / 4);
}
const total = (messages: Sent) => messages.reduce((n, m) => n + tokens(m), 0);
// How Pi introduces its summary to the model.
const before = "The conversation history before this point was compacted";
const print = (size: number, mark: string) => `printf '${mark}%0${size}d' 0`;

async function look(path: string, marks: Array<string>) {
  const { output, last } = await run(path, "pictx", []);
  const sent = last.messages.filter((m) => m.role !== "system").slice(0, -1);
  const group = marks.map((mark) =>
    sent.findIndex((m) => m.role === "tool" && m.content?.includes(mark)),
  );
  assert.ok(!group.includes(-1));
  // One summary, the newest, in front of the whole group.
  const summaries = sent.flatMap((m, i) =>
    JSON.stringify(m.content).includes(before) ? [i] : [],
  );
  assert.deepEqual(summaries, [0]);
  const edited = new Set(group.flatMap((i) => [i - 1, i]));
  const freed = total(sent.filter((_, i) => edited.has(i)));
  const first = Math.min(...edited);
  const behind = sent.filter((_, i) => i > first && !edited.has(i));
  assert.ok(total(behind) > 1000);
  // The fixture's cached input costs half of fresh input, so r / (1 - r) is 1.
  const requests = Math.ceil(total(behind) / freed);
  assert.ok(
    output.includes(
      `Omitting the ${marks.length} unedited results of 4.0 KiB or more frees ~${freed} tokens · ~${total(behind)} are sent again once · breaks even after ~${requests} more request`,
    ),
    output,
  );
  const [, tidy] = /^Run alone: (pictx tidy \[\S+\]) · /mu.exec(output) ?? [];
  return { tidy: required(tidy), sent, first };
}
export async function compacted(path: string) {
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({ compaction: { keepRecentTokens: 3000 } }),
  );
  const compact = () => compactTurn({ cwd, env, path, flags: [] });
  await run(path, print(9000, "ONE_"), []);
  await run(path, print(8000, "TWO_"), []);
  await compact();
  // Failed results are never part of a group: these are sent again.
  await run(path, `${print(6000, "FAILED_")}; exit 3`, []);
  await run(path, print(7000, "THREE_"), []);
  await look(path, ["TWO_", "THREE_"]);
  await compact();
  await run(path, print(6500, "FOUR_"), []);
  await compact();
  await run(path, `${print(5000, "FAILED_")}; exit 3`, []);
  await run(path, print(7500, "FIVE_"), []);
  const { tidy, sent, first } = await look(path, ["FOUR_", "FIVE_"]);
  const id = required(/"([\w-]+)"/u.exec(tidy)?.[1]);
  const impact = await run(path, `pictx impact ${id}`, []);
  assert.match(impact.output, /before ~\d+, pair ~\d+, after ~\d+\./);
  const guarded = await rpcTurn({
    cwd,
    env,
    path,
    flags,
    message: "GUARDED",
    command: `pictx impact ${id}`,
  });
  assert.match(guarded.output, /before \?, pair ~\d+, after \?\./);
  // The printed command applies to the kept result and to the later one.
  const edit = await run(path, tidy, []);
  assert.match(edit.output, /Applied at this step: tidy \(2 Bash pairs/);
  const after = edit.last.messages.filter((m) => m.role !== "system");
  assert.deepEqual(after.slice(0, first), sent.slice(0, first));
  assert.doesNotMatch(JSON.stringify(after), /(?:FOUR|FIVE)_0/);
  console.log(
    "Compaction: the estimate matches the request after one and three; the group applies",
  );
}
