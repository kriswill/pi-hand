import { test, expect } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { monochrome } from "../tui/activity.ts";
import { pressureNotice, pressureWatch } from "../tui/pressure.ts";

test("warn once per high-pressure interval using only a fresh settlement", () => {
  const watch = pressureWatch();
  const sample = (value: number | null) => {
    watch.settle("a", "s");
    watch.link("a", "s", "t");
    return watch.sample("a", "t", value);
  };
  expect(watch.sample("a", "t", 99)).toBe(false);
  watch.settle("a", "s");
  watch.link("a", "other", "t");
  expect(watch.sample("a", "t", 99)).toBe(false);
  watch.link("a", "s", "t");
  expect(watch.sample("b", "t", 99)).toBe(false);
  watch.settle("a", "s");
  watch.link("a", "s", "t");
  watch.cancel();
  expect(watch.sample("a", "t", 99)).toBe(false);
  expect(
    [null, Number.NaN, 84.99, 85, 99, null, 75, 90, 74, 86].map(sample),
  ).toEqual([
    false,
    false,
    false,
    true,
    false,
    false,
    false,
    false,
    false,
    true,
  ]);
  watch.reset();
  expect(sample(90)).toBe(true);
});

test("notice wraps after a blank row, never implies the model sees usage", () => {
  for (const width of [12, 32, 80, 120]) {
    const rows = pressureNotice(85.9, true).render(width);
    expect(rows[0]).toBe("");
    expect(rows.every((line) => visibleWidth(line) <= width)).toBe(true);
    expect(rows.map(plain).join(" ").trim().replaceAll(/\s+/g, " ")).toBe(
      "The context is 86% full. Use /context to review your largest Bash results.",
    );
    expect(rows.join("").includes("242;184;75")).toBe(!monochrome);
  }
  expect(pressureNotice(90, false).render(100).join("")).toContain("/status");
});
