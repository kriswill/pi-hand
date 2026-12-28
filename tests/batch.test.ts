import { required } from "./required.ts";
import { objectJSON } from "../src/values.ts";
import { hooks as listeners } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";
import { appender, conversation } from "./session-entry.ts";

import { discovery } from "../src/context/pictx.ts";
import { impact } from "../src/context/impact.ts";
import { expect, test } from "bun:test";
import { buildSessionProjection } from "@earendil-works/pi-coding-agent";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { response } from "../src/context/batch.ts";
import type { Batch } from "../src/context/batch.ts";
import { setupContext } from "../src/context/commands.ts";
import { kind, readView, resetDecision } from "../src/context/projection.ts";
import { askWaiting } from "../src/hold.ts";
import { setupProposals } from "../src/context/proposals.ts";

function history(count = 5) {
  const entries: Array<SessionEntry> = [];
  const append = appender(entries, "s");
  const message = conversation(append);
  const user = { role: "user", content: "keep" } as const;
  const tool = (id: string, command: string) =>
    message({
      role: "assistant",
      stopReason: "toolUse",
      content: [
        {
          type: "toolCall",
          name: "bash",
          id,
          arguments: { command, description: `Description ${id}` },
        },
      ],
    });
  const result = (toolCallId: string, text: string) =>
    message({
      role: "toolResult",
      toolName: "bash",
      toolCallId,
      content: [{ type: "text", text }],
      isError: false,
    });
  message(user);
  for (let i = 0; i < count; i++) {
    const id = String.fromCharCode(97 + i);
    tool(id, "printf sample");
    result(id, "output");
  }
  message({ role: "assistant", stopReason: "stop", content: [] });
  message(user);
  const manager = {
    getSessionId: () => "session",
    getLeafId: () => required(entries.at(-1)).id,
    getBranch: () => entries,
    getEntry: (id: string) => entries.find((e) => e.id === id),
    buildSessionProjection: () => buildSessionProjection(entries),
  };
  const { pairs } = readView(manager);
  const target = (id: string) => ({
    id,
    digest: required(pairs.get(id)).digest,
  });
  const group = (...ids: Array<string>): Batch => ({
    v: 2,
    action: "exclude",
    origin: "model",
    authorization: "confirmed",
    targets: ids.map(target),
  });
  const record = (data: unknown) =>
    append({ type: "custom", customType: kind, data });
  const view = () => readView(manager);
  return { manager, append, tool, result, record, group, view, target };
}

test("two groups, unrelated manual edits and whole-unit inverses survive replay; restored members stay protected", async () => {
  const h = history();
  h.record(h.group("s1", "s3"));
  h.record(h.group("s5", "s7"));
  h.record({ v: 1, ...h.target("s9"), action: "summary", text: "retain" });
  let prompts = 0;
  const pi = api({
    on: listeners().on,
    getFlag: () => true,
    appendEntry: (_: string, d: unknown) => h.record(d),
  });
  const command = setupContext(pi, () => true);
  const ctx = context({
    signal: undefined,
    model: undefined,
    mode: "rpc",
    hasUI: true,
    isIdle: () => true,
    isProjectTrusted: () => true,
    hasPendingMessages: () => false,
    sessionManager: h.manager,
    ui: {
      notify() {},
      setStatus() {},
      input: async (text: string, c: string) => {
        prompts++;
        return response(c, text);
      },
    },
  });
  await command("summarize s3 individual", ctx);
  await command("restore s3", { ...ctx, mode: "tui" });
  // Nor while prompts wait in the client.
  const { promise, resolve } = Promise.withResolvers<string>();
  // The question after that stays open.
  const open = Promise.withResolvers<string>().promise;
  const answers = [promise];
  const input = () => answers.shift() ?? open;
  askWaiting(pi, { ...ctx, ui: { ...ctx.ui, input } }, "reload");
  await command("restore s3", ctx);
  resolve("clear");
  await promise;
  await Promise.resolve();
  expect(prompts).toBe(0);
  await command("restore s3", ctx);
  expect([...h.view().active.keys()]).toEqual(["s5", "s7", "s9"]);
  expect([...h.view().manual]).toEqual(["s9", "s1", "s3"]);
  const inverse = h.view().undo;
  await command("undo", ctx);
  expect(h.view().active.size).toBe(5);
  await command("undo", ctx);
  expect(prompts).toBe(3);
  expect(h.view().active.size).toBe(3);
  h.record({ v: 1, ...h.target("s1"), action: "exclude" });
  h.record(inverse);
  expect(h.view).toThrow();
  h.record(resetDecision);
  expect(h.view().active.size).toBe(0);
});

