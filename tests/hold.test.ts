import { describe, expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import piHand from "../src/index.ts";
import { setupContext } from "../src/context/commands.ts";
import { canPropose, liveContext } from "../src/context/capabilities.ts";
import { askWaiting, endWaiting, promptsWait } from "../src/hold.ts";
import { state } from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks, promptOptions } from "./pi-hooks.ts";
import { required } from "./required.ts";

// A question to the client, with Pi's way to end it.
type Question = {
  title: string;
  noted?: string;
  answer: (value?: string) => Promise<void>;
};
function setup({ client = true, pending = false, idle = true } = {}) {
  const said: Array<string> = [];
  const statuses: Array<unknown> = [];
  const questions: Array<Question> = [];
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
      input: (title, noted, { signal } = {}) => {
        const { promise, resolve } = Promise.withResolvers<
          string | undefined
        >();
        signal?.addEventListener("abort", () => resolve(undefined));
        const answer = async (value?: string) => {
          resolve(value);
          await Bun.sleep(0);
        };
        questions.push({ title, noted, answer });
        return promise;
      },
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
    questions,
    // Answer the open question.
    say: (value?: string) => required(questions.at(-1)).answer(value),
    counts: () => ({ asked, entries }),
  };
}
describe("prompts that wait in the client count", () => {
  test("for everything the model may do, until none does", async () => {
    const { pi, ctx, say, questions } = setup();
    askWaiting(pi, ctx, "startup");
    expect([liveContext(pi, ctx), canPropose(pi, ctx)]).toEqual([true, true]);
    await say("waiting");
    expect([liveContext(pi, ctx), canPropose(pi, ctx)]).toEqual([false, false]);
    await say("clear");
    expect(liveContext(pi, ctx)).toBe(true);
    // Each question confirms the last answer and names the session.
    const id = ctx.sessionManager.getSessionId();
    expect(questions.map(({ title, noted }) => [title, noted])).toEqual(
      ["new", "waiting", "clear"].map((noted) => [
        "pi-hand:waiting",
        `pi-hand:waiting ${noted} ${id}`,
      ]),
    );
  });
  for (const args of ["exclude id-1", "summarize id-1 short", "review"]) {
    test(`for /hand context ${args} in an idle session`, async () => {
      const { pi, ctx, say, said, counts } = setup();
      const command = setupContext(pi, () => true);
      askWaiting(pi, ctx, "startup");
      await say("waiting");
      await command(args, ctx);
      expect(said).toEqual([
        args === "review"
          ? "The Studio opens when no prompts wait · ↑ review"
          : "Prompts are waiting. Send or remove them before changing the context.",
      ]);
      expect(counts()).toEqual({ asked: 0, entries: 0 });
      // Looking is still allowed.
      await command("list", ctx);
      expect(said.at(-1)).toContain("Working context");
      await say("clear");
      await command("exclude id-1", ctx);
      expect(counts()).toEqual({ asked: 1, entries: 1 });
    });
  }
  test("a run still gives its own reason", async () => {
    const { pi, ctx, say, said } = setup({ idle: false });
    askWaiting(pi, ctx, "startup");
    await say("waiting");
    await setupContext(pi, () => true)("exclude id-1", ctx);
    expect(said).toEqual(["Context changes require an idle session."]);
  });
});
describe("it only ever makes things stricter", () => {
  test("no answer lifts what Pi says", async () => {
    const { pi, ctx, say } = setup({ pending: true });
    askWaiting(pi, ctx, "reload");
    await say("clear");
    expect(promptsWait(pi, ctx)).toBe(true);
  });
  for (const value of [undefined, "", "yes"]) {
    test(`nor does any other answer, which ends the questions: ${value}`, async () => {
      const { pi, ctx, say, questions } = setup();
      askWaiting(pi, ctx, "reload");
      await say(value);
      expect(promptsWait(pi, ctx)).toBe(true);
      expect(questions).toHaveLength(1);
    });
  }
  test("Pi without the client is not asked", () => {
    const { pi, ctx, questions, statuses } = setup({ client: false });
    askWaiting(pi, ctx, "reload");
    endWaiting(pi, ctx);
    expect([promptsWait(pi, ctx), questions, statuses]).toEqual([
      false,
      [],
      [],
    ]);
  });
});
describe("Pi replaces the extension", () => {
  test("the old instance says so and asks nothing more", async () => {
    const { pi, ctx, say, questions, statuses } = setup();
    askWaiting(pi, ctx, "startup");
    await say("waiting");
    endWaiting(pi, ctx);
    await say("clear");
    expect(questions).toHaveLength(2);
    expect(statuses).toEqual([["pi-hand:over", "1"]]);
    // Its own rules stay as they were.
    expect(promptsWait(pi, ctx)).toBe(true);
  });
  for (const reason of ["reload", "resume", "new", "fork"] as const) {
    test(`the new one waits for an answer: ${reason}`, async () => {
      const { pi, ctx, say } = setup();
      askWaiting(pi, ctx, reason);
      expect(promptsWait(pi, ctx)).toBe(true);
      await say("clear");
      expect(promptsWait(pi, ctx)).toBe(false);
    });
  }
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
test("the profile asks as a session starts, and its command knows no hold", async () => {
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
  const { ctx, said, statuses, questions, say } = setup();
  handlers.fire("session_start", {}, ctx);
  expect(questions).toHaveLength(1);
  await say("clear");
  const hand = required(commands.get("hand"));
  const token = crypto.randomUUID();
  await hand(`hold ${token}`, {
    ...ctx,
    ...unused,
    getContextUsage: () => undefined,
  });
  expect(promptsWait(pi, ctx)).toBe(false);
  expect(said.at(-1)).toContain("pi-hand");
  handlers.fire("session_shutdown", {}, ctx);
  expect(statuses.at(-1)).toEqual(["pi-hand:over", "1"]);
});
