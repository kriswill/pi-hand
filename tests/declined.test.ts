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

const notApplied = "Not applied. No change. Do not retry automatically.";
const text = (value: string) => [{ type: "text" as const, text: value }];
const start = () =>
  state([user, ...pair("one", "Build"), ...pair("two", "Test"), stop, user]);
type Saved = {
  command?: string;
  text?: string;
  isError?: boolean;
  toolName?: string;
  // Real models often reason or write beside the call.
  prose?: boolean;
  twice?: boolean;
};
// A pending edit as every version saves it, on a branch with one eligible pair.
function saved(change: Saved = {}) {
  const manager = start();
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
      toolName: change.toolName ?? "bash",
      content: text(change.text ?? pendingResult),
    },
  });
  return manager;
}
type Manager = ReturnType<typeof state>;
type Messages = ReturnType<Manager["buildSessionProjection"]>["messages"];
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
const applied = (what: string) =>
  text(
    `Applied at this step: ${what}. History preserved. Later changes do not show here.`,
  );

type Options = {
  proactive?: boolean;
  enabled?: boolean;
  input?: () => Promise<string | undefined>;
  waits?: () => boolean;
  notes?: Array<string>;
};
// A new extension each time, so nothing can come from memory.
function harness(manager: Manager, options: Options = {}) {
  const { proactive = true, enabled = true, input, waits } = options;
  const { notes = [] } = options;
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
    ui: {
      notify: (note) => notes.push(note),
      input: input ?? (() => Promise.resolve("")),
    },
  });
  const proposals = setupProposals(
    pi,
    () => enabled,
    undefined,
    () => proactive,
  );
  setupContext(pi, () => true, proposals);
  const send = async (change = (messages: Messages) => messages) => {
    const messages = change(manager.buildSessionProjection().messages);
    const next = await handlers.project(structuredClone(messages), ctx);
    return next?.messages ?? messages;
  };
  const start = () => handlers.fire("session_start", {}, ctx);
  return { send, start, ctx, proposals, writes: () => writes };
}
const answer = async (manager: Manager, options?: Options) =>
  (await harness(manager, options).send()).flatMap((m) =>
    m.role === "toolResult" && m.toolCallId === "edit" ? m.content : [],
  );