test("invalid, overlapping, split or stale active groups fail closed; retired members do not invalidate unrelated edits", () => {
  const h = history();
  const group = h.group("s1", "s3");
  for (const bad of [
    h.group("s1", "s1"),
    h.group("s1"),
    h.group("s1", "s3", "s5", "s7"),
    { ...group, authorization: "delegated" },
    { ...group, action: "restore" },
    { ...group, targets: [null, null] },
  ]) {
    h.record(bad);
    expect(h.view).toThrow();
    h.record(resetDecision);
  }
  for (const bad of [
    h.group("s1", "s5"),
    { v: 1, ...h.target("s1"), action: "restore" },
  ]) {
    h.record(group);
    h.record(bad);
    expect(h.view).toThrow();
    h.record(resetDecision);
  }
  h.record(group);
  const undo = required(h.view().undo);
  h.record({ ...undo, targets: [...group.targets].reverse() });
  expect(h.view).toThrow();
  h.record(resetDecision);
  h.record(group);
  const restore = h.view().undo;
  h.append({
    type: "context_edit",
    targetId: "s2",
    replacement: { content: "changed" },
  });
  expect(h.view).toThrow();
  h.record(restore);
  expect(h.view().undo).toBeUndefined();
  h.record(h.group("s5", "s7"));
  expect(h.view().active.size).toBe(2);
  h.append({
    type: "compaction",
    firstKeptEntryId: "s12",
    summary: "summary",
    tokensBefore: 100,
  });
  expect(h.view().active.size).toBe(0);
});

function batchFixture(mode: string, count: number) {
  const h = history(count);
  const handlers = listeners();
  const controller = new AbortController();
  const notices: Array<string> = [];
  const events: Array<string> = [];
  let queued = false,
    trust = true,
    writes = 0,
    asked = 0;
  const pi = api({
    on: handlers.on,
    getFlag: (name: string) => mode !== name,
    getActiveTools: () => ["bash"],
    appendEntry: (_: string, d: unknown) => {
      writes++;
      h.record(d);
    },
  });
  const p = setupProposals(pi, () => true);
  async function interrupt() {
    if (mode === "queue") {
      queued = true;
    }
    if (mode === "trust") {
      trust = false;
    }
    if (mode === "revoke") {
      await p.permission("revoke", ctx);
      expect(notices.at(-1)).toContain("pending proposal revoked");
    }
    if (mode === "abort") {
      controller.abort();
    }
    if (mode === "branch") {
      h.manager.getSessionId = () => "other";
    }
    if (mode === "arrival") {
      h.append({ type: "custom", customType: "extra" });
    }
    handlers.maybe(mode, ctx);
  }
  const ctx = createContext();
  function createContext() {
    return batchContext(
      mode,
      h,
      controller,
      events,
      notices,
      () => trust,
      () => queued,
      () => asked++,
      interrupt,
    );
  }
  return { h, p, ctx, notices, events, stats: () => ({ asked, writes }) };
}
async function trial(mode: string, ids = "s1 s3 s5", count = 5) {
  const { h, p, ctx, notices, events, stats } = batchFixture(mode, count);
  if (mode === "grant") {
    await p.permission("grant exclude s1", ctx);
    expect(notices.at(-1)).toContain("One exclusion granted: s1");
  }
  if (mode === "manual") {
    h.record({ v: 1, ...h.target("s3"), action: "restore" });
  }
  const cmd = ids.startsWith("[")
    ? "pictx tidy " + ids
    : "pictx exclude " + ids;
  h.tool("propose", cmd);
  const r = await p.offer(cmd, "propose", ctx);
  h.result("propose", mode === "forged" ? "yes" : required(r.content[0]).text);
  const messages = h.manager.buildSessionProjection().messages;
  await p.commit(messages, ctx);
  await p.commit(messages, ctx);
  const { asked, writes } = stats();
  if (ids.startsWith("[")) {
    expect(events.length).toBe(writes);
    if (writes) {
      const { before, after } = objectJSON(required(events[0]));
      if (typeof before !== "number" || typeof after !== "number") {
        throw Error("Missing edit counts");
      }
      expect(before).toBeGreaterThan(after);
    }
  }
  return { asked, writes, active: h.view().active.size };
}

