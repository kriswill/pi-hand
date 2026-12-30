import { snapshot } from "../src/context/picker.ts";
import { context } from "./pi-fixture.ts";
import { test, expect } from "bun:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { retainedSeries } from "../src/context/retained-series.ts";
import { user } from "./context-fixture.ts";
import { tokens } from "./messages.ts";
import { kind, readView } from "../src/context/projection.ts";
import { required } from "./required.ts";
import {
  allow,
  read,
  response,
  command,
  output,
  invocation,
} from "./retained-fixture.ts";

test("deny by default, including a mid-read revocation or changed leaf", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(response(10));
  expect(retainedSeries(sm)).toBeUndefined();
  expect(
    retainedSeries(sm, { ...allow, current: () => false }),
  ).toBeUndefined();
  let checks = 0;
  expect(
    retainedSeries(sm, { ...allow, current: () => ++checks === 1 }),
  ).toBeUndefined();
  expect(
    retainedSeries(sm, {
      ...allow,
      permits() {
        sm.appendMessage(user);
        return true;
      },
    }),
  ).toBeUndefined();
  expect(
    retainedSeries(sm, {
      ...allow,
      permits() {
        throw Error("unavailable");
      },
    }),
  ).toBeUndefined();
});
test("native branch order, not display order, puts both kept checkpoints before later readings; retired and sibling spikes absent", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(response(999_000));
  const tail = sm.appendMessage(response(60));
  sm.appendMessage(response(800_000));
  sm.branch(tail);
  const c = sm.appendCompaction("PRIVATE_CHECKPOINT", tail, 500_000);
  sm.appendMessage(response(30));
  const d = sm.appendCompaction("SECOND", tail, 100);
  sm.appendMessage(response(10));
  expect(
    sm
      .buildContextEntries()
      .map((e) => e.id)
      .slice(0, 3),
  ).toEqual([d, tail, c]);
  const { samples } = read(sm);
  expect(samples.map((s) => [s.input, s.checkpoint, s.change])).toEqual([
    [100, false, null],
    [70, true, null],
    [50, true, null],
  ]);
  sm.appendCompaction("PENDING", tail, 500);
  expect(read(sm)).toEqual({
    samples,
    pending: { checkpoint: true, edit: false },
  });
  expect(
    read(sm, { ...allow, permits: (id) => id !== c }).samples[1]?.checkpoint,
  ).toBe(false);
});
test("zero, output alone, malformed or unsafe counts and failed or aborted readings break comparisons", () => {
  const sm = SessionManager.inMemory();
  const good = response(60);
  for (const usage of [
    tokens(),
    tokens(5),
    ...[Number.NaN, Infinity, -1, 0.5, Number.MAX_SAFE_INTEGER].map(
      (input) => ({ ...good.usage, input }),
    ),
    { ...good.usage, cacheWrite: -1 },
    { ...good.usage, output: -1 },
  ]) {
    sm.appendMessage({ ...good, usage });
  }
  for (const stopReason of ["error", "aborted"] as const) {
    sm.appendMessage({ ...good, stopReason });
  }
  sm.appendMessage(response(0));
  sm.appendMessage(response(0));
  const { samples } = read(sm);
  expect(samples.map((p) => p.input)).toEqual([
    ...Array.from({ length: 11 }, () => null),
    40,
    40,
  ]);
  expect(samples.slice(0, -1).every((p) => p.change === null)).toBe(true);
  expect(samples.at(-1)?.change).toBe(0);
});
test("provider/model changes, explicit branch boundary, denied or native-suppressed responses never bridge", () => {
  const sm = SessionManager.inMemory();
  const step = response(60);
  sm.appendMessage(step);
  sm.appendMessage({ ...step, model: "other" });
  const fork = sm.appendMessage({ ...step, provider: "other", model: "other" });
  sm.branchWithSummary(fork, "PRIVATE");
  sm.appendMessage({ ...step, provider: "other", model: "other" });
  sm.appendMessage(step);
  const hidden = sm.appendMessage(response(700_000));
  sm.appendMessage(step);
  sm.appendModelChange("fixture", "test");
  sm.appendMessage(step);
  const denied = read(sm, { ...allow, permits: (id) => id !== hidden });
  expect(denied.samples).toHaveLength(7);
  expect(
    denied.samples.every(
      (p) => p.input === 100 && p.change === null && p.link === null,
    ),
  ).toBe(true);
  sm.appendContextEdit(hidden, null);
  expect(read(sm)).toEqual(denied);
});
test("current protected call: structural identity and visible membership, no private fields", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  const { source, receipt } = command(sm, "protected");
  sm.appendMessage(response(960));
  expect(readView(sm).pairs.size).toBe(0);
  const cell = required(
    snapshot(context(), readView(sm), "local").entries.find(
      (e) => e.role === "Bash",
    ),
  );
  expect(cell).toMatchObject({
    id: receipt + ":1",
    actions: "",
    latest: true,
    body: "PRIVATE_OUTPUT",
  });
  const seen: Array<[string, string]> = [];
  const series = read(sm, {
    ...allow,
    visible: (a, b) => {
      seen.push([a, b]);
      return a === source && b === receipt;
    },
  });
  expect(seen).toEqual([[source, receipt]]);
  expect(series).toEqual({
    samples: [
      { input: 100, change: null, link: null, checkpoint: false, edit: false },
      { input: 1000, change: 900, link: 2, checkpoint: false, edit: false },
    ],
    pending: { checkpoint: false, edit: false },
  });
  expect(
    read(sm, { ...allow, visible: (a, b) => a === receipt && b === source })
      .samples[1]?.link,
  ).toBeNull();
});
function variant(which: string) {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  const a = invocation("same"),
    b = output("same");
  if (which === "mixed") {
    a.content.push({ type: "text", text: "PRIVATE" });
  }
  if (which === "duplicate") {
    a.content.push(...a.content);
  }
  if (which === "helper") {
    sm.appendMessage({
      ...a,
      content: [
        {
          type: "toolCall",
          id: "same",
          name: "bash",
          arguments: { command: "pictx" },
        },
      ],
    });
  } else {
    sm.appendMessage(a);
  }
  if (which !== "absent") {
    sm.appendMessage({
      ...b,
      isError: which === "failed",
      details: which === "private" ? { piHandShow: 1 } : undefined,
    });
  }
  if (which === "multiple") {
    sm.appendMessage(output("other"));
  }
  if (which === "repeated") {
    sm.appendMessage(b);
  }
  sm.appendMessage(response(960));
  return JSON.stringify(
    read(sm, {
      ...allow,
      visible: () => !["filtered", "hidden", "denied"].includes(which),
    }),
  );
}
test("otherwise identical unavailable previews have byte-identical transport", () => {
  const baseline = variant("absent");
  expect(baseline).not.toContain("PRIVATE");
  for (const name of [
    "denied",
    "hidden",
    "filtered",
    "multiple",
    "repeated",
    "duplicate",
    "failed",
    "helper",
    "private",
  ]) {
    expect(variant(name)).toBe(baseline);
  }
  expect(variant("allowed")).not.toBe(baseline);
  expect(variant("mixed")).toBe(variant("allowed"));
});
test("a second distant call with the same ID prevents both previews", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  for (let i = 0; i < 2; i++) {
    command(sm, "same");
    sm.appendMessage(response(60));
  }
  expect(read(sm).samples.every((p) => p.link === null)).toBe(true);
});
test("no comparison or link across a native removal or a denied measurement between pair and response", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  command(sm, "first");
  const removed = sm.appendMessage(response(40));
  sm.appendMessage(response(60));
  const denied = read(sm, { ...allow, permits: (id) => id !== removed });
  expect(required(denied.samples.at(-1))).toMatchObject({
    link: null,
    change: null,
  });
  sm.appendContextEdit(removed, null);
  expect(read(sm)).toEqual(denied);
});

