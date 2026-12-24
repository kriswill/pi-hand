import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { hooks } from "./pi-hooks.ts";
import { expect, test } from "bun:test";
import { snapshot } from "../src/context/picker.ts";
import { setupContext } from "../src/context/commands.ts";
import { editDetail } from "../src/context/impact.ts";
import { kind, readView, projectedRows } from "../src/context/projection.ts";
import type { Decision } from "../src/context/projection.ts";
import {
  assistant,
  call,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { required } from "./required.ts";

function host(
  args: { command: string; description?: string } = { command: "PRIVATE" },
) {
  const manager = state([
    user,
    { ...assistant, content: [{ ...call, arguments: args }] },
    result,
    stop,
    user,
  ]);
  const pair = required(readView(manager).pairs.get("id-1"));
  const base = { v: 1 as const, id: pair.id, digest: pair.digest };
  const save = (decision: Decision) =>
    manager.append({ type: "custom", customType: kind, data: decision });
  const show = (text: string) =>
    editDetail(
      readView(manager),
      pair,
      { ...base, action: "summary", text },
      false,
    );
  const cost = () =>
    required(
      snapshot(context(), readView(manager), "t").entries.find(
        (e) => e.id === pair.id,
      ),
    ).tokens;
  return { manager, pair, base, save, show, cost };
}
for (const prior of ["original", "manual", "author", "origin", "omitted"]) {
  test(`manual comparison from ${prior} measures the projected pair without writing`, () => {
    const { manager, base, save, show, cost } = host({
      command: "PRIVATE\n" + "x".repeat(755),
      description: "Review widths",
    });
    if (prior === "omitted") {
      save({ ...base, action: "exclude" });
    } else if (prior !== "original") {
      save({
        ...base,
        action: "summary",
        text: "OLD_TEXT",
        ...(prior === "origin"
          ? { origin: "model", authorization: "confirmed" }
          : null),
        ...(prior === "author" ? { author: "model" } : null),
      });
    }
    const before = cost(),
      leaf = manager.getLeafId();
    const text = "Measured 57 at width 56.";
    const detail = show(text);
    expect(manager.getLeafId()).toBe(leaf);
    expect(detail).not.toMatch(/PRIVATE|OLD_TEXT|ONE|x{20}/);
    expect(detail).toContain("Description: Review widths");
    const form =
      prior === "original"
        ? "Original"
        : prior === "omitted"
          ? "Omitted"
          : prior === "manual"
            ? "Manual summary"
            : "Model summary";
    expect(detail).toContain(
      `Now: ${form} · call ${prior === "omitted" ? "returns" : "stays"}`,
    );
    save({ ...base, action: "summary", text });
    const after = cost();
    expect(detail).toContain(`~${before} → ~${after} tokens`);
    expect(detail.includes("(larger)")).toBe(
      required(after) > required(before),
    );
    const view = readView(manager);
    const row = required(
      projectedRows(
        view,
        view.rows.map((r) => r.message),
      ).find((r) => r.id === "id-2"),
    );
    const block =
      row.message.role === "toolResult" ? row.message.content[0] : undefined;
    expect(block).toEqual({
      type: "text",
      text: `[Manual summary of Bash output] ${text}`,
    });
    expect(detail).toContain(`[Manual summary of Bash output] ${text}`);
  });
}
test("operator-approved drafts compare the exact model projection without saving", () => {
  const { manager, base, pair, save, cost } = host();
  const draft: Decision = {
    ...base,
    action: "summary",
    author: "model",
    text: "Revised  marker ␠",
  };
  const before = cost();
  const leaf = manager.getLeafId();
  const view = readView(manager);
  const detail = editDetail(view, pair, draft, false);
  expect(manager.getLeafId()).toBe(leaf);
  expect(detail).toContain("Now: Original · call stays.");
  expect(detail).toContain(
    "[Model summary of Bash output] Revised␠␠marker ⟨U+2420⟩",
  );
  expect(detail).not.toMatch(/PRIVATE|ONE|Manual/);
  expect(editDetail(view, pair, draft, true)).toContain("Replace output with:");
  expect(() =>
    editDetail(view, pair, { ...draft, digest: "stale" }, false),
  ).toThrow();
  save(draft);
  expect(detail).toContain(`~${before} → ~${cost()} tokens (larger)`);
  expect(readView(manager).manual.has(pair.id)).toBe(true);
});
test("undo and model-origin actions keep their old detail; stale identity fails", () => {
  const { manager, base, pair } = host();
  const view = readView(manager);
  const saved = { ...base, action: "summary" as const, text: "Prior" };
  expect(editDetail(view, pair, saved, true)).toContain(
    "3 output bytes. Replace output with: Prior",
  );
  expect(editDetail(view, pair, { ...saved, origin: "model" }, false)).toEqual(
    editDetail(view, pair, saved, true),
  );
  expect(
    editDetail(view, pair, { ...base, action: "restore" }, false),
  ).toContain("Show the original call and output");
  expect(
    editDetail(view, pair, { ...base, action: "exclude" }, false),
  ).toContain("Omit both call and result");
  expect(() =>
    editDetail(view, pair, { ...saved, digest: "stale" }, false),
  ).toThrow();
  expect(() =>
    editDetail(view, { ...pair, result: "missing" }, saved, false),
  ).toThrow();
});
test("an unavailable estimate does not withhold a verified manual decision", async () => {
  // Pi stringifies arguments independently for estimation, but the fingerprint
  // serializes the whole call. Fail only the former in this synthetic fixture.
  const args = { command: "true" };
  Object.defineProperty(args, "toJSON", {
    value(key: string) {
      if (!key) {
        throw Error("estimator unavailable");
      }
      return { command: "true" };
    },
  });
  const { manager } = host(args);
  const prompts: Array<string> = [];
  const writes: Array<unknown> = [];
  const run = setupContext(
    api({
      on: hooks().on,
      appendEntry: (_kind, data) => {
        writes.push(data);
      },
    }),
    () => true,
  );
  const ctx = context({
    mode: "tui",
    sessionManager: manager,
    hasUI: true,
    isIdle: () => true,
    hasPendingMessages: () => false,
    ui: {
      notify() {},
      confirm: async (_title, text) => {
        prompts.push(text);
        return true;
      },
    },
  });
  await run("summarize id-1 Kept", ctx);
  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain("? → ? tokens");
  expect(prompts[0]).toContain("[Manual summary of Bash output] Kept");
  expect(writes).toHaveLength(1);
});
test("printable manual text stays readable, including quotes, paths, accents and emoji", () => {
  const { show } = host();
  for (const text of [
    String.raw`Check "test". C:\src\index.ts — café 🧭`,
    "cafe\u0301",
    String.raw`literal \u0020`,
    "Check [test].",
  ]) {
    expect(show(text)).toContain(`[Manual summary of Bash output] ${text}\n`);
  }
  for (const text of [
    "tests/inspector-list.test.ts.",
    "確認幅度",
    "a".repeat(500),
  ]) {
    expect(show(text)).toContain(`⟦${text}⟧`);
  }
});
test("only ambiguous characters are encoded; literal markers never act as annotations", () => {
  const { show } = host();
  expect(show("a  b")).toContain("a␠␠b");
  expect(show("  a ")).toContain("output]␠␠␠a␠");
  expect(show("a␠b")).toContain("a⟨U+2420⟩b");
  expect(show("a⟨U+200D⟩b")).not.toContain("a⟨U+200D⟩b");
  expect(show("a\u200db")).toContain("⟨U+200D⟩");
  for (const bad of [
    "\u200b",
    "\u202e",
    "\u2066",
    "\u00a0",
    "\ud800",
    "\u2028",
    "\u034f",
    "\u2800",
  ]) {
    const detail = show(`start${bad}end`);
    expect(detail).not.toContain(bad);
    expect(detail).toContain("code point");
  }
});

function readWrapped(line: string, width: number) {
  let inside = false,
    decoded = "";
  for (const row of wrapTextWithAnsi(line, width)) {
    if (decoded && !inside) {
      decoded += " ";
    }
    for (const ch of row) {
      if (ch === "⟦") {
        inside = true;
      } else if (ch === "⟧") {
        inside = false;
      } else {
        decoded += ch;
      }
    }
  }
  expect(inside).toBe(false);
  return decoded;
}
test("the wrapped decision alone distinguishes a soft break from a submitted space", () => {
  const { show } = host();
  for (const width of [24, 25, 26, 48, 62, 72]) {
    const emoji = "a 👩‍🚀 q\u0301";
    expect(show(emoji)).toContain("⟨U+1F469⟩⟨U+200D⟩⟨U+1F680⟩");
    for (const text of [
      emoji,
      ...[24, 25, 26].flatMap((length) => [
        "a".repeat(length),
        "a".repeat(length - 1) + " a",
      ]),
      "a".repeat(width) + " tail",
      "a".repeat(width) + "tail",
      "x".repeat(47) + "  B",
      "幅".repeat(8) + " 外",
      "幅".repeat(8) + "外",
      "a".repeat(496) + " END",
      "幅 56  →  57 🧭",
      "a␠b ⟦fake⟧ ⟨U+200D⟩",
      "a\u200db\u202e",
      "Fixed the footer check in tests/inspector-list.test.ts. Exit 0.",
    ]) {
      const line = required(show(text).split("\n").at(-2));
      const decoded = readWrapped(line, width);
      expect(
        decoded
          .replaceAll("␠", " ")
          .replaceAll(/⟨U\+([0-9A-F]+)⟩/gu, (_, hex: string) =>
            String.fromCodePoint(Number.parseInt(hex, 16)),
          ),
      ).toBe(`[Manual summary of Bash output] ${text}`);
    }
  }
});
