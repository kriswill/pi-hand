import { expect, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { activity, activityClock, wordmark } from "../tui/activity.ts";

test("phase color changes without moving text, and motion can be disabled", () => {
  for (const phase of [
    "Thinking",
    "Running",
    "Writing",
    "Compacting",
    "Retrying 1/3",
  ]) {
    const frame = (time: number, animate: boolean) =>
      activity(phase, time, 32, 80, animate, false);
    expect(frame(0, true)).not.toBe(frame(0.7, true));
    expect(plain(frame(0, true))).toBe(plain(frame(0.7, true)));
    expect(frame(0, false)).toBe(frame(0.7, false));
    expect(activity(phase, 0, 32, 80, false, true)).toBe(
      `● ${phase}…  0s · ↓ 32 tokens · esc to interrupt`,
    );
    for (const width of [6, 16, 24, 36, 54]) {
      expect(
        visibleWidth(activity(phase, 61, 9999, width)),
      ).toBeLessThanOrEqual(width);
    }
  }
  expect(plain(activity("Running", 61, 0, 80))).toBe(
    "● Running…  1m 01s · esc to interrupt",
  );
});

test("the tangerine activity pulse stays within truecolor range", () => {
  expect(activity("Running", 0, 0, 80, true, false)).toContain(
    "38;2;255;149;0m●",
  );
  expect(activity("Running", 1, 0, 80, true, false)).toContain(
    "38;2;255;191;42m●",
  );
});

test("idle and stopped activity clocks do not repaint", async () => {
  let frames = 0;
  const active = activityClock(() => frames++, true);
  await Bun.sleep(130);
  expect(frames).toBe(0);
  try {
    active(true);
    active(true);
    await Bun.sleep(235);
    expect(frames).toBeGreaterThan(0);
  } finally {
    active(false);
  }
  const stopped = frames;
  await Bun.sleep(150);
  expect(frames).toBe(stopped);
});

test("wordmark keeps its spacing and gradient, sweeping only while active", () => {
  const idle = wordmark(undefined, true, false);
  const active = wordmark(1.5, true, false);
  expect(idle).toContain("38;2;255;255;255mπ");
  expect(idle).toContain("38;2;255;149;0md");
  expect(plain(idle)).toBe("π   pi-hand");
  expect(plain(active)).toBe(plain(idle));
  expect(visibleWidth(active)).toBe(11);
  expect(active).not.toBe(idle);
  expect(active).toBe(wordmark(4.5, true, false));
  expect(wordmark(1.5, false, false)).toBe(idle);
  expect(wordmark(1.5, true, true)).toBe("π   pi-hand");
});