test("native suppression or replacement, a provider switch and a checkpoint inside the call interval cannot yield a preview", () => {
  for (const mode of [
    "suppressed",
    "replacement",
    "checkpoint",
    "provider",
    "denied",
  ]) {
    const sm = SessionManager.inMemory();
    const first = sm.appendMessage(user);
    const { receipt } = command(sm, "pair");
    if (mode === "checkpoint") {
      sm.appendCompaction("PRIVATE", first, 100);
    }
    if (mode === "suppressed") {
      sm.appendContextEdit(receipt, null);
    }
    if (mode === "replacement") {
      sm.appendContextEdit(receipt, { content: "OTHER" });
    }
    const m = response(960);
    sm.appendMessage(mode === "provider" ? { ...m, provider: "different" } : m);
    const samples = read(sm, {
      ...allow,
      permits: (id) => mode !== "denied" || id !== receipt,
    }).samples;
    expect(samples.at(-1)).toMatchObject({
      input: 1000,
      change: null,
      link: null,
    });
  }
});
test("old missing usage and missing model identity are not comparison anchors", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(response(60));
  const old = response(20);
  Reflect.deleteProperty(old, "usage");
  sm.appendMessage(old);
  sm.appendMessage(response(80));
  sm.appendMessage({ ...response(90), model: "" });
  sm.appendMessage(response(50));
  const { samples } = read(sm);
  expect(samples.map((p) => p.input)).toEqual([100, null, 120, 130, 90]);
  expect(samples.every((p) => p.change === null)).toBe(true);
});

