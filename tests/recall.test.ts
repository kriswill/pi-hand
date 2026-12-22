import { labeledReceipt } from "../src/intent.ts";
import { required } from "./required.ts";
import { hooks as listeners } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";
import { appender, conversation } from "./session-entry.ts";

import { expirationEvents } from "./context-events.ts";
import { expect, test } from "bun:test";
import { buildSessionProjection } from "@earendil-works/pi-coding-agent";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { excerpt, selection } from "../src/context/excerpt.ts";
import { setupContext } from "../src/context/commands.ts";
import { recallDestination, setupRecall } from "../src/context/recall.ts";
import { kind, readView } from "../src/context/projection.ts";

test("recall is bounded literal evidence, not a shell or pattern search", () => {
  for (const args of [
    "read a 0:2",
    "read a 1:9",
    "read a 2:1",
    "search a --bad",
    "search a ;echo",
    'search a ""',
    "search a " + "x".repeat(121),
  ]) {
    expect(selection("pictx " + args)).toBeUndefined();
  }
  const query = required(selection("pictx search a [x]"));
  const text = excerpt(
    "other\n" + "\u001b[31m[X]\u001b[0m\u202e!\n".repeat(10),
    query,
  );
  expect(text).toContain('2: "[X] !"');
  expect(text).not.toContain("\u001b");
  expect(text).not.toMatch(/\u202e|10:/);
  expect(text).toEndWith("[truncated]");
  const long = excerpt(
    "🙂".repeat(2000),
    required(selection("pictx read a 1:8")),
  );
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(2048);
  expect(Buffer.from(long).toString()).toBe(long);
  expect(long).toEndWith("[truncated]");
});

type SampleCommand = string | null | Record<string, never>;
type SampleOutput = {
  body: string;
  details?: ReturnType<typeof labeledReceipt>["details"];
};
function writeResult(message: ReturnType<typeof conversation>) {
  return (
    toolCallId: string,
    text: string,
    details?: ReturnType<typeof labeledReceipt>["details"],
  ) =>
    message({
      role: "toolResult",
      toolName: "bash",
      toolCallId,
      details,
      content: [{ type: "text", text }],
      isError: false,
    });
}
function recallLog(
  command: SampleCommand,
  mode: string,
  output: SampleOutput = { body: "DATA" },
) {
  const entries: Array<SessionEntry> = [];
  const append = appender(entries, "e");
  const message = conversation(append);
  const assistant = (id: string, command: SampleCommand) =>
    message({
      role: "assistant",
      stopReason: "toolUse",
      content: [{ type: "toolCall", id, name: "bash", arguments: { command } }],
    });
  const result = writeResult(message);
  message({ role: "user", content: "one" });
  assistant("old", command);
  result("old", output.body, output.details);
  message({ role: "assistant", stopReason: "stop", content: [] });
  message({ role: "user", content: "two" });
  const manager = {
    getSessionId: () => "session",
    getLeafId: () => entries.at(-1)?.id ?? null,
    getBranch: () => entries,
    buildSessionProjection: () => buildSessionProjection(entries),
  };
  const { digest } = required(readView(manager).pairs.get("e1"));
  const d = {
    v: 1,
    id: "e1",
    digest,
    origin: "model",
    authorization: "confirmed",
    action: "exclude",
  };
  const save = (data: object) =>
    append({ type: "custom", customType: kind, data });
  if (mode === "manual") {
    save({ v: 1, id: "e1", digest, action: "exclude" });
  } else if (mode === "summary") {
    save({ ...d, action: "summary", text: "summary" });
  } else {
    save(d);
  }
  if (mode === "restore") {
    save({ ...d, action: "restore" });
  }
  if (mode === "reset") {
    save({ v: 1, action: "reset" });
  }
  return { manager, assistant, result, entries };
}
function recallSetup(
  manager: ReturnType<typeof recallLog>["manager"],
  mode: string,
) {
  const handlers = listeners();
  const pi = api({ on: handlers.on, getActiveTools: () => ["bash"] });
  const model = {
    provider: "fixture",
    id: "test",
    api: "openai-completions",
    baseUrl: "http://127.0.0.1",
  };
  const ctx = context({
    signal: undefined,
    sessionManager: manager,
    model,
    isProjectTrusted: () => true,
    hasPendingMessages: () => false,
  });
  let prompts = 0;
  Object.assign(ctx, {
    hasUI: mode === "confirm",
    ui: {
      input: async () => {
        prompts++;
        return undefined;
      },
    },
  });
  const recall = setupRecall(
    pi,
    () => true,
    () => mode === "confirm",
  );
  setupContext(pi, () => true, undefined, recall);
  const event = (name: string) => handlers.maybe(name, ctx);
  event("session_start");
  return {
    event,
    model: required(ctx.model),
    ctx,
    recall,
    handlers,
    prompts: () => prompts,
  };
}
function harness(
  command: SampleCommand = "echo DATA",
  mode = "exclude",
  output?: SampleOutput,
) {
  const { manager, assistant, result, entries } = recallLog(
    command,
    mode,
    output,
  );
  const { event, model, ctx, recall, handlers, prompts } = recallSetup(
    manager,
    mode,
  );
  async function offer(args = "read e1 1:1", forged = false) {
    const cmd = "pictx " + args,
      id = `c${entries.length}`;
    assistant(id, cmd);
    const r = await recall.offer(cmd, id, ctx);
    result(id, forged ? "bogus" : required(r.content[0]).text);
    return !r.isError;
  }
  async function send(truncate = false) {
    const messages = manager
      .buildSessionProjection()
      .messages.slice(truncate ? 1 : 0);
    const projected = await handlers.project(messages, ctx);
    const tail = projected?.messages?.at(-1);
    const part = tail?.role === "toolResult" ? tail.content[0] : undefined;
    return part?.type === "text" ? part.text : undefined;
  }
  return { event, model, ctx, offer, send, entries, prompts };
}

