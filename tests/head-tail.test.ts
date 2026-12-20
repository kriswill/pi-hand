import { expect, test } from "bun:test";
import { headTail } from "../src/head-tail.ts";

const marker = "\n[… omitted …]\n";

test("leaves short and exact-budget text intact, including astral characters", () => {
  expect(headTail("", 0)).toBe("");
  expect(headTail("short\n")).toBe("short\n");
  expect(headTail("🐈猫", 2)).toBe("🐈猫");
  expect(headTail("x".repeat(40_000))).toHaveLength(40_000);
});

test("one point over budget includes the entire marker and favors the head on ties", () => {
  const budget = marker.length + 5;
  expect(headTail(`abc${"x".repeat(marker.length + 1)}yz`, budget)).toBe(
    `abc${marker}yz`,
  );
});

test("bounds a long single line without splitting surrogate pairs at either edge", () => {
  const result = headTail(`START${"🐈".repeat(1_000_000)}END`);
  expect(Array.from(result)).toHaveLength(40_000);
  expect(result.startsWith("START🐈")).toBe(true);
  expect(result.endsWith("🐈END")).toBe(true);
  expect(result).toContain(`🐈${marker}🐈`);
  expect(result).not.toMatch(/[\uD800-\uDFFF]/u);
});

test("tiny budgets use an ellipsis and never exceed the allowance", () => {
  const input = `🐈${"中".repeat(30)}🦮`;
  expect([0, 1, 2, 3].map((n) => headTail(input, n))).toEqual([
    "",
    "…",
    "🐈…",
    "🐈…🦮",
  ]);
  for (let n = 4; n <= marker.length + 2; n++) {
    expect(Array.from(headTail(input, n))).toHaveLength(n);
  }
  expect(headTail(input, marker.length + 2)).toBe(`🐈${marker}🦮`);
});

test("rejects invalid budgets", () => {
  for (const n of [-1, 0.5, Number.NaN, Infinity]) {
    expect(() => headTail("x", n)).toThrow(RangeError);
  }
});