test("a saved pending edit without a decision reads as not applied in every later request", async () => {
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
    expect(await answer(manager)).toEqual(text(notApplied));
    later(manager);
    expect(await answer(manager)).toEqual(text(notApplied));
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
    { toolName: "read" },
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

test("an applied edit keeps the outcome that was saved with it", async () => {
  const manager = saved();
  decide(manager, model);
  const first = await answer(manager);
  expect(first).toEqual(applied("exclude (1 Bash pair, confirmed)"));
  later(manager);
  expect(await answer(manager)).toEqual(first);
  // Neither an undo nor a reset rewrites what happened then.
  decide(manager, { action: "restore" });
  expect(await answer(manager)).toEqual(first);
  manager.append({
    type: "custom",
    customType: kind,
    data: { v: 1, action: "reset" },
  });
  expect(await answer(manager)).toEqual(first);
  const summary = saved({ command: "pictx summarize id-1 Passed" });
  decide(summary, {
    ...model,
    authorization: "automatic",
    action: "summary",
    text: "Passed",
  });
  expect(await answer(summary)).toEqual(
    applied("summary (1 Bash pair, automatic)"),
  );
});

test("only the model's own matching decision counts as approval", async () => {
  // Saved by a version that did not record who allowed it, or for another call.
  for (const [command, data] of [
    ["pictx exclude id-1", { origin: "model" }],
    ["pictx exclude id-9", model],
    ["pictx restore id-1", model],
    // An exported copy holds summaries only.
    ["pictx apply", model],
  ] as const) {
    const manager = saved({ command });
    decide(manager, data);
    if (!("authorization" in data)) {
      // Current replay refuses such a record until a reset retires it.
      manager.append({
        type: "custom",
        customType: kind,
        data: { v: 1, action: "reset" },
      });
    }
    later(manager);
    expect(await answer(manager)).toEqual(text(pendingResult));
  }
  // The operator's own edit after a decline does not approve the proposal.
  const manual = saved();
  decide(manual);
  later(manual);
  expect(await answer(manual)).toEqual(text(notApplied));
});

// The saved text of both pairs, as one group.
function group(manager: Manager) {
  const { pairs } = readView(manager);
  const digest = (id: string) => required(pairs.get(id)).digest;
  const targets = [
    { id: "id-1", digest: digest("id-1") },
    { id: "id-3", digest: digest("id-3"), text: "Passed" },
  ];
  manager.append({
    type: "custom",
    customType: kind,
    data: { v: 3, action: "tidy", ...model, targets },
  });
}

const tidy = async (json: string) => {
  const manager = saved({ command: `pictx tidy ${json}` });
  group(manager);
  later(manager);
  return answer(manager);
};

test("a group counts only for a command with the same IDs, order and texts", async () => {
  for (const json of [
    '["id-1",["id-3","Passed"]]',
    String.raw`[ "\u0069d-1", ["id-3", "P\u0061ssed"] ]`,
  ]) {
    expect(await tidy(json)).toEqual(applied("tidy (2 Bash pairs, confirmed)"));
  }
  for (const json of [
    '[["id-3","Passed"],"id-1"]',
    '["id-1",["id-3","Failed"]]',
    '["id-1","id-3"]',
    '[["id-1"],["id-3","Passed"]]',
    '["id-1",["id-3","Passed","id-3"]]',
    '["id-1",["id-9","Passed"]]',
    '["id-1",["id-3","Passed"],"id-5"]',
    '["id-1"',
    '{"id-1":"id-3"}',
  ]) {
    expect(await tidy(json)).toEqual(text(pendingResult));
  }
});

test("a single edit counts only for its own ID and text", async () => {
  const summary = { ...model, action: "summary", text: "see id-1" };
  for (const [command, expected] of [
    [
      "pictx summarize id-1 see id-1",
      applied("summary (1 Bash pair, confirmed)"),
    ],
    ["pictx summarize id-3 see id-1", text(pendingResult)],
    ["pictx summarize id-1 see id-3", text(pendingResult)],
    [
      'pictx tidy [["id-1","see id-1"]]',
      applied("summary (1 Bash pair, confirmed)"),
    ],
    ['pictx tidy [["id-1","see id-3"]]', text(pendingResult)],
    ['pictx tidy ["id-1"]', text(pendingResult)],
    ["pictx apply", applied("summary (1 Bash pair, confirmed)")],
  ] as const) {
    const manager = saved({ command });
    decide(manager, summary);
    later(manager);
    expect(await answer(manager)).toEqual([...expected]);
  }
});

test("a later use of the same call ID leaves each outcome as it was", async () => {
  for (const approve of [true, false]) {
    const manager = saved();
    if (approve) {
      decide(manager, model);
    }
    const first = await answer(manager);
    const again = { ...call, id: "edit", arguments: { command: "echo 7" } };
    later(manager);
    manager.append({
      type: "message",
      message: { ...assistant, content: [again] },
    });
    const seven = { ...result, toolCallId: "edit", content: text("7") };
    manager.append({ type: "message", message: seven });
    expect(await answer(manager)).toEqual([...first, ...text("7")]);
    // Even a second edit, equal in every byte, does not share the first text.
    const [message] = manager
      .getBranch()
      .flatMap((e) =>
        e.type === "message" &&
        e.message.role === "toolResult" &&
        Bun.deepEquals(e.message.content, text(pendingResult))
          ? [e.message]
          : [],
      );
    const edit = { ...call, id: "edit", arguments: { command: "pictx apply" } };
    manager.append({
      type: "message",
      message: { ...assistant, content: [edit] },
    });
    manager.append({ type: "message", message: required(message) });
    expect(await answer(manager)).toEqual([
      ...first,
      ...text("7"),
      ...text(pendingResult),
    ]);
  }
});

const change = (messages: Messages) => messages.slice(1);
test("only an outcome text at stake gives no warning when requests differ", async () => {
  for (const approve of [false, true]) {
    const manager = saved();
    if (approve) {
      decide(manager, model);
    }
    later(manager);
    const notes: Array<string> = [];
    const live = harness(manager, { notes });
    const { messages } = manager.buildSessionProjection();
    live.start();
    expect(await live.send(change)).toEqual(change(messages));
    // An active edit that cannot be applied is still reported.
    expect(notes).toHaveLength(approve ? 1 : 0);
  }
});

test("an outcome stays on its own branch", async () => {
  const declined = saved();
  const approved = saved();
  decide(approved, model);
  const early = start();
  for (const manager of [declined, approved, early]) {
    later(manager);
  }
  expect(await answer(declined)).toEqual(text(notApplied));
  expect(await answer(approved)).toEqual(
    applied("exclude (1 Bash pair, confirmed)"),
  );
  const sent = JSON.stringify(await harness(early).send());
  expect(sent).not.toMatch(/Not applied|Applied at/u);
});

// Offers a proposal and saves its pending result, as Pi does.
async function propose(options: Options) {
  const manager = start();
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
    expect(first.at(-1)).toMatchObject({ content: text(notApplied) });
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
  expect((await first).at(-1)).toMatchObject({ content: text(notApplied) });
});