test("batches need a dedicated trusted client, fresh full approval and exactly one write", async () => {
  expect(await trial("yes")).toEqual({ asked: 1, writes: 1, active: 3 });
  for (const mode of [
    "hand-review-v1",
    "hand-client",
    "hand-batch",
    "native",
    "headless",
    "manual",
    "forged",
  ]) {
    expect(await trial(mode)).toEqual({ asked: 0, writes: 0, active: 0 });
  }
  for (const ids of ["s1 s1", "s1 s3 s5 s7", "s1 unknown", "s1 s2"]) {
    expect(await trial("yes", ids)).toEqual({ asked: 0, writes: 0, active: 0 });
  }
  for (const mode of [
    "grant",
    "queue",
    "revoke",
    "abort",
    "branch",
    "arrival",
    "trust",
    "wrong",
    "stale",
    "cancel",
    "session_compact",
    "session_tree",
  ]) {
    expect(await trial(mode)).toEqual({ asked: 1, writes: 0, active: 0 });
  }
});

test("impact distinguishes batch locks from manual recovery and loses positions at checkpoints", () => {
  const h = history();
  const inspect = (cut = false) => {
    const view = h.view();
    return impact(view, required(view.pairs.get("s1")), cut);
  };
  const original = inspect();
  h.record(h.group("s1", "s3"));
  expect(inspect()).toMatch(/^exclude; lock: batch.*pair ~0,/);
  h.record(h.view().undo);
  expect(inspect()).toBe(original.replace("lock: none", "lock: manual"));
  expect(inspect(true)).toMatch(/before \?, pair ~[1-9]\d*, after \?/);
  h.record({ v: 1, action: "reset" });
  expect(inspect()).toBe(original);
});

test("status and verify count edited pairs, not approvals", async () => {
  const h = history();
  h.record(h.group("s1", "s3"));
  const ctx = context({
    signal: undefined,
    model: undefined,
    sessionManager: h.manager,
    isProjectTrusted: () => true,
  });
  const helper = discovery(
    api({
      getActiveTools: () => ["bash"],
    }),
  );
  for (const command of ["status", "verify"]) {
    const reply = await helper(`pictx ${command}`, "tool", ctx);
    expect(required(reply.content[0]).text).toContain(
      `${command}: 5 eligible Bash pairs, 2 edited pairs;`,
    );
  }
});

test("review does not suggest splitting a batch or recalling individual members", async () => {
  const { review } = await import("../src/context/review.ts");
  const h = history();
  h.record(h.group("s1", "s3"));
  const options = { proposals: true, recall: 4, checkpoint: false };
  expect(review(h.view(), undefined, options)).toContain(
    "3 unlocked original Bash pairs",
  );
  const member = review(h.view(), "s1", options);
  expect(member).toContain("lock: batch");
  expect(member).not.toMatch(/pictx|attempts left/);
});

