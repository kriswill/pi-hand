import assert from "node:assert/strict";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { kind, omittedOutput, readView } from "../src/context/projection.ts";
import { field, objectJSON } from "../src/values.ts";
import { checkpointView } from "../dev/checkpoint-replay.ts";
import { pair, step } from "./checkpoint-seed.ts";
import { fixture, requests } from "./fixture.ts";
import { required } from "./required.ts";
import type { checkpointClient } from "./checkpoint-client.ts";
function start(sm: SessionManager, content: string) {
  return sm.appendMessage({ role: "user", content, timestamp: 1 });
}
function archive(cwd: string, home: string) {
  const sm = SessionManager.create(cwd, home);
  start(sm, "archive");
  // Its reply stays in the archived prefix, but its output is not evidence.
  const early = pair(sm, "EARLY_NOTED", "EARLY_REPLY");
  const ids = Array.from({ length: 8 }, (_, i) => pair(sm, `ARCHIVE_${i}`));
  sm.appendMessage(step("ARCHIVED"));
  const fork = required(sm.getLeafId());
  start(sm, "unrelated");
  const sibling = pair(sm, "SIBLING");
  sm.appendMessage(step("SIBLING_DONE"));
  sm.branch(fork);
  const cut = start(sm, "earlier group turn");
  const omit = pair(sm, "ACROSS_DROP");
  sm.appendMessage(step("EARLIER_DONE" + "x".repeat(6600)));
  start(sm, "later group turn");
  const brief = pair(sm, "ACROSS_BRIEF");
  const noted = pair(sm, "TAIL_NOTED", "TAIL_REPLY");
  const proposed = sm.appendMessage(step("LATER_DONE" + "y".repeat(4100)));
  start(sm, "later user");
  sm.appendMessage(step("FINAL"));
  const pairs = readView(sm).pairs;
  const target = (id: string) => ({
    id,
    digest: required(pairs.get(id)).digest,
  });
  sm.appendCustomEntry(kind, {
    v: 3,
    action: "tidy",
    origin: "model",
    authorization: "confirmed",
    targets: [
      target(omit),
      { ...target(brief), text: "CROSS_FACT" },
      target(noted),
    ],
  });
  sm.appendCustomEntry(kind, { v: 1, ...target(early), action: "exclude" });
  return { ids, cut, proposed, path: required(sm.getSessionFile()), sibling };
}
export async function archiveCase(
  client: ReturnType<typeof checkpointClient>,
  home: string,
  cwd: string,
) {
  const { ids, cut, proposed, path, sibling } = archive(cwd, home);
  requests.length = 0;
  fixture.nextInput = 7800;
  await client("working", path, async (prompt) => {
    const notes = await prompt("ARCHIVE_TEST");
    assert.match(notes, /threshold retry=false ok=true/, notes);
    const branch = SessionManager.open(path, home, cwd).getBranch();
    const cp = required(branch.find((e) => e.type === "compaction"));
    assert.equal(field(cp.details, "proposedCut"), proposed);
    assert.equal(cp.firstKeptEntryId, cut);
    assert.equal(checkpointView(branch).groups.size, 3);
    fixture.sequence = [1, 2, 3].map((i) => ({
      command: `pictx evidence ${i}`,
      description: "Archive metadata",
    }));
    fixture.repeat = requests.length + 3;
    await prompt("PAGES");
  });
  const body = required(requests.at(-1));
  assert.match(JSON.stringify(body), /CROSS_FACT/);
  const at = body.messages.findIndex((m) => m.content === "TAIL_REPLY");
  assert.equal(body.messages[at]?.tool_calls?.[0]?.id, "TAIL_NOTED");
  assert.equal(body.messages[at + 1]?.content, omittedOutput);
  assert.match(JSON.stringify(requests), /EARLY_REPLY/);
  assert.doesNotMatch(JSON.stringify(requests), /NOTED_RAW/);
  assert.doesNotMatch(
    JSON.stringify(requests),
    /ACROSS_DROP|ACROSS_BRIEF_RAW|SIBLING/,
  );
  assert.ok(!JSON.stringify(requests).includes(sibling));
  const pages = body.messages
    .filter((m) => m.role === "tool")
    .slice(-3)
    .map((m) => {
      assert.ok(typeof m.content === "string");
      return m.content.split("\n");
    });
  assert.deepEqual(
    pages.map((p) => p.length),
    [7, 3, 1],
  );
  assert.deepEqual(
    pages
      .slice(0, 2)
      .flatMap((p) => p.slice(1).map((row) => objectJSON(row).id)),
    ids.toReversed(),
  );
  assert.match(required(pages[2]?.[0]), /No such evidence page/);
  console.log(
    "Atomic group across user turns, paginated metadata and sibling isolation passed.",
  );
}
