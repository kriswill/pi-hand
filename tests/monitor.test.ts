import { expect, test } from "bun:test";
import { pressureGate } from "../src/context/monitor.ts";

test("pressure transitions rearm independently and skip duplicate crossings", () => {
  const gate = pressureGate();
  expect(
    [69, 70, 71, 85, 86, Number.NaN, 75, 85, 74, 85, 60, 70, 59, 70].map(gate),
  ).toEqual([
    "",
    "REVIEW",
    "",
    "HIGH",
    "",
    "",
    "",
    "",
    "",
    "HIGH",
    "",
    "",
    "",
    "REVIEW",
  ]);
  const jump = pressureGate();
  expect([90, 80, 71, 58, 70].map(jump)).toEqual([
    "HIGH",
    "",
    "",
    "",
    "REVIEW",
  ]);
});