test("only model-excluded non-helper Bash; reject ambiguous or retired sources", async () => {
  for (const command of [
    "  pictx list",
    "pictx",
    "pictx;echo",
    "\tpictx read x 1:2",
    null,
    {},
    "  ",
  ]) {
    expect(await harness(command).offer()).toBe(false);
  }
  for (const mode of ["manual", "summary", "restore", "reset"]) {
    expect(await harness("echo DATA", mode).offer()).toBe(false);
  }
});

test("exact retry reuses a slot; repeated searches, misses and out-of-range reads count across navigation", async () => {
  const h = harness();
  expect(await h.offer()).toBe(true);
  const first = await h.send();
  expect(first).toContain("DATA");
  expect(await h.send()).toBe(first);
  h.event("session_tree");
  expect(await h.send()).not.toContain("DATA");
  for (const cmd of ["search e1 MISS", "search e1 MISS", "read e1 5:7"]) {
    expect(await h.offer(cmd)).toBe(true);
    expect(await h.send()).toMatch(/0 matching|No lines/);
  }
  expect(await h.offer()).toBe(false);
});

test("recall drops on change, forged receipt or unverified copy, without changing decisions", async () => {
  for (const change of [
    ...expirationEvents,
    "model_select",
    "provider",
    "queue",
    "forged",
    "truncate",
    "abort",
    "trust",
  ]) {
    const h = harness();
    expect(await h.offer(undefined, change === "forged")).toBe(true);
    if (change === "provider") {
      h.model.provider = "other";
    } else if (change === "queue") {
      h.ctx.hasPendingMessages = () => true;
    } else if (change === "trust") {
      h.ctx.isProjectTrusted = () => false;
    } else if (change === "abort") {
      Object.assign(h.ctx, { signal: AbortSignal.abort() });
    } else {
      h.event(change);
    }
    expect((await h.send(change === "truncate")) ?? "").not.toContain("DATA");
    expect((await h.send()) ?? "").not.toContain("DATA");
    expect(h.entries.filter((e) => e.type === "custom")).toHaveLength(1);
  }
});

test("no hint destination, acceptance or delivery for virtual or unresolved routing", async () => {
  for (const missing of [
    { api: "pi-virtual" },
    { api: "" },
    { provider: "" },
    { baseUrl: "" },
    { id: "" },
  ]) {
    const h = harness();
    expect(await h.offer()).toBe(true);
    Object.assign(h.model, missing);
    expect(recallDestination(h.ctx)).toBeUndefined();
    expect(await h.send()).not.toContain("DATA");
    expect(await h.offer()).toBe(false);
  }
});

test("recall timeout survives agent continuation until settlement", async () => {
  const h = harness("echo DATA", "confirm");
  expect(await h.offer()).toBe(false);
  h.event("agent_start");
  expect(await h.offer()).toBe(false);
  expect(h.prompts()).toBe(1);
  h.event("agent_settled");
  expect(await h.offer()).toBe(false);
  expect(h.prompts()).toBe(2);
});

test("recall selects actual output, not the labeled receipt; legacy text is literal", async () => {
  const purpose = "Check whether QZ791 was retired";
  const labeled = (text: string) =>
    labeledReceipt(text, purpose, "Exit code: 0 · 0.001s", false);
  const empty = labeled("");
  const h = harness("true", "exclude", empty);
  expect(await h.offer("search e1 QZ791")).toBe(true);
  expect(await h.send()).toBe("0 matching lines.");
  expect(await h.offer("read e1 1:8")).toBe(true);
  expect(await h.send()).toBe("No lines in range.");
  const real = harness(
    "printf fixture",
    "exclude",
    labeled("first\nQZ791 active"),
  );
  expect(await real.offer("search e1 QZ791")).toBe(true);
  expect(await real.send()).toEndWith('2: "QZ791 active"');
  expect(await real.offer("read e1 1:8")).toBe(true);
  expect(await real.send()).toEndWith('1: "first"\n2: "QZ791 active"');
  for (const original of [{ body: empty.body }, labeled(empty.body)]) {
    const lookalike = harness("printf fixture", "exclude", original);
    expect(await lookalike.offer("search e1 QZ791")).toBe(true);
    expect(await lookalike.send()).toEndWith(
      `1: ${JSON.stringify(empty.body)}`,
    );
  }
  expect(await harness("true", "manual", empty).offer()).toBe(false);
});
