import { expect, spyOn, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { activity, activityClock, wordmark } from "../tui/activity.ts";

const usage = { fresh: 30, cached: 70, written: 0, output: 32 };
const empty = { fresh: 0, cached: 0, written: 0, output: 0 };
test("activity stays aligned and motion can be disabled", () => {
  for (const phase of [
    "Thinking",
    "Running",
    "Writing",
    "Compacting",
    "Retrying 1/3",
  ]) {
    const frame = (time: number, animate: boolean) =>
      activity(phase, time, usage, 80, animate, false);
    expect(frame(0, true)).not.toBe(frame(0.7, true));
    expect(plain(frame(0, true)).slice(1)).toBe(
      plain(frame(0.7, true)).slice(1),
    );
    if (phase === "Running") {
      expect(plain(frame(0, true))[0]).not.toBe(plain(frame(0.7, true))[0]);
    }
    expect(frame(0, false)).toBe(frame(0.7, false));
    expect(activity(phase, 0, usage, 80, false, true)).toBe(
      `● ${phase}…  0s · turn ↑ 30 fresh · cached 70 · ↓ 32 · esc to interrupt`,
    );
    for (const width of [6, 16, 24, 36, 54]) {
      expect(
        visibleWidth(activity(phase, 61, usage, width)),
      ).toBeLessThanOrEqual(width);
    }
  }
  expect(plain(activity("Running", 61, empty, 80, false))).toBe(
    "● Running…  1m 01s · esc to interrupt",
  );
});

test("the tangerine activity pulse stays within truecolor range", () => {
  expect(activity("Running", 0, empty, 80, true, false)).toContain(
    "38;2;255;149;0m⠋",
  );
  expect(activity("Running", 1, empty, 80, true, false)).toContain(
    "38;2;255;191;42m⠋",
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

test("turn totals keep cache hits and writes separate even with no fresh input", () => {
  const line = (tokens: typeof usage, width = 120) =>
    activity("Running", 127, tokens, width, false, true);
  expect(
    line({ fresh: 4200, cached: 712_482, written: 0, output: 624 }),
  ).toContain("turn ↑ 4.2k fresh · cached 712.5k · ↓ 624");
  expect(line({ ...usage, fresh: 0, written: 1_200_000 })).toContain(
    "↑ 0 fresh · cached 70 · written 1.2M · ↓ 32",
  );
  expect(line({ ...usage, cached: 0 })).not.toContain("cached");
  expect(line(usage, 62)).toEndWith("↓ 32 · esc");
  expect(
    line({ fresh: 4200, cached: 712_482, written: 1500, output: 624 }, 79),
  ).toContain("fresh cached 712.5k write 1.5k ↓ 624");
  expect(line(usage, 41)).not.toContain("turn");
});

test("the header and activity line survive a missing drawing module", async () => {
  const blood = await import("../tui/blood.ts");
  const failing = spyOn(blood, "hand").mockImplementation(() => {
    throw Error("no module");
  });
  try {
    expect(wordmark(1, true, false)).toBe("π   pi-hand");
    expect(plain(activity("Running", 3, empty, 80, true, false))).toBe(
      "● Running…  3s · esc to interrupt",
    );
  } finally {
    failing.mockRestore();
  }
});
