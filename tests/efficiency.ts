import { messageText } from "./fixture.ts";
import { catalogRow } from "./required.ts";
import { helper, projectionFor, replayFor } from "./efficiency-replay.ts";
import type { Projection } from "./efficiency-replay.ts";
import { branch as forkSession } from "./branches.ts";
import { required } from "./required.ts";
import { batchHint } from "../src/context/batch.ts";
// Replay verifies actual single and batch requests apart from the explicit batch hint.
import assert from "node:assert/strict";
import type { RequestBody } from "./fixture.ts";
import { requests } from "./fixture.ts";
type Turn = Awaited<ReturnType<typeof rpcTurn>>;
import { rpcTurn } from "./pictx-rpc.ts";

import {
  cwd,
  env,
  flags,
  open,
  runMeasures,
  seed,
} from "./efficiency-fixture.ts";
const report = (name: string, bodies: Array<unknown>) => {
  console.log(
    `${name}: requests=${bodies.length}, total=${total(bodies)}, final=${bytes(bodies.at(-1))}`,
  );
};
const total = (bodies: Array<unknown>) =>
  bodies.reduce<number>((s, b) => s + bytes(b), 0);

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const review =
  "Review the two obsolete build logs. Keep the signed decision and warnings.";

async function measure(old: boolean) {
  requests.length = 0;
  const setup = await prepare(old);
  const {
    fork,
    plan,
    pages,
    targets,
    passive,
    direct,
    actual,
    edited,
    before,
    projection,
    original,
    metadata,
    top,
    matches,
  } = setup;
  const replay = replayFor(actual, plan, pages, targets, projection);
  assert.equal(
    JSON.stringify(replay(metadata, plan.slice(0, pages))) ===
      JSON.stringify(actual.calls),
    true,
  );
  console.log(old ? "Buried targets" : "Recent targets");
  report("actual passive", passive.calls);
  report("actual paged", actual.calls);
  report("actual known IDs", direct.calls);
  await compareDiscovery(
    top,
    matches,
    before,
    fork,
    plan,
    pages,
    actual,
    replay,
    old,
  );
  await checkBatch({ ...setup, replay });
  await checkGrant(
    fork,
    [...flags, "--hand-batch"],
    `pictx exclude ${targets.join(" ")}`,
    targets,
    original,
  );
  await verifyUndo(targets, edited, projection);
}

await runMeasures(measure);
async function measureEdits(
  fork: () => string,
  plan: Array<string>,
  pages: number,
) {
  const passive = await rpcTurn({
    cwd,
    env,
    path: fork(),
    flags,
    message: review,
  });
  const before = requests.length;
  const edited = fork();
  const actual = await rpcTurn({
    cwd,
    env,
    path: edited,
    flags,
    command: plan.map(helper),
    message: review,
    approve: true,
  });
  assert.equal(actual.errors, 0);
  assert.equal(actual.dialogs, 2);
  assert.deepEqual(actual.first, passive.first);
  const direct = await rpcTurn({
    cwd,
    env,
    path: fork(),
    flags,
    command: plan.slice(pages).map(helper),
    message: review,
    approve: true,
  });
  assert.equal(direct.errors + passive.errors + passive.dialogs, 0);
  assert.equal(direct.dialogs, 2);
  assert.deepEqual(direct.first, passive.first);
  return { passive, direct, actual, before, edited };
}

async function catalogFor(
  actual: Turn,
  pages: number,
  old: boolean,
  fork: () => string,
  ids: Array<string>,
  targets: Array<string>,
  keep: { command: string; description: string },
) {
  const metadata = actual.calls
    .slice(1, pages + 1)
    .map((body) => messageText(required(body.messages.at(-1))));
  // Fill in unseen rows on a separate unscored fork for offline comparisons.
  const catalog = old
    ? metadata
    : (
        await rpcTurn({
          cwd,
          env,
          path: fork(),
          flags,
          message: review,
          command: ["pictx list", "pictx list 2", "pictx list 3"].map(helper),
        })
      ).calls
        .slice(1)
        .map((b) => messageText(required(b.messages.at(-1))));
  const rows = catalog.flatMap((page) =>
    page.split("\n").slice(1).map(catalogRow),
  );
  assert.deepEqual(catalog.slice(0, pages), metadata);
  assert.deepEqual(
    rows.map((r) => r.id),
    [...ids].reverse(),
  );
  const filtered = rows.filter((r) => r.description.startsWith("Obsolete"));
  assert.deepEqual(filtered.map((r) => r.id).sort(), [...targets].sort());
  const ranked = rows
    .slice()
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 6);
  assert.equal(required(ranked[0]).description, keep.description);
  assert.deepEqual(
    ranked.filter((r) => r.description.startsWith("Obsolete")).map((r) => r.id),
    targets,
  );
  const page = (header: string, items: typeof rows) =>
    [header, ...items.map((r) => JSON.stringify(r))].join("\n");
  const top = [
    page("14 Bash pairs (largest) · page 1/3 · current turn excluded", ranked),
  ];
  const matches = [
    page(
      "2 matches (descriptions only) · page 1/1 · current turn excluded",
      filtered,
    ),
  ];

  return { metadata, top, matches };
}

