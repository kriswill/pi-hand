import { messageText } from "./fixture.ts";
import { userTexts } from "./context-probe.ts";
import { required } from "./required.ts";
// Real Pi RPC, disposable session and a loopback-only provider.
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fixture, requests } from "./fixture.ts";

const wire = () => required(requests.at(-1)).messages;

import type { createClient } from "./context-rpc.ts";
export async function autoCompaction(
  client: ReturnType<typeof createClient>,
  open: () => SessionManager,
  edit: { id: string; parentId: string | null },
  cmd: string,
) {
  for (const [reason, modified, words] of [
    ["threshold", true, 100],
    ["overflow", true, 100],
    ["overflow", false, 100],
    ["overflow", true, 5],
  ] as const) {
    const path = required(
      open().createBranchedSession(
        modified ? edit.id : required(edit.parentId),
      ),
    );
    await client(path, async (prompt) => {
      const start = requests.length;
      if (reason === "threshold") {
        fixture.nextInput = 3900;
      } else {
        fixture.failOnce = "overflow";
      }
      const latest = "LATEST_MARK " + "word ".repeat(words) + "END_MARK";
      const notes = await prompt(latest);
      const overflow = reason === "overflow";
      assert.ok(
        notes.includes(`compacted ${reason} retry=${overflow} ok=true`),
        notes,
      );
      assert.equal(notes.split("compacted ").length, 2);
      const primary = checkRetry(start, overflow, latest, modified, words);
      assert.match(await prompt(`${cmd} verify`), /0 active/);
      assert.match(await prompt("AFTER_AUTO"), /true/);
      const receipt = messageText(
        required((overflow ? required(primary[1]).messages : wire()).at(-1)),
      );
      await checkReceipt(receipt, reason, start, path);
      const next = JSON.stringify(wire());
      for (const mark of ["PROJECT_MARK", "SUMMARY_FIXTURE", "AFTER_AUTO"]) {
        assert.ok(next.includes(mark));
      }
      if (!overflow || words === 5) {
        assert.ok(userTexts(wire()).includes(latest));
      }
      console.log(
        `Auto ${reason}: edited=${modified}, latest=${words} words, primary requests=${primary.length}`,
      );
    });
  }
}
function checkRetry(
  start: number,
  overflow: boolean,
  latest: string,
  modified: boolean,
  words: number,
) {
  const batch = requests.slice(start);
  const primary = batch.filter((r) =>
    r.messages.some(
      (m) =>
        m.role === "system" &&
        JSON.stringify(m.content).includes("PROJECT_MARK"),
    ),
  );
  assert.equal(
    primary.length,
    overflow ? 2 : 1,
    "only overflow retries the primary request",
  );
  const firstRequest = JSON.stringify(required(primary[0]).messages);
  assert.equal(userTexts(required(primary[0]).messages).at(-1), latest);
  assert.equal(firstRequest.includes("RESULT_MARK"), !modified);
  const summaries = batch
    .filter((r) => !primary.includes(r))
    .flatMap((r) => userTexts(r.messages));
  // Native compaction is not a redaction boundary: it reads the original result.
  assert.ok(summaries.some((s) => s.includes("RESULT_MARK")));
  if (overflow) {
    const retry = userTexts(required(primary[1]).messages);
    assert.ok(retry.some((s) => s.includes("SUMMARY_FIXTURE")));
    if (words === 5) {
      assert.equal(retry.at(-1), latest);
    } else {
      assert.ok(summaries.some((s) => s.includes(latest)));
      assert.equal(retry.length, 1);
      assert.ok(!required(retry[0]).includes("LATEST_MARK"));
    }
  }
  return primary;
}

async function checkReceipt(
  receipt: string,
  reason: string,
  start: number,
  path: string,
) {
  assert.match(receipt, /compactions 1 .*last review none/);
  assert.ok(
    receipt.includes(`context compacted: automatic ${reason};`),
    receipt,
  );
  assert.match(
    receipt,
    /before ~\d+\/4096 .*saved projection after ~\d+\/4096 .*summary retained/,
  );
  assert.equal(
    JSON.stringify(requests.slice(start)).split("context compacted:").length,
    2,
  );
  assert.ok(!(await readFile(path, "utf8")).includes("context compacted:"));
}
