import { required } from "./required.ts";
import { decodeEdit } from "../src/client-channel.ts";
import { expect, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { duration, editFrame, editLine, editStage } from "../tui/edit-stage.ts";
import { motion } from "../tui/activity.ts";
const edit = {
  actor: "model",
  before: 72_000,
  after: 39_000,
  window: 100_000,
} as const;

test("edit animation has a bounded, static final line and a real impact transition", () => {
  expect(decodeEdit(JSON.stringify(edit))).toEqual(edit);
  for (const data of [
    "bad",
    "{}",
    JSON.stringify({ ...edit, window: 0 }),
    JSON.stringify({ ...edit, before: -1 }),
  ]) {
    expect(decodeEdit(data)).toBeUndefined();
  }
  for (const width of [12, 26, 32, 80, 143]) {
    for (const t of [0, 0.5, 2.7, 3.6, 3.8, 4.2, 6.8, 7.1, duration]) {
      const rows = editFrame(edit, t, width);
      expect(rows.every((r) => visibleWidth(r) <= width)).toBe(true);
      if (!motion) {
        expect(rows).toEqual([editLine(edit, width)]);
      }
    }
  }
  if (!motion) {
    return;
  }
  const at = (t: number) => editFrame(edit, t, 80).map(plain);
  expect(at(0.5)[1]).toContain("editing its own context");
  expect(at(0.5)[2]).toContain("72%");
  expect(at(3.8)[2]).toContain("39%");
  expect(at(4.1)[0]).toContain("·");
  expect(at(6)[1]).toEqual(at(duration)[0]);
  expect(required(at(7.1)[2]).indexOf("context")).toBeGreaterThan(
    required(at(0.5)[2]).indexOf("context"),
  );
});

test("no clock for small, static or finished edits", async () => {
  let ticks = 0;
  const stage = editStage(() => ticks++);
  try {
    stage.play({ ...edit, after: 72_001 }, 80, 24);
    expect(stage.showing()).toBe(false);
    stage.play(edit, 36, 9);
    expect(stage.showing()).toBe(false);
    stage.play(edit, 80, 24);
    expect(stage.showing()).toBe(motion);
    const small = { ...edit, after: 71_999 };
    stage.play(small, 80, 24);
    expect(stage.showing(edit)).toBe(motion);
    expect(stage.showing(small)).toBe(false);
  } finally {
    stage.finish();
  }
  await Bun.sleep(100);
  expect(ticks).toBe(0);
});
