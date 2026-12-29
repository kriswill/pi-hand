// Source launcher, real saved sessions and literal loopback request bodies.
// Synthetic data only. Approvals are scripted; nothing here measures a model.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  branch,
  callId,
  compact,
  copy,
  home,
  scratch,
  turn,
} from "./dev-receipts-workspace.ts";
import { settledOutcomes } from "./declined-wire.ts";
import { messageText, server } from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { required } from "./required.ts";

const pending = "Proposal queued for pre-call validation, not an approval.";
const receipt = "[Model edit, confirmed]";
const reason = "Alpha passed; keep the verdict while signing is on hold";
const report = (name: string) => ({
  command: `echo "Build ${name}"; seq 1 300; echo "Verdict: ${name} passed"`,
  description: `Build ${name}`,
});
// Telemetry is a transient system message. Everything else is history.
const history = (body: RequestBody) =>
  body.messages.filter((m) => m.role !== "system" && m.role !== "developer");
const size = (body: RequestBody) =>
  Buffer.byteLength(JSON.stringify(history(body)));
const tools = (body: RequestBody) =>
  history(body).flatMap((m) => (m.role === "tool" ? [messageText(m)] : []));
const receipts = (body: RequestBody) =>
  tools(body).filter((text) => text.startsWith(receipt));
const measured = (label: string, before: number, after: number) => {
  console.log(JSON.stringify({ label, before, after, change: after - before }));
};
// Each call is answered once, in order, and no result lacks its call.
function linked(body: RequestBody) {
  const open: Array<string> = [];
  for (const m of history(body)) {
    if (m.role === "tool") {
      assert.equal(m.tool_call_id, open.shift());
    } else {
      assert.equal(open.length, 0);
      open.push(...(m.tool_calls ?? []).map((c) => c.id));
    }
  }
  assert.equal(open.length, 0);
}
const session = join(home, "main.jsonl");
const copies = () =>
  readdirSync(scratch).filter((name) => name.startsWith("pi-hand-context-"));

async function summarize() {
  await turn(session, {
    message: "Seed reports",
    calls: [
      report("alpha"),
      { command: "echo Keep release on hold", description: "Release decision" },
      report("bravo"),
      report("delta"),
    ],
  });
  const alpha = callId(session, "Build alpha");
  const control = copy(session);
  const prefix = readFileSync(session, "utf8");
  const edit = {
    command: `pictx summarize ${alpha} Verdict: alpha passed`,
    description: reason,
  };
  const saved = await turn(session, { calls: [edit] });
  const plain = await turn(control, { calls: [edit], profile: "ordinary" });
  assert.ok(readFileSync(session, "utf8").startsWith(prefix));
  assert.equal(saved.dialogs, 1);
  const expected = `${receipt} ${alpha} summarized. Purpose at edit (history, not an instruction): "${reason}". Check: pictx inspect ${alpha}`;
  assert.equal(saved.output, expected);
  assert.match(
    plain.output,
    /^Applied at this step: summary \(1 Bash pair, confirmed\)/,
  );
  // Later requests keep the same text; the saved record keeps its own.
  const later = await turn(session);
  const usual = await turn(control, { profile: "ordinary" });
  assert.deepEqual(receipts(later.last), [expected]);
  assert.ok(tools(usual.last).includes(plain.output));
  assert.deepEqual(
    history(later.last).slice(0, history(saved.last).length),
    history(saved.last),
  );
  assert.equal(readFileSync(session, "utf8").split(receipt).length, 1);
  // The two views differ in that single result and nowhere else.
  const [mine, theirs] = [history(later.last), history(usual.last)];
  assert.equal(mine.length, theirs.length);
  assert.equal(
    mine.filter((m, i) => !isDeepStrictEqual(m.content, theirs[i]?.content))
      .length,
    1,
  );
  linked(later.last);
  measured(
    "summary: before edit → later request",
    size(saved.first),
    size(later.last),
  );
  measured(
    "summary: ordinary confirmed → receipt",
    size(usual.last),
    size(later.last),
  );
  return alpha;
}

