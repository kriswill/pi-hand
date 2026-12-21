import { expect, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { annotate, annotation } from "../dev/bubble.ts";
import { required } from "./required.ts";

test("presentation notes honor explicit corners and keep wide targets intact", () => {
  for (const at of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
    const rows = Array<string>(14).fill(" ".repeat(80));
    rows[7] = "界面  Working heat";
    expect(
      annotate(
        rows,
        80,
        annotation({ text: "Check this", at, target: "Working heat" }),
      ),
    ).toBeUndefined();
    expect(plain(required(rows[7])).trimEnd()).toBe("界面  Working heat");
    const border = plain(required(rows[at.startsWith("top") ? 1 : 10]));
    expect(border.indexOf("╭─ Note")).toBe(at.endsWith("left") ? 1 : 61);
  }
});
test("notes prefer blank space, avoid the target and fall back outside short previews", () => {
  const rows = Array<string>(14).fill("x".repeat(80));
  rows.fill(" ".repeat(80), 6, 9);
  rows[1] = "Selected";
  const note = annotation({ text: "Here", target: "Selected", at: "top-left" });
  expect(annotate(rows, 80, note)).toBeUndefined();
  expect(plain(required(rows[1])).trimEnd()).toBe("Selected");
  expect(plain(required(rows[7]))).toContain("Here");
  const short = ["one", "Selected", "three"];
  expect(annotate(short, 20, note)).toBe("Here");
  expect(short.map((line) => plain(line).trimEnd())).toEqual([
    "one",
    "Selected",
    "three",
  ]);
  expect(annotate(["one"], 20, note)).toContain("Resize");
});
test("bubble wraps by cells and refuses control sequences and bad placements", () => {
  const rows = Array<string>(14).fill(" ".repeat(22));
  expect(
    annotate(rows, 22, annotation({ text: "界面 ".repeat(12) })),
  ).toBeUndefined();
  expect(rows.every((row) => visibleWidth(row) === 22)).toBe(true);
  for (const text of ["", "x".repeat(141), "x\n", "\u001b[2J", "\u202eabc"]) {
    expect(() => annotation({ text })).toThrow();
  }
  expect(() => annotation({ text: "Hey", at: "middle" })).toThrow();
});
