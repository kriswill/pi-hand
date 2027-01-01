import { SessionManager } from "@earendil-works/pi-coding-agent";
import { imageTarget } from "../src/context/image-edit.ts";
import { user } from "./context-fixture.ts";
import { expect, test } from "bun:test";
import {
  kind,
  resetDecision,
  readView,
  projectedRows,
} from "../src/context/projection.ts";
import {
  allow,
  command,
  complete,
  invocation,
  output,
  read,
  response,
} from "./retained-fixture.ts";
import { required } from "./required.ts";
import { retainedSeries } from "../src/context/retained-series.ts";

test("omit/restore/summary/reset leave recorded readings in place, with ordered events not inferred from the final state", () => {
  const { sm, one } = complete();
  const before = read(sm);
  expect(before.samples.map((s) => s.link)).toEqual([null, 2]);
  const edit = (action: string) =>
    sm.appendCustomEntry(kind, {
      v: 1,
      ...one,
      action,
      ...(action === "summary" ? { text: "PRIVATE_SUMMARY" } : null),
    });
  edit("exclude");
  const omitted = read(sm);
  const view = readView(sm);
  expect(
    projectedRows(
      view,
      view.rows.map((r) => r.message),
    ).some((r) => r.id === one.id),
  ).toBe(false);
  expect(omitted.samples.map((s) => s.input)).toEqual([100, 1000]);
  expect(omitted.samples[1]).toMatchObject({ link: null, change: 900 });
  expect(omitted.pending.edit).toBe(true);
  sm.appendMessage(response(50));
  edit("restore");
  expect(read(sm).samples.slice(0, 2)).toEqual(before.samples);
  sm.appendMessage(response(40));
  edit("summary");
  expect(read(sm).samples.slice(0, 2)).toEqual(before.samples);
  sm.appendMessage(response(40));
  sm.appendCustomEntry(kind, resetDecision);
  expect(read(sm).pending.edit).toBe(true);
  sm.appendMessage(response(60));
  const final = read(sm);
  expect(final.samples.slice(2).map((s) => [s.edit, s.change])).toEqual([
    [true, -910],
    [true, -10],
    [true, 0],
    [true, 20],
  ]);
  expect(final.pending.edit).toBe(false);
  expect(JSON.stringify(final)).not.toContain("PRIVATE");
});
test("an omitted link has exactly the same serialization as a filtered one under the same pending edit flag", () => {
  const { sm, one } = complete();
  sm.appendCustomEntry(kind, {
    v: 1,
    ...one,
    action: "summary",
    text: "PRIVATE",
  });
  const filtered = read(sm, { ...allow, visible: () => false });
  sm.appendCustomEntry(kind, { v: 1, ...one, action: "exclude" });
  expect(JSON.stringify(read(sm))).toBe(JSON.stringify(filtered));
});
test("an edit of the output before marks the next reading, also in a turn that is not over", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  const { source: id } = command(sm, "first");
  sm.appendMessage(invocation("second"));
  const { digest } = required(readView(sm).open.get(id));
  const edit = { v: 1, id, digest, action: "exclude", output: true };
  sm.appendCustomEntry(kind, edit);
  sm.appendMessage(output("second"));
  sm.appendMessage(response(50));
  expect(read(sm).samples.map((s) => s.edit)).toEqual([false, false, true]);
  sm.appendCustomEntry(kind, { v: 1, id, digest, action: "restore" });
  expect(read(sm).pending.edit).toBe(true);
  // What comes later is still verified, and the edit stays one of the output alone.
  sm.appendCustomEntry(kind, edit);
  sm.appendMessage(user);
  sm.appendMessage(response(40));
  expect(read(sm).samples.at(-1)?.edit).toBe(true);
  const view = readView(sm);
  const rows = projectedRows(
    view,
    view.rows.map((r) => r.message),
  );
  expect(rows.map((r) => r.id)).toContain(id);
});
test("only an edit that says so can reach into the latest turn", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  const { source: id } = command(sm, "first");
  const { digest } = required(readView(sm).open.get(id));
  sm.appendCustomEntry(kind, { v: 1, id, digest, action: "exclude" });
  expect(() => readView(sm)).toThrow("invalid or stale context decision");
  expect(sm.getBranch()).toHaveLength(4);
});
test("batch and its verified inverse mark both boundaries; no indication for native retry cleanup", () => {
  const { sm, targets, one } = complete(2);
  const initial = read(sm);
  sm.appendCustomEntry(kind, {
    v: 2,
    origin: "model",
    authorization: "confirmed",
    targets,
    action: "exclude",
  });
  expect(read(sm).samples.every((s) => s.link === null)).toBe(true);
  sm.appendMessage(response(70));
  sm.appendCustomEntry(kind, required(readView(sm).groups.get(one.id)));
  sm.appendMessage(response(80));
  const failed = sm.appendMessage({
    ...response(999_000),
    stopReason: "error",
  });
  sm.appendContextEdit(failed, null);
  sm.appendMessage(response(90));
  const series = read(sm);
  expect(series.samples.slice(0, 3)).toEqual(initial.samples);
  expect(
    series.samples.slice(3).map((s) => [s.edit, s.input, s.change]),
  ).toEqual([
    [true, 110, -890],
    [true, 120, 10],
    [false, 130, null],
  ]);
});
test("no event for unauthorized decisions, stale restored records, spurious restore or invalid group", () => {
  const { sm, one } = complete();
  const exclude = { v: 1, ...one, action: "exclude" };
  const decision = sm.appendCustomEntry(kind, exclude);
  expect(
    read(sm, { ...allow, permits: (id) => id !== decision }).pending.edit,
  ).toBe(false);
  expect(
    read(sm, { ...allow, permits: (id) => id !== one.id }).pending.edit,
  ).toBe(false);
  sm.appendCustomEntry(kind, resetDecision);
  sm.appendMessage(response(60));
  sm.appendCustomEntry(kind, { ...exclude, action: "restore" });
  expect(read(sm).pending.edit).toBe(false);
  sm.appendCustomEntry(kind, resetDecision);
  sm.appendMessage(response(60));
  sm.appendCustomEntry(kind, { ...exclude, digest: "a".repeat(64) });
  expect(retainedSeries(sm, allow)).toBeUndefined();
  sm.appendCustomEntry(kind, resetDecision);
  sm.appendMessage(response(60));
  expect(read(sm).samples.at(-1)?.edit).toBe(false);
  sm.appendCustomEntry(kind, {
    v: 2,
    origin: "model",
    authorization: "confirmed",
    targets: [one, one],
    action: "exclude",
  });
  expect(retainedSeries(sm, allow)).toBeUndefined();
});

test("reset after restore is still recorded: it retires undo history", () => {
  const { sm, one } = complete();
  for (const action of ["exclude", "restore"]) {
    sm.appendCustomEntry(kind, { v: 1, ...one, action });
    sm.appendMessage(response(60));
  }
  expect(readView(sm).active.size).toBe(0);
  sm.appendCustomEntry(kind, resetDecision);
  expect(read(sm).pending.edit).toBe(true);
});
test("verified image decisions do not poison later marks or expose image data", () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage({
    ...user,
    content: [{ type: "image", mimeType: "image/png", data: "U1lOVEhFVElD" }],
  });
  sm.appendMessage(response(60));
  sm.appendMessage(user);
  const target = required(imageTarget(required(readView(sm).rows[0]), 0, true));
  sm.appendCustomEntry(kind, target);
  sm.appendMessage(response(60));
  sm.appendCustomEntry(kind, { ...target, omit: false });
  const series = read(sm);
  expect(series.samples.at(-1)?.edit).toBe(true);
  expect(series.pending.edit).toBe(true);
  expect(JSON.stringify(series)).not.toContain("U1lOVEhFVElD");
});
