// The page's estimate, compared with what the provider received and with what
// Pi itself charged for the reply before it.
import assert from "node:assert/strict";
import { field } from "../src/values.ts";
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import { fixture } from "./fixture.ts";
import { tokens } from "./pictx-compacted.ts";
import { rpcTurn } from "./pictx-rpc.ts";
import { cwd, env, run } from "./pictx-workspace.ts";
import { required } from "./required.ts";

type Open = (path: string) => SessionManager;
const print = (size: number, mark: string) => `printf '${mark}%0${size}d' 0`;

// Prices per token from Pi's own cost calculation, saved with its last reply.
function charged(open: Open, path: string) {
  const usage = open(path)
    .getBranch()
    .flatMap((e) =>
      e.type === "message" && e.message.role === "assistant"
        ? [e.message.usage]
        : [],
    )
    .at(-1);
  const { cost, input, cacheRead, cacheWrite } = required(usage);
  return {
    again: cacheWrite ? cost.cacheWrite / cacheWrite : cost.input / input,
    cached: cost.cacheRead / cacheRead,
  };
}
async function look(open: Open, path: string, marks: Array<string>) {
  const { output, last } = await run(path, "pictx", []);
  const sent = last.messages.filter((m) => m.role !== "system").slice(0, -1);
  const total = (messages: typeof sent) =>
    messages.reduce((n, m) => n + tokens(m), 0);
  const group = marks.map((mark) =>
    sent.findIndex((m) => m.role === "tool" && m.content?.includes(mark)),
  );
  assert.ok(!group.includes(-1));
  const edited = new Set(group.flatMap((i) => [i - 1, i]));
  const freed = total(sent.filter((_, i) => edited.has(i)));
  const first = Math.min(...edited);
  const resent = total(sent.filter((_, i) => i > first && !edited.has(i)));
  const { again, cached } = charged(open, path);
  const even = ((again - cached) * resent) / (cached * freed);
  const requests = Math.ceil(Number(even.toPrecision(9)));
  assert.ok(
    output.includes(
      `frees ~${freed} tokens · ~${resent} are sent again once · breaks even after ~${requests} more request`,
    ),
    `${freed} ${resent} ${requests}\n${output}`,
  );
  return { sent, requests, ratio: again / cached };
}
async function cacheWrites(open: Open, path: string) {
  await run(path, print(9000, "ONE_"), []);
  await run(path, print(8000, "TWO_"), []);
  await run(path, `${print(40_000, "FAILED_")}; exit 3`, []);
  const marks = ["ONE_", "TWO_"];
  const fresh = await look(open, path, marks);
  fixture.cacheWrites = 20;
  const written = await look(open, path, marks);
  fixture.cacheWrites = undefined;
  // The fixture's prices: fresh 2, cached 1, written 3.
  assert.deepEqual(
    [fresh, written].map(({ ratio }) => Number(ratio.toPrecision(9))),
    [2, 3],
  );
  assert.ok(written.requests > fresh.requests);
}
async function pictures(open: Open, path: string) {
  await run(path, print(9000, "ONE_"), []);
  await rpcTurn({
    cwd,
    env,
    path,
    flags: [],
    message: "PICTURE",
    image: true,
    command: print(8000, "TWO_"),
  });
  const { sent } = await look(open, path, ["ONE_", "TWO_"]);
  const users = JSON.stringify(sent.filter((m) => m.role === "user"));
  assert.match(users, /PICTURE.*\[Image evicted: img-/);
  assert.equal(
    sent.some(
      (m) =>
        Array.isArray(m.content) &&
        m.content.some((part) => field(part, "type") === "image_url"),
    ),
    false,
  );
}
export async function chargedEstimates(open: Open, one: string, two: string) {
  const { usage } = fixture;
  fixture.usage = true;
  try {
    await cacheWrites(open, one);
    await pictures(open, two);
  } finally {
    fixture.usage = usage;
    fixture.cacheWrites = undefined;
  }
  console.log(
    "Break-even: matches Pi's own cost with and without cache writes; evicted images are not counted",
  );
}
