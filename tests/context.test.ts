import { piDouble } from "./pi-double.ts";

import { expect, test } from "bun:test";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { setupContext } from "../src/context/commands.ts";
import { inventory } from "../src/context/inventory.ts";
import {
  kind,
  project,
  readView,
  validSummary,
} from "../src/context/projection.ts";

import {
  user,
  assistant,
  result,
  call,
  stop,
  pair,
  state,
} from "./context-fixture.ts";
test("protect recent, incomplete, mixed, failed, multi-call and ambiguous exchanges", () => {
  const cases = [
    [user, assistant, result, stop],
    [user, assistant, result, user],
    [user, assistant, stop, user],
    [
      user,
      { ...assistant, content: [call, ...stop.content] },
      result,
      stop,
      user,
    ],
    [user, { ...assistant, content: [call, call] }, result, result, stop, user],
    [user, assistant, { ...result, isError: true }, stop, user],
    [user, assistant, { ...result, toolCallId: "other" }, stop, user],
    [user, assistant, { ...result, content: [{ type: "image" }] }, stop, user],
    [user, assistant, result, stop, user, assistant, result, stop],
  ];
  for (const sequence of cases) {
    expect(readView(state(sequence)).pairs.size).toBe(0);
  }
  const s = state();
  s.append({
    type: "context_edit",
    targetId: "id-2",
    replacement: { content: "native" },
  });
  expect(readView(s).pairs.size).toBe(0);
  const projection = state().buildSessionProjection();
  projection.entries.push(projection.entries[0]!);
  expect(() => inventory(projection)).toThrow("ambiguous");
});

test("reject stale fingerprints and changed or newly extended request copies without mutating originals", () => {
  const s = state();
  const decision = {
    v: 1,
    id: "id-1",
    action: "exclude",
    digest: readView(s).pairs.get("id-1")!.digest,
  };
  const messages = s.buildSessionProjection().messages;
  expect(project(readView(s), messages)).toBeUndefined();
  s.append({ type: "custom", customType: kind, data: decision });
  const view = readView(s);
  expect(
    project(view, structuredClone(messages))?.messages.map((m) => m.role),
  ).toEqual(["user", "assistant", "user", "assistant"]);
  expect(() => project(view, [...messages, messages[0]!])).toThrow("differs");
  expect(() => project(view, messages.toReversed())).toThrow("differs");
  expect(s.buildSessionProjection().messages).toEqual(messages);
  s.append({
    type: "custom",
    customType: kind,
    data: { ...decision, digest: "stale" },
  });
  expect(() => readView(s)).toThrow("stale");
  for (const text of ["", "a\nb", "x".repeat(501), "\u001b[0m", null]) {
    expect(validSummary(text)).toBe(false);
  }
});

test("refuse queued edits and revalidate leaf and revision after confirmation", async () => {
  const s = state();
  let writes = 0,
    prompts = 0,
    queued = true;
  const handlers = new Map<
    string,
    (e: object, ctx: ExtensionContext) => void
  >();
  const command = setupContext(
    piDouble<ExtensionAPI>({
      on: handlers.set.bind(handlers),
      appendEntry: () => writes++,
    }),
    () => true,
  );
  const ctx = piDouble<ExtensionContext>({
    mode: "tui",
    signal: undefined,
    model: undefined,
    sessionManager: s,
    hasUI: true,
    isIdle: () => true,
    hasPendingMessages: () => queued,
    ui: {
      notify() {},
      confirm: async () => {
        if (++prompts === 1) {
          s.append({ type: "message", message: user });
        } else {
          handlers.get("session_tree")!({}, ctx);
        }
        return true;
      },
    },
  });
  await command("exclude id-1", ctx);
  expect(prompts).toBe(0);
  queued = false;
  await command("exclude id-1", ctx);
  await command("exclude id-1", ctx);
  expect(prompts).toBe(2);
  expect(writes).toBe(0);
});

function equalSizes() {
  return state([
    user,
    ...pair("a", "Check alpha"),
    ...pair("b", "\u001b[31mCheck\nbeta\u001b[0m\u202e" + "x".repeat(300)),
    stop,
    user,
    stop,
  ]);
}

