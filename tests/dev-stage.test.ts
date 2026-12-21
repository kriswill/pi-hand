import { expect, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { annotation } from "../dev/bubble.ts";
import { stage } from "../dev/stage.ts";
import { required } from "./required.ts";

const rows = Array<string>(36).fill("│" + " ".repeat(106) + "│");
rows[0] = "╭" + "─".repeat(106) + "╮";
rows[29] = "│ 394 cells".padEnd(107) + "│";
const footer = "  parent · high   ? for shortcuts     context ━━━── 60%";
const label = "394 cells";
const note = annotation({
  text: "All 394 entries still fit on the left. The map now uses 36 columns instead of 59.",
  target: label,
});

test("the host stage hides all parent rows and centers a fixed guest with and without captions", () => {
  const initial = stage({ label, rows }, 140, 44, footer).rows.map(plain);
  const shown = stage({ label, rows, note }, 140, 44, footer).rows.map(plain);
  expect(shown).toHaveLength(44);
  expect(shown.every((row) => visibleWidth(row) === 140)).toBe(true);
  expect(required(shown[2]).indexOf("╭")).toBe(16);
  expect(required(shown[2]).indexOf("╮")).toBe(123);
  expect(shown.slice(2, 38)).toEqual(initial.slice(2, 38));
  expect(shown[41]).toContain("▌ " + note.text);
  expect(shown[40]).toContain("Esc Hide");
  expect(shown[42]).toBe("─".repeat(140));
  expect(shown[43]?.trimEnd()).toBe(footer);
});

test("positioned bubbles stay inside guest borders, not the host margins", () => {
  const bubble = annotation({
    text: "Look here",
    target: label,
    at: "top-right",
  });
  const shown = stage({ label, rows, note: bubble }, 140, 44, footer).rows.map(
    plain,
  );
  const top = required(shown.find((row) => row.includes("╭─ Note")));
  expect(top.indexOf("╮")).toBe(122);
  expect(top[123]).toBe("│");
  expect(shown.join("\n")).toContain("394 cells");
});

test("resizes keep a full host frame without dropping the last guest row when it fits", () => {
  for (const [w, h] of [
    [108, 40],
    [90, 20],
    [34, 14],
    [12, 2],
    [146, 44],
  ] as const) {
    const shown = stage({ label, rows, note }, w, h, footer).rows.map(plain);
    expect(shown).toHaveLength(h);
    expect(shown.every((row) => visibleWidth(row) === w)).toBe(true);
    if (w === 108) {
      expect(shown.at(-5)).toBe(required(rows.at(-1)));
      expect(shown.at(-3)).toContain("▌ All 394");
    }
    if (w === 90) {
      expect(shown.join("\n")).toContain("Resize");
    }
  }
});

test("capture contains only presentation rows and an untouched question, never typed feedback", async () => {
  const { PresentationFrames } = await import("../dev/capture.ts");
  const { Feedback } = await import("../tui/feedback.ts");
  const { question } = await import("../src/question.ts");
  const frames = new PresentationFrames();
  const form = new Feedback(
    question({ text: "What should change?" }),
    () => {},
  );
  const frame = { label, rows, note };
  frames.render(frame, 140, 44, footer, form);
  form.key("UNSENT_FEEDBACK", 140, 44);
  const shown = frames.render(frame, 140, 44, footer, form);
  expect(shown.rows.join("")).toContain("UNSENT_FEEDBACK");
  expect(frames.read("presentation")).toBeUndefined();
  frames.render(frame, 140, 44, footer);
  const blank = required(frames.read("question"));
  expect(blank).toContain("What should change?");
  expect(blank).not.toContain("UNSENT_FEEDBACK");
  const current = required(frames.read("presentation"));
  expect(current).toContain(note.text);
  expect(current).toContain(footer);
  expect(current).not.toContain("UNSENT_FEEDBACK");
  frames.clear();
  expect(frames.read("question")).toBeUndefined();
  expect(frames.read("presentation")).toBeUndefined();
});

test("portrait captures preserve the landscape cell budgets", async () => {
  const { fitsCapture, guestHeight } = await import("../dev/geometry.ts");
  expect(guestHeight(108)).toBeGreaterThanOrEqual(121);
  expect(guestHeight(200)).toBe(70);
  expect(fitsCapture(108, 125)).toBe(true);
  expect(fitsCapture(240, 100)).toBe(true);
  expect(fitsCapture(240, 101)).toBe(false);
  expect(fitsCapture(108, 201)).toBe(false);
});

test("notes cannot point to a clipped row or occupy invisible space", () => {
  for (const at of ["auto", "bottom-right"]) {
    const hidden = annotation({ text: "Look here", target: label, at });
    const result = stage({ label, rows, note: hidden }, 108, 20, footer)
      .rows.map(plain)
      .join("\n");
    expect(result).toContain("Resize to see 394 cells");
    expect(result).not.toContain("╭─ Note");
  }
});
test("saved question frames always use the original selection", async () => {
  const { PresentationFrames } = await import("../dev/capture.ts");
  const { Feedback } = await import("../tui/feedback.ts");
  const forms = new PresentationFrames();
  const form = new Feedback(
    { text: "Pick one", choices: ["First", "Second"] },
    () => {},
  );
  const frame = { label, rows };
  forms.render(frame, 140, 44, footer, form);
  const before = forms.read("question");
  form.key("2", 140, 44);
  expect(
    forms.render(frame, 140, 44, footer, form).rows.map(plain).join(""),
  ).toContain("› 2. Second");
  expect(before).toBeDefined();
  expect(forms.read("question")).toBe(before);
});

test("caption growth and shorter hints reserve a consistent final viewport", () => {
  for (const [height, length, index, at] of [
    [12, 24, 4, "bottom-right"],
    [13, 9, 8, "auto"],
  ] as const) {
    const source = Array<string>(length).fill(" ".repeat(34));
    source[index] = "TARGET";
    const message = annotation({
      text: "abcdefghij ".repeat(12),
      target: "TARGET",
      at,
    });
    const result = stage(
      { label: "Preview", rows: source, note: message },
      34,
      height,
      footer,
    );
    const shown = result.rows.map(plain);
    expect(shown).toHaveLength(height);
    expect(result.room).toBeLessThanOrEqual(index);
    expect(shown.join("\n")).toContain("Resize to see TARGET");
    expect(shown.join("\n")).toContain("LIVE · Resize");
    expect(shown.slice(0, result.room).join("")).not.toContain("TARGET");
  }
});
