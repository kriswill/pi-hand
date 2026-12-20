import { required } from "./required.ts";
import { assistantMessage } from "./messages.ts";
import { hooks as listeners } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";
import { objectJSON } from "../src/values.ts";

import { setupMonitor } from "../src/context/monitor.ts";
import { expect, test } from "bun:test";

import { kind, project, readView } from "../src/context/projection.ts";

import {
  user,
  assistant,
  result,
  call,
  stop,
  state,
} from "./context-fixture.ts";
test("pictx orders original byte sizes and searches only bounded descriptions before paging", async () => {
  const { run, ids } = await searchFixture();
  expect(await ids("list largest")).toEqual([
    "id-3",
    "id-1",
    "id-15",
    "id-13",
    "id-11",
    "id-9",
  ]);
  expect(await ids("list largest 2")).toEqual(["id-7", "id-5"]);
  expect(await ids("list oldest 2")).toEqual(["id-13", "id-15"]);
  expect(await ids('find "bUILD Log" --page 2')).toEqual(["id-1"]);
  expect(await ids("find 'log [0]' --min-size 8K")).toEqual(["id-1"]);
  expect(await ids("find bUILD Log --page 2")).toEqual(["id-1"]);
  expect(await ids("find Build   log [0] --min-size 8K --page 1")).toEqual([
    "id-1",
  ]);
  expect(await ids("find Build log [0] --min-size 8193")).toEqual([]);
  expect(await ids("find log --min-size 8193")).toEqual([]);
  expect(await ids("find HIDDEN")).toEqual([]);
  expect(await ids("find .*")).toEqual([]);
  for (const query of [
    "find",
    'find " "',
    "find --page",
    'find "unclosed',
    "find log --page 0",
    "find log --page 3",
    "find log --min-size -1",
    "find log --min-size 8M",
    "find x;echo",
    "find two words | cat",
    "find log --raw",
    "find log --page 2 --min-size 1",
    "find log --page 1 --page 2",
    "list largest 0",
    "list oldest | cat",
    "list size",
    "find log --min-size 8K --page 2",
  ]) {
    expect((await run(query)).isError).toBe(true);
  }
});

test("impact anchors on IDs despite identical text, accounting for every visible summary and exclusion", async () => {
  const { impact } = await import("../src/context/impact.ts");
  const { estimateTokens } = await import("@earendil-works/pi-coding-agent");
  const batch = ["a", "b", "c"].flatMap((id) => [
    { ...assistant, content: [{ ...call, id }] },
    {
      ...result,
      toolCallId: id,
      content: [{ type: "text" as const, text: "PRIVATE".repeat(100) }],
    },
  ]);
  const manager = state([user, ...batch, stop, user]);
  const entries = manager.buildSessionProjection().messages;
  const tokens = (m: typeof entries) =>
    m.reduce((total, row) => total + estimateTokens(row), 0);
  const original = tokens(entries.slice(3, 5));
  const edit = (id: string, action: string) =>
    manager.append({
      type: "custom",
      customType: kind,
      data: {
        v: 1,
        id,
        digest: required(readView(manager).pairs.get(id)).digest,
        action,
        ...(action === "summary" && { text: "MARK" }),
      },
    });
  const inspect = () => {
    const view = readView(manager);
    return impact(view, required(view.pairs.get("id-3")), false);
  };
  expect(inspect()).toContain(
    `before ~${tokens(entries.slice(0, 3))}, pair ~${original}, after ~${tokens(entries.slice(5))}`,
  );
  edit("id-1", "exclude");
  edit("id-3", "summary");
  edit("id-5", "summary");
  const projected = required(project(readView(manager), entries)).messages;
  const visible = tokens(projected.slice(1, 3));
  expect(visible).toBeLessThan(original);
  expect(inspect()).toContain(
    `summary; lock: manual. Gross original pair ~${original} tokens.`,
  );
  expect(inspect()).toContain(
    `before ~${tokens(projected.slice(0, 1))}, pair ~${visible}, after ~${tokens(projected.slice(3))}`,
  );
  expect(inspect()).not.toMatch(/PRIVATE|MARK|echo/);
});

