import { expect, test } from "bun:test";
import { olderHint, olderPage } from "../src/context/older.ts";
import { setupMonitor } from "../src/context/monitor.ts";
import { readView } from "../src/context/projection.ts";
import {
  assistant,
  call,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { assistantMessage } from "./messages.ts";
import { required } from "./required.ts";

function batch(count: number, bytes: number) {
  return Array.from({ length: count }, (_, i) => [
    {
      ...assistant,
      content: [
        {
          ...call,
          id: `c${i}`,
          arguments: { command: "cat original", description: "UNTRUSTED" },
        },
      ],
    },
    {
      ...result,
      toolCallId: `c${i}`,
      content: [{ type: "text" as const, text: "x".repeat(bytes) }],
    },
  ]).flat();
}
function history(count: number, bytes: number) {
  return state([
    user,
    ...batch(count, bytes),
    stop,
    user,
    assistant,
    result,
    stop,
    user,
  ]);
}
test("older review: chronological pages omit current, recent, manual and edited pairs", () => {
  const view = readView(history(6, 3000));
  view.manual.add("id-1");
  view.active.set("id-3", {
    id: "id-3",
    v: 1,
    action: "exclude",
    digest: required(view.pairs.get("id-3")).digest,
  });
  expect(olderPage(view, 1)).toEndWith("id-5:3000 id-7:3000 id-9:3000");
  expect(olderPage(view, 2)).toEndWith("id-11:3000");
  expect(olderPage(view, 3)).toBeUndefined();
  expect(olderHint(view)?.text).toContain("older 4/12000B");
  expect(olderHint(view)?.text).not.toMatch(
    /UNTRUSTED|original|id-1:|id-3:|id-11:/,
  );
});
const hint = (n: number, b: number) => olderHint(readView(history(n, b)));
test("older hint: aggregate floor, no newest-turn candidates or arbitrary helper results", () => {
  expect(hint(4, 1023)).toBeUndefined();
  expect(hint(4, 1024)).toBeDefined();
  expect(hint(1, 16_383)).toBeUndefined();
  expect(hint(1, 16_384)).toBeDefined();
  expect(hint(3, 5000)).toBeUndefined();
  const current = state([user, ...batch(6, 4000), stop, user]);
  expect(olderHint(readView(current))).toBeUndefined();
  const helper = {
    ...assistant,
    content: [{ ...call, arguments: { command: "pictx review" } }],
  };
  const prior = state([user, helper, result, stop, user, stop, user]);
  expect(olderPage(readView(prior), 1)).toContain("0/0 B");
});
test("only a successful visible request consumes an older-work signal; age alone never retriggers it", () => {
  const manager = history(5, 1600);
  const h = hooks();
  const monitor = setupMonitor(api({ on: h.on, getSettings: () => ({}) }));
  const ctx = context({
    mode: "tui",
    signal: undefined,
    model: undefined,
    sessionManager: manager,
  });
  const sample = (active = true) => monitor.signal(ctx, undefined, 1, active);
  const finish = (stopReason: "error" | "stop" | "aborted") =>
    h.fire("message_end", { message: assistantMessage({ stopReason }) });
  expect(sample(false)).not.toContain("older");
  finish("stop");
  for (const why of ["error", "aborted"] as const) {
    expect(sample()).toContain("older");
    finish(why);
    // Muting telemetry skips signal() on the next successful request.
    finish("stop");
  }
  expect(sample()).toContain("older");
  h.fire("message_end", { message: result });
  finish("stop");
  expect(sample()).not.toContain("older");
  manager.append({ type: "message", message: stop });
  manager.append({ type: "message", message: user });
  expect(sample()).not.toContain("older");
  h.fire("session_tree");
  expect(sample()).toContain("older");
});

test("older metadata rejects untrusted or oversized entry IDs on the page and hint", () => {
  for (const invalid of ["fake ID", "bad\nID", "x".repeat(65)]) {
    const view = readView(history(5, 1100));
    const row = required(view.rows.find((r) => r.id === "id-1"));
    const pair = required(view.pairs.get(row.id));
    view.pairs.delete(row.id);
    row.id = invalid;
    view.pairs.set(invalid, { ...pair, id: invalid });
    expect(olderPage(view, 1)).toEndWith("id-3:1100 id-5:1100 id-7:1100");
    expect(olderHint(view)?.text).toContain("older 4/4400B ID:bytes id-3:1100");
  }
});
