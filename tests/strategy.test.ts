import { expect, test } from "bun:test";
import {
  inventoryNote,
  reminder,
  reviewGate,
} from "../src/context/strategy.ts";

const pair = (digest: string, bytes = 16_384) => ({
  id: digest,
  digest,
  bytes,
});
const unused = (): never => {
  throw new Error("unexpected inventory scan");
};

test("size-aware: single result floor, cohort deduplication and hard limit", () => {
  const gate = reviewGate();
  const sample = (...results: Array<ReturnType<typeof pair>>) =>
    gate("size-aware", 90, 100, () => results);
  expect(sample(pair("a", 16_383), pair("b", 16_383))).toBe("");
  expect(sample(pair("a"), pair("b"))).toBe(reminder);
  expect(sample(pair("b"))).toBe("");
  expect(sample()).toBe("");
  expect(sample(pair("a"))).toBe("");
  expect(sample(pair("a"), pair("c"))).toBe(reminder);
  expect(gate("size-aware", 1, 100, unused)).toBe("");
});

test("adaptive: reserve pressure slot and do not backfill after pressure", () => {
  const large = () => [pair("x")];
  const first = reviewGate();
  expect(first("adaptive", 60, 100, unused)).toBe("");
  expect(first("adaptive", 59, 100, large)).toBe(reminder);
  expect(first("adaptive", 20, 100, unused)).toBe("");
  expect(first("adaptive", 70, 100, () => [pair("tiny", 4095)])).toBe("");
  expect(first("adaptive", 70, 100, () => [pair("small", 4096)])).toBe(
    reminder,
  );
  expect(first("adaptive", 80, 100, unused)).toBe("");
  const high = reviewGate();
  expect(high("adaptive", 70, 100, large)).toBe(reminder);
  expect(high("adaptive", 10, 100, unused)).toBe("");
  expect(high("adaptive", 70, 100, large)).toBe(reminder);
});

test("actionable counts all candidates, breaks ties newest first and bounds untrusted IDs", () => {
  const gate = reviewGate();
  const list = () => [pair("one"), pair("two", 5), pair("three")];
  const expected =
    "3 eligible Bash, 32773 B; largest 16384 B: pictx inspect three";
  expect(gate("actionable", 10, 100, list)).toBe(expected);
  expect(gate("actionable", 20, 100, unused)).toBe("");
  expect(gate("actionable", 70, 100, list)).toBe(expected);
  expect(gate("actionable", 80, 100, unused)).toBe("");
  for (const id of ["x".repeat(64), "id;bad", "a\nb"]) {
    expect(inventoryNote([pair(id)])).toBe(
      "1 eligible Bash, 16384 B; pictx list largest",
    );
  }
});
