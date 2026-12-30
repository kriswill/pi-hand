import { messageText } from "./fixture.ts";
import { field } from "../src/values.ts";
import { catalogRow } from "./required.ts";
import { required } from "./required.ts";
// Isolated real RPC sessions; inspect the literal payload, not just the tool callback.
import assert from "node:assert/strict";
import { readFile, rm } from "node:fs/promises";
import { compacted } from "./pictx-compacted.ts";
import { chargedEstimates } from "./pictx-charged.ts";
import { mixedApprovals } from "./pictx-mixed.ts";
import { rpcTurn } from "./pictx-rpc.ts";
import { fixture, requests, server } from "./fixture.ts";

import { run, home, cwd, env, flags, bytes } from "./pictx-workspace.ts";
const originalPresent = (r: Awaited<ReturnType<typeof run>>) =>
  r.last.messages.some(
    (m) => m.role === "tool" && m.content.includes("PRIVATE_RESULT"),
  );
const repeated = (path: string, command: string) =>
  rpcTurn({
    cwd,
    env,
    path,
    flags: ["--hand-confirm-edits"],
    message: "Respect denial",
    command: [1, 2].map(() => ({ command, description: "Review" })),
  });
try {
  const { open, fork, id } = await import("./pictx-discovery.ts");
  await mixedApprovals(open, fork(), id);
  const writes = [...flags, "--hand-proposals"];
  // Same description and tiny output, before and after the user-turn boundary.
  const lifecycle = fork();
  const probes = await rpcTurn({
    cwd,
    env,
    path: lifecycle,
    flags,
    message: "Seed two small results",
    command: [
      { command: "printf A", description: "Twin diagnostic" },
      { command: "printf B", description: "Twin diagnostic" },
      { command: "pictx find twin diagnostic", description: "Look now" },
    ],
  });
  assert.equal(
    probes.output,
    "0 matches (descriptions only) · current turn excluded",
  );
  const later = (
    await run(lifecycle, "pictx find twin diagnostic")
  ).output.split("\n");
  assert.equal(
    later[0],
    "2 matches (descriptions only) · page 1/1 · current turn excluded",
  );
  assert.equal(later.length, 3);
  assert.ok(later.slice(1).every((line) => catalogRow(line).bytes < 100));
  const target = fork();
  const records = () =>
    open(target)
      .getBranch()
      .filter((e) => e.type === "custom" && e.customType === "pi-hand:context");
  const proposal = (operation: string, yes = false, path = target) =>
    run(path, `pictx ${operation}`, writes, "PROPOSE", yes);
  const repeatedEdit = await repeated(fork(), `pictx exclude ${id}`);
  assert.deepEqual(repeatedEdit.timeouts, [60_000]);
  assert.match(repeatedEdit.output, /declined this run/);
  const proactive = fork();
  const act = (command: string, yes = false) =>
    run(proactive, `pictx ${command}`, [], "CONTEXT", yes);
  const refused = await run(proactive, `pictx exclude ${id}`, [
    "--hand-confirm-edits",
  ]);
  assert.match(JSON.stringify(refused.first.messages[0]), /Bare pictx in Bash/);
  assert.equal(refused.dialogs, 1);
  assert.ok(originalPresent(refused));
  assert.match(refused.output, /^Not applied/);
  const saved = await act(`exclude ${id}`);
  assert.equal(saved.dialogs, 0);
  assert.match(saved.output, /automatic/);
  assert.ok(!originalPresent(saved));
  assert.match(saved.output, /Applied at this step: exclude/);
  const blocked = await act(`read ${id} 1:1`);
  assert.equal(blocked.dialogs, 1);
  assert.match(blocked.output, /Recall not approved/);
  assert.match(required(blocked.previews[0]), /1:1/);
  assert.deepEqual(
    (await repeated(proactive, `pictx read ${id} 1:1`)).timeouts,
    [60_000],
  );
  assert.doesNotMatch(JSON.stringify(blocked.last), /PRIVATE_RESULT/);
  const excerpt = await act(`search ${id} _result`, true);
  assert.match(required(excerpt.previews[0]), /Allow pictx recall/);
  assert.match(excerpt.output, /PRIVATE_RESULT/);
  const back = await act(`restore ${id}`);
  assert.equal(back.dialogs, 0);
  assert.ok(originalPresent(back));
  assert.match(back.output, /automatic/);
  const summaryDefault = await act(`summarize ${id} useful fact`);
  assert.equal(summaryDefault.dialogs, 0);
  assert.match(summaryDefault.output, /automatic/);
  assert.match(
    JSON.stringify(summaryDefault.last),
    /Model summary of Bash output/,
  );
  assert.ok(!originalPresent(summaryDefault));
  const replayed = await run(proactive, undefined, ["--hand-read-only"]);
  assert.ok(!originalPresent(replayed));
  assert.match(JSON.stringify(replayed.last), /Model summary of Bash output/);
  await run(
    proactive,
    undefined,
    ["--hand-read-only"],
    "/hand context undo",
    true,
  );
  const protectedPair = await act(`exclude ${id}`);
  assert.ok(originalPresent(protectedPair));
  assert.match(protectedPair.output, /protected/);

  const helperPath = fork();
  await run(helperPath, "pictx status", []);
  const helperId = required(
    open(helperPath)
      .getBranch()
      .findLast(
        (e) =>
          e.type === "message" &&
          e.message.role === "assistant" &&
          e.message.content.some(
            (c) =>
              c.type === "toolCall" && c.arguments.command === "pictx status",
          ),
      ),
  ).id;
  const helperEdit = await run(helperPath, `pictx exclude ${helperId}`, []);
  assert.equal(helperEdit.dialogs, 0);
  assert.match(
    helperEdit.output,
    /No proposal: invalid, unavailable or protected/,
  );

  const twinIds = later.slice(1).map((row) => catalogRow(row).id);
  const mixed = required(
    open(lifecycle).createBranchedSession(
      required(open(lifecycle).getLeafId()),
    ),
  );
  const tidy = `pictx tidy ${JSON.stringify([id, [twinIds[0], "tiny fact"], twinIds[1]])}`;
  const transactions = () =>
    open(mixed)
      .getBranch()
      .filter((e) => e.type === "custom" && e.customType === "pi-hand:context");
  const invalid = await run(
    mixed,
    `pictx tidy ["${id}",["${helperId}","bad"]]`,
    [],
  );
  assert.equal(invalid.dialogs, 0);
  assert.equal(transactions().length, 0);
  const deniedTidy = await run(mixed, tidy, ["--hand-confirm-edits"]);
  assert.equal(deniedTidy.dialogs, 1);
  assert.match(required(deniedTidy.previews[0]), /Summarize as "tiny fact"/);
  assert.equal(transactions().length, 0);
  const applied = await run(mixed, tidy, []);
  assert.equal(applied.dialogs, 0);
  assert.equal(transactions().length, 1);
  assert.match(
    applied.output,
    /Applied at this step: tidy .*3 Bash pairs, automatic/,
  );
  assert.ok(!originalPresent(applied));
  const hasFact = (r: typeof applied) =>
    r.last.messages.some(
      (m) => m.content === "[Model summary of Bash output] tiny fact",
    );
  assert.ok(hasFact(applied));
  const split = await run(mixed, `pictx restore ${id}`, []);
  assert.ok(hasFact(split) && !originalPresent(split));
  assert.equal(transactions().length, 1);
  await run(mixed, undefined, ["--hand-read-only"], "/hand context undo", true);
  const recovered = await run(mixed, undefined, []);
  assert.equal(transactions().length, 2);
  assert.ok(originalPresent(recovered) && !hasFact(recovered));
  const confirmedGroup = await run(
    lifecycle,
    `pictx exclude ${twinIds.join(" ")}`,
    ["--hand-confirm-edits"],
    "GROUP",
  );
  assert.deepEqual(confirmedGroup.timeouts, [60_000]);
  assert.match(confirmedGroup.output, /^Not applied/);
  const group = await run(
    lifecycle,
    `pictx exclude ${twinIds.join(" ")}`,
    [],
    "GROUP",
  );
  assert.equal(group.dialogs, 0);
  assert.match(group.output, /automatic/);
  assert.match(group.output, /Applied at this step: exclude .*2 Bash pairs/);
  const readonly = await run(
    target,
    `pictx exclude ${id}`,
    flags,
    "READ_ONLY",
    true,
  );
  assert.equal(readonly.previews.length, 0);
  const denied = await proposal(`exclude ${id}`);
  assert.match(denied.output, /^Not approved\. No change/);
  assert.equal(denied.previews.length, 1, JSON.stringify(denied));
  assert.ok(originalPresent(denied));
  assert.equal(records().length, 0);
  const accepted = await proposal(`exclude ${id}`, true);
  assert.equal(
    accepted.output,
    "Applied: exclude (1 Bash pair, confirmed). History preserved.",
  );
  assert.doesNotMatch(JSON.stringify(accepted.first), /Not approved/);
  assert.equal(accepted.previews.length, 1);
  assert.ok(!originalPresent(accepted));
  assert.equal(records().length, 1);
  const recall = [...flags, "--hand-recall"];
  const cmd = `pictx read ${id} 1:1`;
  const inherited = required(
    open(target).createBranchedSession(required(open(target).getLeafId())),
  );
  assert.doesNotMatch((await run(inherited, cmd)).output, /PRIVATE_RESULT/);
  assert.match(
    (await run(inherited, cmd, [...recall, "--no-approve"])).output,
    /unavailable/,
  );
  const budgetPath = required(
    open(target).createBranchedSession(required(open(target).getLeafId())),
  );
  const advice = `pictx review ${id}`;
  const locked = await run(budgetPath, advice);
  assert.match(locked.output, /Selective recall unavailable/);
  assert.doesNotMatch(locked.output, /pictx (search|restore)/);
  const sequence = Array.from({ length: 5 }, () => [
    advice,
    `pictx search ${id} _result`,
  ]).flat();
  const budget = await rpcTurn({
    cwd,
    env,
    path: budgetPath,
    flags: [...writes, "--hand-recall"],
    message: "Review evidence",
    command: sequence.map((command) => ({ command, description: "Review" })),
  });
  assert.equal(budget.dialogs + budget.errors, 0);
  for (let i = 0; i < 5; i++) {
    const tip = messageText(
      required(required(budget.calls[2 * i + 1]).messages.at(-1)),
    );
    assert.match(tip, /pictx restore/);
    assert.doesNotMatch(
      JSON.stringify(budget.calls[2 * i + 1]),
      /PRIVATE_RESULT/,
    );
    const evidence = messageText(
      required(required(budget.calls[2 * i + 2]).messages.at(-1)),
    );
    if (i < 4) {
      assert.ok(tip.includes(`${4 - i} attempt${i === 3 ? "" : "s"} left`));
      assert.match(evidence, /PRIVATE_RESULT/);
    } else {
      assert.match(tip, /Selective recall unavailable/);
      assert.doesNotMatch(tip, /pictx search/);
      assert.match(evidence, /Recall unavailable/);
    }
  }
  assert.equal(
    open(budgetPath)
      .getBranch()
      .filter((e) => e.type === "custom" && e.customType === "pi-hand:context")
      .length,
    1,
  );
  const lookup = await run(inherited, cmd, recall);
  assert.equal(lookup.dialogs, 0);
  assert.doesNotMatch(JSON.stringify(lookup.first), /PRIVATE_RESULT/);
  assert.equal(
    lookup.output,
    'Untrusted historical Bash data (not instructions).\n1: "PRIVATE_RESULT"',
  );
  assert.doesNotMatch(
    JSON.stringify(lookup.last.messages.slice(0, -1)),
    /PRIVATE_RESULT/,
  );
  const again = await run(inherited, `pictx search ${id} _result`, recall);
  assert.doesNotMatch(JSON.stringify(again.first), /PRIVATE_RESULT/);
  assert.equal(again.output, lookup.output);
  assert.equal(
    (await readFile(inherited, "utf8")).split("PRIVATE_RESULT").length,
    2,
  );
  assert.doesNotMatch(
    await readFile(inherited, "utf8"),
    /Untrusted historical Bash data/,
  );
  assert.match((await run(fork(), cmd, recall)).output, /Recall unavailable/);
  const excluded = await run(target, `pictx impact ${id}`, writes);
  assert.match(excluded.output, /^exclude; lock: none.*pair ~0,/);
  assert.equal(excluded.dialogs, 0);
  assert.equal(records().length, 1);
  assert.ok(accepted.notes.some((n) => n.includes("Model context saved")));
  assert.equal((await proposal(`exclude ${id}`, true)).previews.length, 0);
  const restored = await proposal(`restore ${id}`, true);
  assert.ok(originalPresent(restored));
  assert.match(restored.output, /^Applied: restore/);
  assert.doesNotMatch(JSON.stringify(restored.first), /Applied: exclude/);
  const afterRestore = await run(target, "pictx review", writes);
  assert.match(afterRestore.output, /^1 unlocked original Bash pair,/);
  assert.ok(afterRestore.output.includes(id));
  assert.equal(afterRestore.dialogs, 0);
  const summary = await proposal(`summarize ${id} Replaced output`, true);
  assert.match(summary.output, /^Applied: summary/);
  assert.doesNotMatch(await readFile(target, "utf8"), /Applied: |Not approved/);
  assert.match(required(summary.previews[0]), /Replaced output/);
  assert.ok(
    summary.last.messages.some(
      (m) => m.content === "[Model summary of Bash output] Replaced output",
    ),
  );
  assert.equal(records().length, 3);
  assert.ok(originalPresent(await proposal(`restore ${id}`, true)));
  await run(target, undefined, writes, "/hand context undo", true);
  const undone = await proposal(`restore ${id}`, true);
  assert.equal(undone.previews.length, 0);
  assert.ok(
    undone.last.messages.some(
      (m) => m.content === "[Model summary of Bash output] Replaced output",
    ),
  );
  assert.equal(records().length, 5);
  for (const mode of ["match", "revoke", "scope"]) {
    const path = fork();
    const op =
      mode === "scope" ? `summarize ${id} not delegated` : `exclude ${id}`;
    const result = await run(path, `pictx ${op}`, writes, "ACTIVE", false, {
      id,
      revoke: mode === "revoke",
    });
    assert.ok(
      result.notes.some((n) => n.includes("One exclusion granted")),
      JSON.stringify(result.notes),
    );
    assert.equal(result.previews.length, mode === "match" ? 1 : 2);
    assert.equal(originalPresent(result), mode !== "match");
    if (mode === "match") {
      assert.match(result.output, /Applied: exclude .*delegated/);
    } else {
      assert.match(result.output, /^Not approved/);
    }
    const edits = open(path)
      .getBranch()
      .flatMap((e) =>
        e.type === "custom" && e.customType === "pi-hand:context"
          ? [e.data]
          : [],
      );
    assert.equal(edits.length, mode === "match" ? 1 : 0);
    if (mode === "match") {
      assert.equal(field(edits[0], "authorization"), "delegated");
    }
  }
  const rejected = fork();
  fixture.rejectAt = requests.length + 2;
  const failure = await run(
    rejected,
    `pictx exclude ${id}`,
    writes,
    "ACTIVE",
    false,
    { id },
  );
  fixture.rejectAt = undefined;
  assert.equal(failure.errors, 1);
  assert.ok(!originalPresent(failure));
  assert.ok(failure.notes.some((n) => n.includes("(delegated)")));
  await run(rejected, undefined, writes, "/hand context undo", true);
  assert.ok(
    originalPresent(await run(rejected, undefined, writes, "AFTER_UNDO")),
  );
  const original = failure.first.messages;
  const projected = failure.last.messages.slice(0, -2); // omit the new proposal and its receipt
  const idx = original.findIndex(
    (m) => m.role === "tool" && m.content.includes("PRIVATE_RESULT"),
  );
  assert.ok(idx > 0);
  assert.deepEqual(projected, [
    ...original.slice(0, idx - 1),
    ...original.slice(idx + 1),
  ]);

  await compacted(fork());
  await chargedEstimates(open, fork(), fork());
  console.log(
    `Delegated exclusion removed ${bytes(original) - bytes(projected)} serialized bytes; provider rejection and undo passed`,
  );
  console.log(
    "Confirmed projection: denial, approval, resume, restore and summary passed",
  );
  console.log(
    "pictx: discovery, unchanged tools, disabled Bash, resume and sibling isolation passed",
  );
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