test("tidy rejects the whole set on invalid input, stale receipt or denial", async () => {
  const good = '["s1",["s3","one"],["s5","two"],"s7"]';
  expect(await trial("yes", good)).toEqual({ asked: 1, writes: 1, active: 4 });
  for (const mode of [
    "manual",
    "native",
    "hand-batch",
    "forged",
    "cancel",
    "arrival",
    "queue",
    "branch",
    "abort",
  ]) {
    expect((await trial(mode, good)).writes).toBe(0);
  }
  for (const text of [
    '["s1"]',
    '["s1",["s1","dup"]]',
    '["s1",["s3"," "]]',
    String.raw`["s1",["s3","a\nb"]]`,
    '["s1",["s3",null]]',
    '["s1","unknown"]',
    '["s1",{"id":"s3"}]',
    '["s1","s3"] trailing',
  ]) {
    expect(await trial("yes", text)).toEqual({
      asked: 0,
      writes: 0,
      active: 0,
    });
  }
});

test("tidy inverses preserve exact summaries, protect all members and reject tampering", () => {
  const h = history();
  const targets = [h.target("s1"), { ...h.target("s3"), text: "fact" }];
  h.record({
    v: 3,
    action: "tidy",
    origin: "model",
    authorization: "automatic",
    targets,
  });
  const undo = required(h.view().undo);
  h.record(undo);
  expect(h.view().active.size).toBe(0);
  expect(h.view().manual.size).toBe(2);
  h.record(h.view().undo);
  expect(h.view().active.get("s3")).toMatchObject({
    action: "summary",
    text: "fact",
    author: "model",
  });
  h.record({
    ...h.view().undo,
    targets: [targets[0], { ...targets[1], text: "tamper" }],
  });
  expect(h.view).toThrow();
});

for (const version of [2, 3] as const) {
  test(`v${version} admission and replay enforce group boundaries`, async () => {
    const limit = version === 2 ? 3 : 12;
    for (const count of [1, 2, limit, limit + 1]) {
      const ids = Array.from({ length: count }, (_, i) => `s${2 * i + 1}`);
      const valid = count >= 2 && count <= limit;
      const admitted = await trial(
        "yes",
        version === 2 ? ids.join(" ") : JSON.stringify(ids),
        count,
      );
      // One exclusion is a valid individual decision, never a group.
      expect(admitted.active).toBe(
        valid || (version === 2 && count === 1) ? count : 0,
      );
      const h = history(count);
      h.record({
        ...h.group(...ids),
        v: version,
        action: version === 2 ? "exclude" : "tidy",
      });
      if (valid) {
        expect(h.view().active.size).toBe(count);
      } else {
        expect(h.view).toThrow();
      }
    }
  });
}

function batchContext(
  mode: string,
  h: ReturnType<typeof history>,
  controller: AbortController,
  events: Array<string>,
  notices: Array<string>,
  trusted: () => boolean,
  pending: () => boolean,
  asked: () => void,
  interrupt: () => Promise<void>,
) {
  return context({
    mode: mode === "native" ? "tui" : "rpc",
    model: { contextWindow: 100_000 },
    hasUI: mode !== "headless",
    isProjectTrusted: trusted,
    signal: controller.signal,
    hasPendingMessages: pending,
    isIdle: () => false,
    sessionManager: h.manager,
    ui: {
      setStatus: (key: string, data: string) => {
        if (key === "pi-hand:edit-v1") {
          events.push(data);
        }
      },
      notify: (note: string) => notices.push(note),
      input: async (title: string, c: string) => {
        if (title.startsWith("Delegate ONE")) {
          return "yes";
        }
        asked();
        if (mode === "grant") {
          expect(title).toContain("Omit ALL 3");
          return "";
        }
        if (mode === "cancel") {
          return "yes";
        }
        if (mode === "wrong") {
          return response(c, title + "wrong");
        }
        if (mode === "stale") {
          return response("old", title);
        }
        await interrupt();
        return c === "yes" ? "yes" : response(c, title);
      },
    },
  });
}
