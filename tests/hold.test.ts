import { describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import piHand from "../src/index.ts";
import { setupContext } from "../src/context/commands.ts";
import { canPropose, liveContext } from "../src/context/capabilities.ts";
import { endHolds, holdCommand, promptsWait, startHolds } from "../src/hold.ts";
import { state } from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks, promptOptions } from "./pi-hooks.ts";
import { required } from "./required.ts";

const token = "0f8b5c1e-0c1c-4f0e-9d6a-0123456789ab";
const other = "1f8b5c1e-0c1c-4f0e-9d6a-0123456789ab";
function setup({ client = true, pending = false, idle = true } = {}) {
  const said: Array<string> = [];
  const statuses: Array<unknown> = [];
  let asked = 0;
  let entries = 0;
  const make = () =>
    api({
      on: hooks().on,
      getFlag: (name) => name === "hand-client" && client,
      getActiveTools: () => ["bash"],
      appendEntry: () => entries++,
    });
  const pi = make();
  const ctx = context({
    mode: "rpc",
    hasUI: true,
    signal: undefined,
    model: undefined,
    sessionManager: state(),
    isIdle: () => idle,
    isProjectTrusted: () => true,
    hasPendingMessages: () => pending,
    ui: {
      notify: (text) => said.push(text),
      setStatus: (key, text) => statuses.push([key, text]),
      confirm: async () => {
        asked++;
        return true;
      },
    },
  });
  return {
    pi,
    make,
    ctx,
    said,
    statuses,
    run: (args: string) => holdCommand(pi, args, ctx),
    counts: () => ({ asked, entries }),
  };
}
describe("a hold counts as waiting prompts", () => {
  test("for everything the model may do, until it is released", () => {
    const { pi, ctx, run, statuses } = setup();
    expect([liveContext(pi, ctx), canPropose(pi, ctx)]).toEqual([true, true]);
    expect(run(`hold ${token}`)).toBe(true);
    expect(statuses).toEqual([["pi-hand:held", token]]);
    expect([liveContext(pi, ctx), canPropose(pi, ctx)]).toEqual([false, false]);
    expect(run(`release ${token}`)).toBe(true);
    expect(liveContext(pi, ctx)).toBe(true);
    // Confirmed once, and nothing else is said.
    expect(statuses).toHaveLength(1);
  });
  for (const args of ["exclude id-1", "summarize id-1 short", "review"]) {
    test(`for /hand context ${args} in an idle session`, async () => {
      const { pi, ctx, run, said, counts } = setup();
      const command = setupContext(pi, () => true);
      run(`hold ${token}`);
      await command(args, ctx);
      expect(said).toEqual([
        "Prompts are waiting. Send or remove them before changing the context.",
      ]);
      expect(counts()).toEqual({ asked: 0, entries: 0 });
      // Looking is still allowed.
      await command("list", ctx);
      expect(said.at(-1)).toContain("Working context");
      run(`release ${token}`);
      await command("exclude id-1", ctx);
      expect(counts()).toEqual({ asked: 1, entries: 1 });
    });
  }
  test("a run still gives its own reason", async () => {
    const { pi, ctx, run, said } = setup({ idle: false });
    run(`hold ${token}`);
    await setupContext(pi, () => true)("exclude id-1", ctx);
    expect(said).toEqual(["Context changes require an idle session."]);
  });
});
describe("it only ever makes things stricter", () => {
  test("no command lifts what Pi says", () => {
    const { pi, ctx, run } = setup({ pending: true });
    run(`hold ${token}`);
    run(`release ${token}`);
    expect(promptsWait(pi, ctx)).toBe(true);
  });
  test("only its own token releases a hold", () => {
    const { pi, ctx, run } = setup();
    run(`hold ${token}`);
    for (const args of ["release", `release ${other}`, "release *", ""]) {
      run(args);
      expect(promptsWait(pi, ctx)).toBe(true);
    }
  });
  test("a released token does not come back", () => {
    const { pi, ctx, run, statuses } = setup();
    run(`release ${token}`);
    run(`hold ${token}`);
    expect(promptsWait(pi, ctx)).toBe(false);
    expect(statuses).toEqual([]);
  });
  test("other words, and Pi without the client, are not for it", () => {
    const { pi, ctx, run } = setup();
    for (const args of ["hold", "hold all", `hold ${token} x`, "context"]) {
      expect(run(args)).toBe(false);
    }
    expect(promptsWait(pi, ctx)).toBe(false);
    expect(setup({ client: false }).run(`hold ${token}`)).toBe(false);
  });
});
describe("Pi replaces the extension", () => {
  test("the old instance says so and confirms nothing more", () => {
    const { pi, ctx, run, statuses } = setup();
    run(`hold ${token}`);
    endHolds(pi, ctx);
    expect(run(`hold ${other}`)).toBe(true);
    expect(statuses).toEqual([
      ["pi-hand:held", token],
      ["pi-hand:held", ""],
    ]);
    // Its own rules stay as they were.
    expect(promptsWait(pi, ctx)).toBe(true);
  });
  for (const reason of ["reload", "resume", "new", "fork"] as const) {
    test(`the new one starts with a hold of its own: ${reason}`, () => {
      const { pi, ctx, run, statuses } = setup();
      startHolds(pi, ctx, reason);
      expect(promptsWait(pi, ctx)).toBe(true);
      const own = /start ([\da-f-]{36})/u.exec(JSON.stringify(statuses))?.[1];
      expect(statuses).toEqual([["pi-hand:held", `start ${own}`]]);
      run(`release ${other}`);
      expect(promptsWait(pi, ctx)).toBe(true);
      run(`release ${own}`);
      expect(promptsWait(pi, ctx)).toBe(false);
      run(`hold ${token}`);
      expect(promptsWait(pi, ctx)).toBe(true);
    });
  }
  test("not at a startup, nor without the client", () => {
    const first = setup();
    startHolds(first.pi, first.ctx, "startup");
    const alone = setup({ client: false });
    endHolds(alone.pi, alone.ctx);
    startHolds(alone.pi, alone.ctx, "reload");
    for (const { pi, ctx, statuses } of [first, alone]) {
      expect([promptsWait(pi, ctx), statuses]).toEqual([false, []]);
    }
  });
});

const never = () => Promise.reject(Error("Not for a hold"));
const unused = {
  waitForIdle: never,
  newSession: never,
  fork: never,
  navigateTree: never,
  switchSession: never,
  reload: never,
  getSystemPromptOptions: () => promptOptions(),
};
type Command = Parameters<ExtensionAPI["registerCommand"]>[1]["handler"];
test("the profile offers the command and reports when a session ends", async () => {
  const handlers = hooks();
  const commands = new Map<string, Command>();
  const pi = api({
    on: handlers.on,
    getFlag: (name) => name === "hand-client",
    registerFlag() {},
    registerMarkdownTransformer() {},
    registerCommand: (name, { handler }) => commands.set(name, handler),
    getActiveTools: () => [],
  });
  piHand(pi);
  const { ctx, said, statuses } = setup();
  const hand = required(commands.get("hand"));
  await hand(`hold ${token}`, { ...ctx, ...unused });
  expect(promptsWait(pi, ctx)).toBe(true);
  expect(said).toEqual([]);
  handlers.fire("session_shutdown", {}, ctx);
  expect(statuses.at(-1)).toEqual(["pi-hand:held", ""]);
  handlers.fire("session_start", {}, context({ hasUI: false }));
  expect(promptsWait(pi, ctx)).toBe(false);
});