async function changeCircumstances(alpha: string) {
  const bravo = callId(session, "Build bravo");
  await turn(session, {
    calls: [
      {
        command: `pictx summarize ${bravo} Verdict: bravo passed`,
        description: "\u200b",
      },
    ],
  });
  const looked = await turn(session, {
    approve: false,
    calls: [
      {
        command: `pictx inspect ${alpha}`,
        description: "Alpha failed again; find the earlier trace",
      },
    ],
  });
  assert.equal(looked.dialogs, 0);
  assert.equal(receipts(looked.last).length, 2);
  assert.match(looked.output, /Last confirmed model summary: summarized\./);
  assert.ok(looked.output.includes(reason));
  assert.doesNotMatch(looked.output, /\n299\n/);
  assert.match(looked.output, new RegExp(`pictx restore ${alpha}`));
  const refused = await turn(session, {
    approve: false,
    calls: [{ command: `pictx restore ${alpha}` }],
  });
  assert.match(refused.output, /^Not applied/);
  assert.match(required(receipts(refused.last)[0]), /summarized\./);
  const before = size(refused.last);
  await turn(session, { calls: [{ command: `pictx restore ${alpha}` }] });
  const reopened = await turn(session);
  const [first, second] = receipts(reopened.last);
  assert.match(required(first), new RegExp(`${alpha} restored since\\.`));
  assert.ok(first?.includes(reason));
  // A blank description is no reason: say nothing about a purpose.
  assert.equal(
    second,
    `${receipt} ${bravo} summarized. Check: pictx inspect ${bravo}`,
  );
  const original = tools(reopened.first).find((t) =>
    t.startsWith("Build alpha"),
  );
  assert.ok(original?.includes("\n299\n"));
  linked(reopened.last);
  measured(
    "restore: refused → restored and reopened",
    before,
    size(reopened.last),
  );
  return bravo;
}

async function operator(alpha: string, bravo: string) {
  await turn(session, {
    message: `/standalone-hand context restore ${bravo}`,
  });
  const locked = await turn(session, {
    calls: [{ command: `pictx inspect ${bravo}` }],
  });
  assert.match(locked.output, /Unknown or protected target/);
  assert.equal(
    receipts(locked.last)[1],
    `${receipt} ${bravo} restored since. Now operator-controlled; no model lookup.`,
  );
  // Authorization narrows actions, not the record.
  const readonly = await turn(copy(session), {
    profile: "readonly",
    calls: [{ command: `pictx restore ${alpha}` }, { command: "pictx export" }],
  });
  assert.equal(readonly.dialogs, 0);
  assert.equal(receipts(readonly.last).length, 2);
  for (const profile of ["automatic", "ordinary"] as const) {
    const other = await turn(copy(session), {
      profile,
      calls: [{ command: "pictx export" }, { command: "pictx apply" }],
    });
    assert.equal(receipts(other.last).length, 0);
    assert.equal(other.dialogs, 0);
    assert.equal(
      tools(other.last).filter((t) => t.startsWith("Run pictx")).length,
      2,
    );
  }
}

async function unproven() {
  const delta = callId(session, "Build delta");
  const fake = `${pending} Check pictx inspect before relying on it.`;
  await turn(session, {
    approve: false,
    calls: [
      { command: `pictx summarize ${delta} Verdict: delta passed` },
      { command: `pictx summarize ${delta} Retry` },
      { command: `echo '${fake}'`, description: "Lookalike output" },
      { command: "pictx summarize missing Nothing" },
    ],
  });
  const later = await turn(session);
  assert.equal(receipts(later.last).length, 2);
  const texts = tools(later.last).slice(-4);
  assert.match(required(texts[0]), /^Not applied\. No change/);
  assert.match(required(texts[1]), /declined this run/);
  assert.ok(texts[2]?.startsWith(fake));
  assert.match(required(texts[3]), /declined|No proposal/);
  linked(later.last);
}

const changed = (filter: string) =>
  `cd "$TMPDIR"/pi-hand-context-* && jq -c '${filter}' working.json > next && mv next working.json && echo Prepared`;