test("a denied checkpoint cannot disclose a mark or authorize comparison", () => {
  const sm = SessionManager.inMemory();
  const first = sm.appendMessage(user);
  command(sm, "held");
  const cp = sm.appendCompaction("private", first, 80);
  sm.appendMessage(response(60));
  const current = read(sm, { ...allow, permits: (id) => id !== cp });
  expect(current.samples[1]).toEqual({
    input: 100,
    change: null,
    link: null,
    checkpoint: false,
    edit: false,
  });
});
function serialized(mode: string) {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  const first = command(sm, "anchor");
  sm.appendMessage(response(50));
  sm.appendMessage(user);
  const second = sm.appendMessage(invocation("probe"));
  if (mode !== "absent") {
    sm.appendMessage(output("probe"));
  }
  if (mode === "multiple") {
    sm.appendMessage(output("second"));
  }
  if (mode === "duplicate") {
    sm.appendMessage(output("probe"));
  }
  sm.appendMessage(response(60));
  sm.appendMessage(user);
  const target = mode === "omitted" ? second : first.source;
  const pair = required(readView(sm).pairs.get(target));
  sm.appendCustomEntry(kind, {
    v: 1,
    id: target,
    digest: pair.digest,
    action: "exclude",
  });
  const data = read(sm, {
    ...allow,
    visible: (id) =>
      id === second && !["denied", "filtered", "hidden"].includes(mode),
  });
  expect(data.pending.edit).toBe(true);
  return JSON.stringify(data);
}
test("same authorized pending decision scope: absent, omitted, denied, duplicate and ambiguous serialize equally", () => {
  const empty = serialized("absent");
  for (const variant of [
    "omitted",
    "denied",
    "filtered",
    "hidden",
    "multiple",
    "duplicate",
  ]) {
    expect(serialized(variant)).toBe(empty);
  }
  expect(serialized("permitted")).not.toBe(empty);
});
test("a protected pair needs a verifiable current turn, not just adjacent records", () => {
  for (const mode of ["missing", "denied", "checkpoint", "native"]) {
    const sm = SessionManager.inMemory();
    const start = mode === "missing" ? undefined : sm.appendMessage(user);
    if (mode === "checkpoint") {
      sm.appendCompaction("BOUNDARY", required(start), 100);
    }
    command(sm, "call");
    sm.appendMessage(response(960));
    if (mode === "native") {
      sm.appendContextEdit(required(start), null);
    }
    const series = read(sm, {
      ...allow,
      permits: (id) => mode !== "denied" || id !== start,
    });
    expect(series.samples.at(-1)?.link).toBeNull();
  }
});

test("plain bookkeeping must project no messages, otherwise refuse the series", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(response(10));
  const id = sm.appendCustomEntry("state", { opaque: true });
  sm.appendMessage(response(20));
  const projection = sm.buildSessionProjection();
  const record = required(
    projection.entries.find((e) => e.sourceEntry.id === id),
  );
  expect(record.messages).toEqual([]);
  expect(read(sm).samples[1]?.change).toBe(10);
  sm.buildSessionProjection = () => ({
    ...projection,
    entries: projection.entries.map((e) =>
      e === record ? { ...e, messages: [user] } : e,
    ),
  });
  expect(retainedSeries(sm, allow)).toBeUndefined();
});