async function compareDiscovery(
  top: Array<string>,
  matches: Array<string>,
  before: number,
  fork: () => string,
  plan: Array<string>,
  pages: number,
  actual: Turn,
  replay: (
    list: ReadonlyArray<string>,
    commands: ReadonlyArray<string>,
    batch?: boolean,
  ) => Array<unknown>,
  old: boolean,
) {
  for (const [name, cmd, expected] of [
    ["ranked", "pictx list largest", top],
    ["filtered", "pictx find Obsolete", matches],
  ] as const) {
    requests.length = before; // use the same synthetic call IDs as replay
    const test = await rpcTurn({
      cwd,
      env,
      path: fork(),
      flags,
      message: review,
      approve: true,
      command: [cmd, ...plan.slice(pages)].map(helper),
    });
    assert.equal(test.errors, 0);
    assert.equal(test.dialogs, 2);
    assert.deepEqual(test.previews, actual.previews);
    assert.equal(
      messageText(required(required(test.calls[1]).messages.at(-1))),
      expected[0],
    );
    assert.ok(
      JSON.stringify(test.calls) === JSON.stringify(replay(expected, [cmd])),
      `${name} differs from replay`,
    );
    if (old) {
      assert.ok(total(test.calls) < total(actual.calls));
    }
    report(`actual ${name}`, test.calls);
  }
}

async function verifyForks(
  branch: string,
  projection: (count: number) => RequestBody["messages"],
  targets: Array<string>,
  original: RequestBody["messages"],
) {
  const session = open(branch);
  const child = forkSession(session);
  const resumed = await rpcTurn({
    cwd,
    env,
    path: child,
    flags,
    message: "Check inherited projection.",
  });
  assert.deepEqual(
    resumed.first.messages.slice(0, projection(2).length),
    projection(2),
  );
  const split = await rpcTurn({
    cwd,
    env,
    path: child,
    flags,
    message: "No split.",
    command: `pictx restore ${targets[0]}`,
    approve: true,
  });
  assert.equal(split.dialogs, 0);
  assert.deepEqual(
    split.last.messages.slice(0, projection(2).length),
    projection(2),
  );
  await verifyRestoredBranch(branch, child, original, projection);
}
async function verifyRestoredBranch(
  branch: string,
  child: string,
  original: RequestBody["messages"],
  projection: Projection,
) {
  const undo = await rpcTurn({
    cwd,
    env,
    path: branch,
    flags: ["--hand-read-only"],
    message: "/hand context undo",
    approve: true,
  });
  assert.equal(undo.dialogs, 1);
  assert.ok(undo.notes.some((n) => n.includes("batch restore")));
  const restored = await rpcTurn({
    cwd,
    env,
    path: branch,
    flags,
    message: "Check recovery.",
  });
  assert.deepEqual(restored.first.messages.slice(0, original.length), original);
  const isolated = await rpcTurn({
    cwd,
    env,
    path: child,
    flags,
    message: "Keep inherited projection.",
  });
  assert.deepEqual(
    isolated.first.messages.slice(0, projection(2).length),
    projection(2),
  );
}