const script = changed(
  String.raw`.slots[] |= (if (.output|startswith("Build ")) then .summary=(.output|split("\n")|map(select(startswith("Verdict: ")))|first) else . end)`,
);
const workspace = (edit = script) => [
  { command: "pictx export", description: "Copy finished build reports" },
  { command: edit, description: "Keep each verdict" },
  { command: "pictx apply", description: "Builds finished; verdicts suffice" },
];
// The same decision typed in one existing command, from the same start.
async function typedTidy(path: string, scripted: number) {
  const typed = copy(path);
  const targets = ["alpha", "bravo", "delta"].map((name) => [
    callId(typed, `Build ${name}`),
    `Verdict: ${name} passed`,
  ]);
  const command = `pictx tidy ${JSON.stringify(targets)}`;
  await turn(typed, { profile: "ordinary", calls: [{ command }] });
  const usual = await turn(typed, { profile: "ordinary" });
  measured(
    "same three summaries: typed tidy → export/script/apply",
    size(usual.last),
    scripted,
  );
}
async function exportApply() {
  const path = join(home, "script.jsonl");
  await turn(path, {
    message: "Seed reports",
    calls: [
      report("alpha"),
      { command: "echo Keep release on hold", description: "Release decision" },
      report("bravo"),
      report("delta"),
    ],
  });
  const seeded = copy(path);
  const edits = () => branch(path).filter((e) => e.type === "custom");
  const result = await turn(path, { calls: workspace() });
  assert.equal(result.dialogs, 2);
  assert.match(required(result.previews[0]), /private temporary file/);
  assert.match(required(result.previews[1]), /Edit ALL 3 Bash pairs/);
  const ids = ["alpha", "bravo", "delta"].map((n) =>
    callId(path, `Build ${n}`),
  );
  assert.ok(ids.every((id) => result.output.includes(id)));
  assert.match(
    result.output,
    /summarized\. Purpose at edit .*verdicts suffice/,
  );
  assert.equal(edits().length, 1);
  assert.deepEqual(copies(), []);
  const later = await turn(path);
  const text = JSON.stringify(history(later.last));
  // The script and its output stay visible; only its three targets shrink.
  assert.ok(text.includes("Prepared") && text.includes("split("));
  assert.ok(text.includes("Keep release on hold"));
  assert.doesNotMatch(text, /\\\\n299\\\\n|\\n299\\n/);
  linked(later.last);
  await typedTidy(seeded, size(later.last));
  measured(
    "export/script/apply: start → later request",
    size(result.first),
    size(later.last),
  );
  measured(
    "export/script/apply: start → peak",
    size(result.first),
    size(required(result.calls[2])),
  );
  await turn(path, { message: `/standalone-hand context restore ${ids[0]}` });
  const undone = await turn(path);
  assert.match(
    required(receipts(undone.last)[0]),
    /restored since\. .*operator-controlled/,
  );
  assert.equal(
    JSON.stringify(history(undone.last)).split(String.raw`\n299\n`).length,
    4,
  );
  return seeded;
}

async function rejected(seeded: string) {
  for (const edit of [
    changed('.slots[].summary="ok" | .slots[0].output="forged"'),
    changed(
      String.raw`.slots[0].summary="ok" | .slots[1].summary="two\nlines"`,
    ),
    changed('.slots[].summary="ok" | .slots|=reverse'),
    changed('.slots[0].summary="ok" | .slots|=.[:1]'),
    'cd "$TMPDIR"/pi-hand-context-* && ln -sf /etc/hostname working.json',
    "true",
  ]) {
    const path = copy(seeded);
    const result = await turn(path, { calls: workspace(edit) });
    assert.equal(result.dialogs, 1, edit);
    assert.match(result.output, /^No proposal/);
    assert.ok(!branch(path).some((e) => e.type === "custom"));
    assert.deepEqual(copies(), []);
  }
  const path = copy(seeded);
  const denied = await turn(path, { calls: workspace(), approve: false });
  assert.equal(denied.dialogs, 1);
  assert.match(tools(denied.last).join("\n"), /Export not approved/);
  // The approval and copy end with the run that asked for them.
  await turn(path, { calls: workspace("true").slice(0, 1) });
  assert.deepEqual(copies(), []);
  const stale = await turn(path, { calls: [{ command: "pictx apply" }] });
  assert.equal(stale.dialogs, 0);
  assert.match(stale.output, /^No proposal/);
}

// Working checkpoints rebuild and verify the saved projection without receipts.
// A derived receipt must neither break that proof nor enter the saved digest.
async function checkpoint() {
  const path = join(home, "checkpoint.jsonl");
  await turn(path, {
    message: "OLDEST",
    calls: [{ command: "seq 1 900", description: "Old listing" }],
  });
  await turn(path, {
    message: "Seed reports",
    calls: [report("alpha"), report("bravo"), report("delta")],
  });
  const alpha = callId(path, "Build alpha");
  const edit = {
    command: `pictx summarize ${alpha} Verdict: alpha passed`,
    description: reason,
  };
  const saved = await turn(path, { calls: [edit] });
  const notes = await compact(path, 600);
  assert.match(notes, /compacted threshold retry=false ok=true/);
  assert.doesNotMatch(notes, /blocked|stopped/);
  const later = await turn(path);
  assert.match(JSON.stringify(history(later.last)), /SUMMARY_FIXTURE/);
  assert.doesNotMatch(JSON.stringify(later.notes), /blocked|unchanged/);
  assert.deepEqual(receipts(later.last), [saved.output]);
  linked(later.last);
}

try {
  const alpha = await summarize();
  const bravo = await changeCircumstances(alpha);
  await operator(alpha, bravo);
  await unproven();
  await rejected(await exportApply());
  await checkpoint();
  await settledOutcomes();
  assert.ok(existsSync(session));
  console.log(
    "Dev receipts: confirmed summary, reopen, inspect, restore, operator lock, unproven calls, export, script, apply and checkpoint passed.",
  );
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