test("review ranks unlocked original pairs only; sizes and age inform, never grant", async () => {
  const { review } = await import("../src/context/review.ts");
  const rows = rankedRows();
  const manager = state([user, ...rows, stop, user, stop, user]);
  const opts = { proposals: true, recall: 4, checkpoint: false };
  const ask = (id?: string) => review(readView(manager), id, opts);
  const overview = required(ask());
  expect(overview).toContain(
    "4 unlocked original Bash pairs, 40959 B; 2 >=16 KiB, 32768 B",
  );
  expect(overview.match(/id-\d+/g)).toEqual(["id-7", "id-5", "id-3"]);
  expect(overview).toContain("2 later user turn");
  expect(overview).not.toMatch(/PRIVATE|UNTRUSTED|é/);
  expect(ask("id-9")).toBeUndefined();
  expect(ask("id-1")).toContain("usually keep");
  expect(ask("id-3")).toContain("many calls");
  expect(ask("id-7")).toContain("only if obsolete");
  expect(ask("id-7")).not.toMatch(/PRIVATE|UNTRUSTED|é/);
  expect(
    review(readView(manager), "id-7", { ...opts, checkpoint: true }),
  ).toMatch(/\?\/~\d+\/\?/);
  const own = (id: string, action: string) =>
    manager.append({
      type: "custom",
      customType: kind,
      data: {
        v: 1,
        id,
        digest: required(readView(manager).pairs.get(id)).digest,
        action,
      },
    });
  own("id-7", "exclude");
  own("id-5", "exclude");
  own("id-5", "restore");
  expect(ask()).toContain("2 unlocked original Bash pairs, 8191 B");
  for (const id of ["id-5", "id-7"]) {
    expect(ask(id)).toContain("lock: manual");
    expect(ask(id)).not.toMatch(/pictx|attempts left/);
  }
});

test("monitor only reuses inventory across safe current-turn appends", () => {
  const manager = state();
  let reads = 0;
  const project = manager.buildSessionProjection;
  manager.buildSessionProjection = () => {
    reads++;
    return project();
  };
  const hooks = listeners();
  const monitor = setupMonitor(
    api({
      on: hooks.on,
      getSettings: () => ({}),
    }),
  );
  const ctx = context({
    mode: "tui",
    signal: undefined,
    model: undefined,
    sessionManager: manager,
  });
  const sample = () => monitor.signal(ctx, undefined, 1);
  expect(sample()).toContain("eligible 1/");
  manager.append({ type: "message", message: stop });
  expect(sample()).toContain("eligible 1/");
  expect(reads).toBe(1);
  manager.append({ type: "message", message: user });
  expect(sample()).toContain("eligible 1/");
  expect(reads).toBe(2);
  manager.append({ type: "message", message: assistant });
  expect(sample()).toContain("eligible 0/");
  expect(reads).toBe(3);
  hooks.fire("session_tree");
  expect(sample()).toContain("eligible 0/");
  expect(reads).toBe(4);
});

test("suppressed and failed requests do not consume HIGH", () => {
  const hooks = listeners();
  const monitor = setupMonitor(
    api({
      on: hooks.on,
      getSettings: () => ({}),
    }),
  );
  const ctx = context({
    mode: "tui",
    signal: undefined,
    model: undefined,
    sessionManager: state(),
  });
  const sample = (available: boolean) =>
    monitor.signal(
      ctx,
      { tokens: 90, contextWindow: 100, percent: 90 },
      1,
      available,
    );
  expect(sample(false)).not.toContain("HIGH");
  expect(sample(true)).toContain("HIGH");
  const finish = (stopReason: "error" | "toolUse" | "stop") =>
    hooks.fire("message_end", { message: assistantMessage({ stopReason }) });
  finish("error");
  expect(sample(true)).toContain("HIGH");
  finish("toolUse");
  expect(sample(true)).toContain("review due");
});

