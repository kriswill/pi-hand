import { SessionManager } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { field, objectJSON } from "../src/values.ts";
import { fixture, requests } from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import type { checkpointClient } from "./checkpoint-client.ts";
import type { seed } from "./checkpoint-seed.ts";
import { required } from "./required.ts";
type Client = ReturnType<typeof checkpointClient>;
export function checkTail(body: RequestBody) {
  const start = body.messages.findIndex((m) =>
    JSON.stringify(m.content)?.includes("TAIL_USER"),
  );
  assert.ok(start > 0);
  assert.deepEqual(
    body.messages
      .slice(start, start + 9)
      .map((m) => [
        m.role,
        m.tool_calls?.length
          ? "call"
          : m.role === "tool"
            ? "result"
            : m.content,
      ]),
    [
      [
        "user",
        ["TAIL_USER", "[Image omitted by user]", "KEEP_TEXT"].map((text) => ({
          type: "text",
          text,
        })),
      ],
      ["assistant", "call"],
      ["tool", "result"],
      ["assistant", "call"],
      ["tool", "result"],
      ["assistant", "TAIL_DONE"],
      ["user", [{ type: "text", text: "PIVOT" }]],
      ["assistant", "PIVOT_DONE"],
      ["user", [{ type: "text", text: "LATEST short END" }]],
    ],
  );
  checkPairs(body);
}
function checkPairs(body: RequestBody) {
  const tail = body.messages.filter(
    (m) => m.role === "tool" || m.tool_calls?.length,
  );
  assert.deepEqual(
    tail.map((m) => m.role),
    ["assistant", "tool", "assistant", "tool"],
  );
  for (const [index, name] of ["TAIL_BRIEF", "TAIL_PROOF"].entries()) {
    const calls = required(tail[2 * index]?.tool_calls);
    assert.equal(calls.length, 1);
    const call = required(calls[0]);
    assert.equal(call.function.name, "bash");
    assert.deepEqual(objectJSON(call.function.arguments), {
      command: `echo ${name}_COMMAND`,
      description: `Check ${name}`,
    });
    const out = required(tail[2 * index + 1]);
    assert.equal(out.tool_call_id, call.id);
    assert.equal(
      out.content,
      index === 0
        ? "[Model summary of Bash output] TAIL_FACT"
        : "TAIL_PROOF_RAW " + "log ".repeat(50),
    );
  }
  assert.notEqual(tail[1]?.tool_call_id, tail[3]?.tool_call_id);
}
export async function guards(
  client: Client,
  base: ReturnType<typeof seed>,
  home: string,
  cwd: string,
  settings: (n: number) => Promise<void>,
) {
  const open = (path: string) => SessionManager.open(path, home, cwd);
  const fork = () => {
    const sm = open(base.path);
    return required(sm.createBranchedSession(required(sm.getLeafId())));
  };
  await settings(1550);
  const path = fork();
  requests.length = 0;
  await client(
    "working",
    path,
    async (prompt) => {
      assert.match(
        await prompt("/test-checkpoint-tree"),
        /Tree summary cancelled/,
      );
      await assert.rejects(prompt("/compact"), /cancel/i);
      assert.equal(requests.length, 0);
      fixture.nextInput = 7800;
      assert.match(await prompt("GUARD"), /ok=true/);
    },
    true,
  );
  await corrupt(client, base, path, open);
  const interrupted = fork();
  requests.length = 0;
  await cancel(client, interrupted);
  assert.ok(
    !open(interrupted)
      .getBranch()
      .some((e) => e.type === "compaction"),
  );
  console.log(
    "Tree and manual summaries denied; changed cut and corrupt carry/tail blocked; in-flight summary aborted.",
  );
}
async function corrupt(
  client: Client,
  base: ReturnType<typeof seed>,
  path: string,
  open: (path: string) => SessionManager,
) {
  const cp = required(
    open(path)
      .getBranch()
      .find((e) => e.type === "compaction"),
  );
  assert.equal(cp.firstKeptEntryId, base.tail.image);
  const later = required(
    open(path)
      .getBranch()
      .find(
        (e) =>
          e.type === "message" &&
          e.message.role === "user" &&
          JSON.stringify(e.message.content).includes("PIVOT"),
      ),
  );
  for (const change of ["cut", "carry", "retained"]) {
    const original = open(path);
    const altered = required(
      original.createBranchedSession(required(cp.parentId)),
    );
    const details = objectJSON(JSON.stringify(cp.details));
    if (change !== "cut") {
      details[change === "carry" ? "userDigest" : "retainedDigest"] =
        "0".repeat(64);
    }
    open(altered).appendCompaction(
      cp.summary,
      change === "cut" ? later.id : cp.firstKeptEntryId,
      cp.tokensBefore,
      details,
      true,
    );
    requests.length = 0;
    await client("working", altered, async (prompt) => {
      assert.match(await prompt("BLOCK"), /Working projection blocked/);
    });
    assert.equal(requests.length, 0, change);
  }
  assert.equal(field(cp.details, "handWorking"), 1);
}
async function cancel(client: Client, path: string) {
  fixture.summaryDelay = 1000;
  fixture.failOnce = "overflow";
  try {
    await client("working", path, async (prompt, abort) => {
      const pending = prompt("CANCEL");
      const deadline = Date.now() + 4000;
      while (requests.length < 2 && Date.now() < deadline) {
        await Bun.sleep(10);
      }
      abort();
      assert.match(await pending, /Working checkpoint stopped/);
      assert.equal(requests.length, 2);
      assert.ok(!requests[1]?.tools?.length);
    });
  } finally {
    fixture.summaryDelay = undefined;
  }
}
