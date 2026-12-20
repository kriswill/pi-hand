import { expect, test } from "bun:test";
import { finding } from "../src/context/focus.ts";

test("focus accepts a bounded, exact quote; it cannot establish truth of the answer", () => {
  const source = "width: 31 vs 32\nsecond line";
  const good = { finding: "Check the width", quote: "31 vs 32" };
  expect(finding(JSON.stringify(good), source)).toContain(
    "Untrusted focus result",
  );
  expect(
    finding(JSON.stringify({ ...good, finding: "🌕".repeat(240) }), source),
  ).toContain("31 vs 32");
  for (const invalid of [
    null,
    [],
    {},
    { ...good, extra: "anything" },
    { ...good, quote: "  " },
    { ...good, quote: "unexpected" },
    { ...good, quote: "31 vs 32\nsecond line" },
    { ...good, finding: "\u202efake" },
    { ...good, finding: "🌕".repeat(241) },
    { ...good, finding: 42 },
  ]) {
    expect(finding(JSON.stringify(invalid), source)).toBeUndefined();
  }
  expect(finding(JSON.stringify(good) + " junk", source)).toBeUndefined();
  expect(
    finding(" ".repeat(4096) + JSON.stringify(good), source),
  ).toBeUndefined();
});