test("inspect and confirmation identify equal-sized pairs without leaking raw commands or control sequences", async () => {
  const s = equalSizes();
  const notices: Array<string> = [],
    previews: Array<string> = [];
  const command = setupContext(piDouble<ExtensionAPI>({ on() {} }), () => true);
  const ctx = piDouble<ExtensionContext>({
    mode: "tui",
    signal: undefined,
    model: undefined,
    sessionManager: s,
    hasUI: true,
    isIdle: () => true,
    hasPendingMessages: () => false,
    ui: {
      notify: (text: string) => notices.push(text),
      confirm: async (_: string, detail: string) => {
        previews.push(detail);
        return false;
      },
    },
  });
  for (const id of ["id-1", "id-3"]) {
    await command(`inspect ${id}`, ctx);
    await command(`exclude ${id}`, ctx);
  }
  expect(notices[0]).toContain("Check alpha");
  expect(notices[2]).toContain("Check beta");
  expect(previews[0]).toContain("Check alpha");
  expect(previews[1]).toContain("Check beta");
  const display = [...notices, ...previews].join("");
  expect(display).not.toContain("\u001b");
  expect(display).not.toMatch(/PRIVATE|ONE|\u202e|x{160}/);
});

test("restored A becoming ineligible does not disable B or prevent undoing B", () => {
  const s = equalSizes();
  const { pairs } = readView(s);
  function decide(id: string, action: string) {
    s.append({
      type: "custom",
      customType: kind,
      data: { v: 1, id, action, digest: pairs.get(id)!.digest },
    });
  }
  decide("id-1", "exclude");
  decide("id-1", "restore");
  decide("id-3", "exclude");
  s.append({
    type: "context_edit",
    targetId: "id-2",
    replacement: { content: "native" },
  });
  const view = readView(s);
  expect([...view.active.keys()]).toEqual(["id-3"]);
  const projected = project(view, s.buildSessionProjection().messages)!;
  expect(
    projected.messages
      .filter((m) => m.role === "toolResult")
      .map((m) => m.toolCallId),
  ).toEqual(["a"]);
  expect(view.undo).toMatchObject({ id: "id-3", action: "restore" });
  s.append({ type: "custom", customType: kind, data: view.undo });
  expect(readView(s).active.size).toBe(0);
  decide("id-1", "exclude");
  expect(() => readView(s)).toThrow("stale");
});

test("pictx bounds pages and descriptions and denies missing session identity", async () => {
  const { discovery } = await import("../src/context/pictx.ts");
  const batch = Array.from({ length: 7 }, (_, i) => [
    {
      ...assistant,
      content: [
        { ...call, id: `k${i}`, arguments: { description: "x".repeat(300) } },
      ],
    },
    { ...result, toolCallId: `k${i}` },
  ]).flat();
  const manager = state([user, ...batch, stop, user]);
  const ctx = piDouble<ExtensionContext>({
    mode: "tui",
    signal: undefined,
    model: undefined,
    sessionManager: manager,
    isProjectTrusted: () => true,
  });
  const helper = discovery(
    piDouble<ExtensionAPI>({
      getActiveTools: () => ["bash"],
    }),
  );
  const page = async (n: number) => helper(`pictx list ${n}`, "tool", ctx);
  const first = (await page(1)).content[0]!.text.split("\n");
  expect(first.length).toBe(7);
  expect(first[0]).toBe(
    "7 Bash pairs (newest) · page 1/2 · current turn excluded",
  );
  const search = await helper("pictx find xxx --page 2", "tool", ctx);
  expect(search.content[0]!.text.split("\n")[0]).toBe(
    "7 matches (descriptions only) · page 2/2 · current turn excluded",
  );
  expect(JSON.parse(first[1]!).description.length).toBe(160);
  expect((await page(2)).content[0]!.text.split("\n").length).toBe(2);
  expect((await page(3)).isError).toBe(true);
  manager.getSessionId = () => "";
  expect((await page(1)).isError).toBe(true);
});
