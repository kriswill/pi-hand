import { expect, test } from "bun:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { setupContext } from "../src/context/commands.ts";
import { kind, readView } from "../src/context/projection.ts";
import { pendingResult, setupProposals } from "../src/context/proposals.ts";
import {
  assistant,
  call,
  pair,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";

const refusal = "Not approved. No change. Do not retry automatically.";
const text = (value: string) => [{ type: "text" as const, text: value }];
type Saved = {
  command?: string;
  text?: string;
  isError?: boolean;
  // Real models often reason or write beside the call.
  prose?: boolean;
  twice?: boolean;
};
// A pending edit as every version saves it, on a branch with one eligible pair.
function saved(change: Saved = {}) {
  const manager = state([user, ...pair("one", "Build"), stop, user]);
  const { command = "pictx exclude id-1" } = change;
  const edit = { ...call, id: "edit", arguments: { command } };
  const content = [
    ...(change.prose ? text("Trim it.") : []),
    edit,
    ...(change.twice ? [{ ...edit, id: "other" }] : []),
  ];
  manager.append({ type: "message", message: { ...assistant, content } });
  manager.append({
    type: "message",
    message: {
      ...result,
      toolCallId: "edit",
      isError: change.isError ?? false,
      content: text(change.text ?? pendingResult),
    },
  });
  return manager;
}
type Manager = ReturnType<typeof state>;
const later = (manager: Manager) => {
  manager.append({ type: "message", message: stop });
  manager.append({ type: "message", message: user });
};
function decide(manager: Manager, data: object = {}) {
  const { digest } = required(readView(manager).pairs.get("id-1"));
  manager.append({
    type: "custom",
    customType: kind,
    data: { v: 1, id: "id-1", digest, action: "exclude", ...data },
  });
}
const model = { origin: "model", authorization: "confirmed" };

type Options = {
  proactive?: boolean;
  enabled?: boolean;
  input?: () => Promise<string | undefined>;
  waits?: () => boolean;
};
// A new extension each time, so nothing can come from memory.
function harness(manager: Manager, options: Options = {}) {
  const { proactive = true, enabled = true, input, waits } = options;
  const handlers = hooks();
  let writes = 0;
  const pi = api({
    on: handlers.on,
    getFlag: () => false,
    getActiveTools: () => ["bash"],
    appendEntry(customType: string, data: unknown) {
      writes++;
      manager.append({ type: "custom", customType, data });
    },
  });
  const ctx: ExtensionContext = context({
    mode: "tui",
    signal: undefined,
    model: undefined,
    sessionManager: manager,
    hasUI: true,
    isProjectTrusted: () => true,
    hasPendingMessages: () => waits?.() === true,
    ui: { notify() {}, input: input ?? (() => Promise.resolve("")) },
  });
  const proposals = setupProposals(
    pi,
    () => enabled,
    undefined,
    () => proactive,
  );
  setupContext(pi, () => true, proposals);
  const send = async () => {
    const { messages } = manager.buildSessionProjection();
    const next = await handlers.project(structuredClone(messages), ctx);
    return next?.messages ?? messages;
  };
  return { send, ctx, proposals, writes: () => writes };
}
const answer = async (manager: Manager, options?: Options) =>
  (await harness(manager, options).send()).flatMap((m) =>
    m.role === "toolResult" && m.toolCallId === "edit" ? m.content : [],
  );

test("a saved pending edit without a decision is refused in every later request", async () => {
  for (const change of [
    {},
    { prose: true },
    { command: "pictx summarize id-1 Passed" },
    { command: 'pictx tidy ["id-1","id-2"]' },
    { command: "pictx apply" },
  ]) {
    const manager = saved(change);
    later(manager);
    const before = structuredClone(manager.getBranch());
    expect(await answer(manager)).toEqual(text(refusal));
    later(manager);
    expect(await answer(manager)).toEqual(text(refusal));
    // Only the request copy differs, and only in that one result.
    expect(manager.getBranch().slice(0, before.length)).toEqual(before);
    const { messages } = manager.buildSessionProjection();
    const sent = await harness(manager).send();
    expect(sent.filter((m, i) => !Bun.deepEquals(m, messages[i]))).toHaveLength(
      1,
    );
  }
});

test("results that do not match exactly keep their saved text", async () => {
  for (const change of [
    { command: "echo pictx exclude id-1" },
    { command: "pictx inspect id-1" },
    { command: "pictx apply extra" },
    { text: `${pendingResult} ` },
    { isError: true },
    { twice: true },
  ]) {
    const manager = saved(change);
    later(manager);
    expect(await answer(manager)).toEqual(text(change.text ?? pendingResult));
  }
  const manager = saved();
  later(manager);
  for (const options of [{ proactive: false }, { enabled: false }]) {
    expect(await answer(manager, options)).toEqual(text(pendingResult));
  }
});

test("only the model's own decision directly after the result counts as approval", async () => {
  const applied = saved();
  decide(applied, model);
  later(applied);
  expect(await answer(applied)).toEqual(text(pendingResult));
  // Neither a compaction nor a reset makes an approved edit a refused one.
  applied.append({
    type: "custom",
    customType: kind,
    data: { v: 1, action: "reset" },
  });
  expect(await answer(applied)).toEqual(text(pendingResult));
  // The operator's own edit after a decline does not approve the proposal.
  const manual = saved();
  decide(manual);
  later(manual);
  expect(await answer(manual)).toEqual(text(refusal));
});

test("a decline stays on its own branch", async () => {
  const declined = saved();
  const approved = saved();
  decide(approved, model);
  const early = state([user, ...pair("one", "Build"), stop, user]);
  for (const manager of [declined, approved, early]) {
    later(manager);
  }
  expect(await answer(declined)).toEqual(text(refusal));
  expect(await answer(approved)).toEqual(text(pendingResult));
  expect(JSON.stringify(await harness(early).send())).not.toContain(refusal);
});

// Offers a proposal and saves its pending result, as Pi does.
async function propose(options: Options) {
  const manager = state([user, ...pair("one", "Build"), stop, user]);
  const live = harness(manager, options);
  const command = "pictx exclude id-1";
  const edit = { ...call, id: "edit", arguments: { command } };
  manager.append({
    type: "message",
    message: { ...assistant, content: [edit] },
  });
  const { content } = await live.proposals.offer(command, "edit", live.ctx);
  expect(content).toEqual(text(pendingResult));
  manager.append({
    type: "message",
    message: { ...result, toolCallId: "edit", content },
  });
  return { manager, ...live };
}

test("a timed-out or interrupted question reads the same in the first and later requests", async () => {
  let waiting = false;
  for (const input of [
    () => Promise.resolve(undefined),
    () => Promise.resolve(""),
    // A prompt arrives while the question is open, so even Yes expires.
    () => {
      waiting = true;
      return Promise.resolve("yes");
    },
  ]) {
    waiting = false;
    const live = await propose({ input, waits: () => waiting });
    const first = await live.send();
    expect(first.at(-1)).toMatchObject({ content: text(refusal) });
    later(live.manager);
    expect((await live.send()).slice(0, first.length)).toEqual(first);
    waiting = !waiting;
    expect((await live.send()).slice(0, first.length)).toEqual(first);
    expect(live.writes()).toBe(0);
  }
});

test("no text claims an outcome while the question is open", async () => {
  const question = Promise.withResolvers<string>();
  const live = await propose({ input: () => question.promise });
  const first = live.send();
  await Bun.sleep(0);
  const meanwhile = await live.send();
  expect(meanwhile.at(-1)).toMatchObject({ content: text(pendingResult) });
  question.resolve("");
  expect((await first).at(-1)).toMatchObject({ content: text(refusal) });
});