async function checkGrant(
  fork: () => string,
  enabled: Array<string>,
  batch: string,
  targets: Array<string>,
  original: RequestBody["messages"],
) {
  const granted = fork();
  const declined = await rpcTurn({
    cwd,
    env,
    path: granted,
    flags: enabled,
    message: review,
    command: batch,
    grant: { id: required(targets[0]) },
  }); // fixture accepts only the grant
  assert.match(declined.output, /^Not approved\. No change/);
  assert.equal(declined.errors, 0);
  assert.ok(
    declined.notes.some((n) =>
      n.includes(`One exclusion granted: ${targets[0]}`),
    ),
  );
  assert.equal(declined.dialogs, 2);
  assert.match(required(declined.previews[0]), /^Delegate ONE/);
  assert.match(required(declined.previews[1]), /Omit ALL 2/);
  assert.deepEqual(
    declined.last.messages.slice(1, original.length),
    original.slice(1),
  );
  assert.ok(
    !open(granted)
      .getBranch()
      .some((e) => e.type === "custom" && e.customType === "pi-hand:context"),
  );
  for (const options of [
    flags,
    enabled,
    ["--hand-pictx", "--hand-batch"],
    [...enabled, "--no-approve"],
  ]) {
    const denied = await rpcTurn({
      cwd,
      env,
      path: fork(),
      flags: options,
      message: review,
      command: batch,
    });
    assert.equal(denied.dialogs, Number(options === enabled));
    assert.deepEqual(
      denied.last.messages.slice(1, original.length),
      original.slice(1),
    );
  }
}

async function verifyUndo(
  targets: Array<string>,
  edited: string,
  projection: (count: number) => RequestBody["messages"],
) {
  for (let i = 1; i >= 0; i--) {
    const message =
      i === 1 ? "/hand context undo" : `/hand context restore ${targets[0]}`;
    const recovery = await rpcTurn({
      cwd,
      env,
      path: edited,
      flags,
      message,
      approve: true,
    });
    assert.equal(recovery.dialogs, 1);
    assert.ok(recovery.notes.some((n) => n.includes("saved")));
    const restored = await rpcTurn({
      cwd,
      env,
      path: edited,
      flags,
      message: "Check recovery.",
    });
    assert.equal(restored.errors + restored.dialogs, 0);
    const prior = projection(i);
    assert.deepEqual(restored.first.messages.slice(0, prior.length), prior);
  }
}
type BatchCase = {
  targets: Array<string>;
  plan: Array<string>;
  pages: number;
  metadata: Array<string>;
  matches: Array<string>;
  before: number;
  fork: () => string;
  replay: ReturnType<typeof replayFor>;
  projection: Projection;
  original: RequestBody["messages"];
};
async function checkBatch({
  targets,
  plan,
  pages,
  metadata,
  matches,
  before,
  fork,
  replay,
  projection,
  original,
}: BatchCase) {
  const batch = `pictx exclude ${targets.join(" ")}`;
  const enabled = [...flags, "--hand-batch"];
  for (const [name, discovery, listings] of [
    ["paged", plan.slice(0, pages), metadata],
    ["filtered", ["pictx find Obsolete"], matches],
  ] as const) {
    requests.length = before;
    const branch = fork();
    const test = await rpcTurn({
      cwd,
      env,
      path: branch,
      flags: enabled,
      message: review,
      approve: true,
      command: [...discovery, batch].map(helper),
    });
    assert.equal(test.errors, 0);
    assert.equal(test.dialogs, 1);
    assert.equal(test.previews.length, 1);
    for (const id of targets) {
      assert.ok(required(test.previews[0]).includes(id));
    }
    assert.match(required(test.previews[0]), /24624 original output bytes/);
    assert.equal(
      open(branch)
        .getBranch()
        .filter(
          (e) => e.type === "custom" && e.customType === "pi-hand:context",
        ).length,
      1,
    );
    const expected = replay(listings, discovery, true);
    const clean = test.calls.map(withoutHint);
    assert.ok(
      JSON.stringify(clean) === JSON.stringify(expected),
      "batch changed more than the hint",
    );
    report(`actual ${name} batch`, test.calls);
    await verifyForks(branch, projection, targets, original);
  }
}

async function prepare(old: boolean) {
  const { fork, plan, pages, logs, ids, targets, keep } = await seed(old);
  const { passive, direct, actual, before, edited } = await measureEdits(
    fork,
    plan,
    pages,
  );
  // Each projection must drop exactly the approved pairs, not the (larger) decision.
  const { projection, original } = projectionFor(
    passive,
    logs,
    direct,
    actual,
    pages,
  );
  const { metadata, top, matches } = await catalogFor(
    actual,
    pages,
    old,
    fork,
    ids,
    targets,
    keep,
  );
  return {
    fork,
    plan,
    pages,
    targets,
    passive,
    direct,
    actual,
    edited,
    before,
    projection,
    original,
    metadata,
    top,
    matches,
  };
}

function withoutHint(body: RequestBody) {
  const copy = structuredClone(body);
  const system = required(copy.messages[0]);
  assert.equal(system.role, "system");
  assert.ok(system.content.includes(batchHint));
  system.content = system.content.replace(" " + batchHint, "");
  return copy;
}