test("first small candidate under sustained HIGH gets one reminder after the user boundary", () => {
  for (const pressure of [84, 85, 91]) {
    const manager = state([user, assistant, result, stop]);
    const hooks = listeners();
    const monitor = setupMonitor(
      api({
        on: hooks.on,
        getSettings: () => ({}),
      }),
    );
    const ctx = context({
      mode: "tui",
      signal: undefined,
      model: undefined,
      sessionManager: manager,
    });
    const sample = (available = true, known = true) =>
      monitor.signal(
        ctx,
        known
          ? { tokens: pressure, contextWindow: 100, percent: pressure }
          : undefined,
        1,
        available,
      );
    const finish = (stopReason: "error" | "toolUse" | "stop") =>
      hooks.fire("message_end", { message: assistantMessage({ stopReason }) });
    expect(sample()).toContain(
      pressure >= 85 ? "HIGH: no candidates" : "REVIEW: no candidates",
    );
    finish("stop");
    expect(sample()).toContain("eligible 0/");
    manager.append({ type: "message", message: user });
    expect(sample(false)).not.toContain("review due");
    expect(sample(true, false)).not.toContain("review due");
    const first = sample();
    expect(first).toContain("eligible 1/");
    expect(first).not.toMatch(/LARGE|HIGH|REVIEW/);
    expect(first.includes("review due")).toBe(pressure >= 85);
    finish("error");
    expect(sample().includes("review due")).toBe(pressure >= 85);
    finish("toolUse");
    expect(sample()).not.toMatch(/review due|HIGH/);
  }
});

test("an overview during denial only acknowledges large results it actually saw", async () => {
  const { discovery } = await import("../src/context/pictx.ts");
  const manager = state();
  const pi = api({
    on: listeners().on,
    getSettings: () => ({}),
    getActiveTools: () => ["bash"],
  });
  const ctx = context({
    mode: "tui",
    signal: undefined,
    model: undefined,
    sessionManager: manager,
    isProjectTrusted: () => true,
    getContextUsage: () => undefined,
  });
  const monitor = setupMonitor(pi);
  const run = discovery(pi, undefined, undefined, monitor.reviewed);
  const sample = (active: boolean) => monitor.signal(ctx, undefined, 1, active);
  const overview = await run("pictx review", "first", ctx);
  expect(required(overview.content[0]).text).toContain("0 >=16 KiB");
  for (const message of [
    user,
    { ...assistant, content: [{ ...call, id: "big" }] },
    {
      ...result,
      toolCallId: "big",
      content: [{ type: "text" as const, text: "x".repeat(16_384) }],
    },
    stop,
    user,
  ]) {
    manager.append({ type: "message", message });
  }
  expect(sample(false)).not.toContain("LARGE");
  expect(sample(true)).toContain("LARGE: pictx review");
  await run("pictx review id-1", "detail", ctx);
  expect(sample(true)).toContain("LARGE");
  const updated = await run("pictx review", "second", ctx);
  expect(required(updated.content[0]).text).toContain("1 >=16 KiB");
  expect(sample(true)).not.toMatch(/LARGE|review due/);
});
async function searchFixture() {
  const { discovery } = await import("../src/context/pictx.ts");
  const batch = Array.from({ length: 8 }, (_, i) => [
    {
      ...assistant,
      content: [
        {
          ...call,
          id: `k${i}`,
          arguments: {
            command: "echo HIDDEN_CMD",
            description:
              i === 7
                ? "not relevant"
                : `Build log [${i}] ` + "x".repeat(160) + "HIDDEN_DESC",
          },
        },
      ],
    },
    {
      ...result,
      toolCallId: `k${i}`,
      content: [
        {
          type: "text" as const,
          text: i < 2 ? "é".repeat(4096) : "HIDDEN_DATA",
        },
      ],
    },
  ]).flat();
  const manager = state([user, ...batch, stop, user]);
  const ctx = context({
    mode: "tui",
    signal: undefined,
    model: undefined,
    sessionManager: manager,
    isProjectTrusted: () => true,
  });
  const helper = discovery(
    api({
      getActiveTools: () => ["bash"],
    }),
  );
  const run = (q: string) => helper(`pictx ${q}`, "tool", ctx);
  async function ids(query: string) {
    const response = await run(query);
    expect(response.isError).toBe(false);
    const text = required(response.content[0]).text;
    expect(text).not.toContain("HIDDEN");
    return text
      .split("\n")
      .slice(1)
      .map((row) => objectJSON(row).id);
  }
  return { run, ids };
}

function rankedRows() {
  return [4095, 4096, 16_384, 16_384, 20_000].flatMap((n, i) => [
    {
      ...assistant,
      content: [
        {
          ...call,
          id: String(i),
          arguments: {
            command: i === 4 ? "  pictx status" : "echo PRIVATE",
            description: "UNTRUSTED",
          },
        },
      ],
    },
    {
      ...result,
      toolCallId: String(i),
      content: [
        { type: "text" as const, text: "é".repeat(n >> 1) + "x".repeat(n % 2) },
      ],
    },
  ]);
}
