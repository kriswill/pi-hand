// A provider may use a tool call ID again. An edit saved before that stays.
import { expect, test } from "bun:test";
import { response } from "../src/context/batch.ts";
import { setupContext } from "../src/context/commands.ts";
import { snapshot } from "../src/context/picker.ts";
import { discovery } from "../src/context/pictx.ts";
import { kind, omittedOutput, readView } from "../src/context/projection.ts";
import { parse } from "../src/context/proposal-parser.ts";
import { canRecall } from "../src/context/recall.ts";
import { pair, result, state, stop, user } from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";
import type { Message } from "./session-entry.ts";

type Manager = ReturnType<typeof state>;
const text = (value: string) => [{ type: "text" as const, text: value }];
const say = (manager: Manager, ...messages: Array<Message>) => {
  for (const message of messages) {
    manager.append({ type: "message", message });
  }
};
// id-1 and id-2 are command A, id-3 and id-4 command B, id-5 and id-6 C.
const start = (first: Array<Message> = pair("a", "Build")) =>
  state([
    user,
    ...first,
    ...pair("b", "Test"),
    ...pair("c", "Lint"),
    stop,
    user,
  ]);
// A later command gets the ID of an earlier one.
const reuse = (manager: Manager, id = "a") =>
  say(
    manager,
    required(pair(id, "Deploy")[0]),
    { ...result, toolCallId: id, content: text("LATER") },
    stop,
    user,
  );
const save = (manager: Manager, data: unknown) =>
  manager.append({ type: "custom", customType: kind, data });
const target = (manager: Manager, id: string) => ({
  id,
  digest: required(readView(manager).pairs.get(id)).digest,
});
const omit = (manager: Manager, id = "id-1", more: object = {}) =>
  save(manager, { v: 1, ...target(manager, id), action: "exclude", ...more });
const shorten = (manager: Manager, id: string) =>
  omit(manager, id, { action: "summary", text: "Passed" });
const model = { origin: "model", authorization: "confirmed" };
const tidy = (manager: Manager) =>
  save(manager, {
    v: 3,
    action: "tidy",
    ...model,
    targets: [
      target(manager, "id-1"),
      { ...target(manager, "id-3"), text: "Passed" },
    ],
  });
const summary = (by: string) => text(`[${by} summary of Bash output] Passed`);

// The extension as Pi loads it, new for each use, and all that it says.
function open(manager: Manager) {
  const handlers = hooks();
  const notes: Array<string> = [];
  const asked: Array<string> = [];
  let writes = 0;
  const pi = api({
    on: handlers.on,
    getFlag: () => true,
    getActiveTools: () => ["bash"],
    appendEntry(_: string, data: unknown) {
      writes++;
      save(manager, data);
    },
  });
  const ctx = context({
    mode: "rpc",
    signal: undefined,
    model: undefined,
    sessionManager: manager,
    hasUI: true,
    isIdle: () => true,
    isProjectTrusted: () => true,
    hasPendingMessages: () => false,
    ui: {
      notify: (note) => notes.push(note),
      setStatus() {},
      confirm: (title, message) => {
        asked.push(`${title}\n${message}`);
        return Promise.resolve(true);
      },
      input: (title: string, challenge = "") => {
        asked.push(title);
        return Promise.resolve(response(challenge, title));
      },
    },
  });
  const command = setupContext(pi, () => true);
  handlers.fire("session_start", {}, ctx);
  const send = async () => {
    const { messages } = manager.buildSessionProjection();
    const next = await handlers.project(structuredClone(messages), ctx);
    return next?.messages ?? messages;
  };
  const run = async (args: string) => {
    notes.length = 0;
    asked.length = 0;
    await command(args, ctx);
    return notes.join("\n");
  };
  return { send, run, notes, asked, writes: () => writes, ctx, pi };
}
// The next request holds all originals but those that are gone, by entry ID,
// and one result with another text.
async function sends(
  manager: Manager,
  gone: Array<string> = [],
  changed?: [id: string, content: ReturnType<typeof text>],
) {
  const { send, notes } = open(manager);
  const sent = await send();
  expect(notes).toEqual([]);
  const expected = readView(manager)
    .rows.filter(({ id }) => !gone.includes(id))
    .map(({ id, message }) =>
      id === changed?.[0] ? { ...message, content: changed[1] } : message,
    );
  expect(sent).toEqual(expected);
  return sent;
}
const both = ["id-1", "id-2"];
// One command, then command A, whose ID may be the same.
const two = (first: string) =>
  state([
    user,
    ...pair(first, "First"),
    stop,
    user,
    ...pair("a", "Build"),
    stop,
    user,
  ]);

test("an omission and a summary stay when a later command gets the ID", async () => {
  const manager = start();
  omit(manager);
  shorten(manager, "id-3");
  await sends(manager, both, ["id-4", summary("Manual")]);
  for (const id of ["a", "a", "b"]) {
    reuse(manager, id);
    const sent = await sends(manager, both, ["id-4", summary("Manual")]);
    expect(sent.slice(-4, -2)).toEqual([
      required(pair(id, "Deploy")[0]),
      { ...result, toolCallId: id, content: text("LATER") },
    ]);
  }
});

test("a summary of the command whose ID came up again stays", async () => {
  const manager = start();
  shorten(manager, "id-1");
  reuse(manager);
  await sends(manager, [], ["id-2", summary("Manual")]);
});

test("a group stays whole when one of its IDs came up again", async () => {
  const manager = start();
  tidy(manager);
  reuse(manager);
  await sends(manager, both, ["id-4", summary("Model")]);
});

test("a reply with text beside the command stays, without its output", async () => {
  const [reply, output] = pair("a", "Build");
  if (reply?.role !== "assistant" || output?.role !== "toolResult") {
    throw Error("Unexpected fixture");
  }
  const content = [...text("Let me look."), ...reply.content];
  const manager = start([{ ...reply, content }, output]);
  omit(manager);
  reuse(manager);
  await sends(manager, [], ["id-2", text(omittedOutput)]);
});

test("an ID from before a compaction does not count against a later edit", async () => {
  const manager = start();
  omit(manager);
  reuse(manager);
  manager.append({
    type: "compaction",
    firstKeptEntryId: required(manager.getLeafId()),
    summary: "SUMMARY",
    tokensBefore: 100,
  });
  // The old edit is retired, as always.
  await sends(manager);
  const at = manager.getBranch().length;
  reuse(manager);
  omit(manager, `id-${at}`);
  reuse(manager);
  await sends(manager, [`id-${at}`, `id-${at + 1}`]);
});

test("undo and restore take a single edit back, and nothing does it again", async () => {
  for (const args of ["undo", "restore id-1"]) {
    for (const edit of [omit, shorten]) {
      const manager = start();
      edit(manager, "id-1");
      reuse(manager);
      const { run } = open(manager);
      expect(await run("list")).toMatch(/id-1 .* · restore only/u);
      expect(await run(args)).toContain("Context saved: restore id-1");
      await sends(manager);
      expect(await run("undo")).toBe("No decision to undo");
      for (const again of ["exclude", "restore", "inspect"]) {
        expect(await run(`${again} id-1`)).toContain("Protected or unknown");
      }
      expect(await run("list")).toMatch(/id-1 .* protected/u);
    }
  }
});

test("an undo never puts an earlier edit back, but restore still works", async () => {
  const manager = start();
  shorten(manager, "id-1");
  omit(manager);
  reuse(manager);
  const { run } = open(manager);
  expect(await run("undo")).toBe("No decision to undo");
  expect(await run("restore id-1")).toContain("Context saved");
  await sends(manager);
});

test("undo and restore take a whole group back, and nothing does it again", async () => {
  for (const args of ["undo", "restore id-1", "restore id-3"]) {
    const manager = start();
    tidy(manager);
    reuse(manager);
    const { run } = open(manager);
    expect(await run(args)).toBe("Context saved: batch restore (2)");
    await sends(manager);
    expect(await run("undo")).toBe("No decision to undo");
  }
});

test("only a restore that cannot be undone says so, before and after", async () => {
  const final = "This restore cannot be undone: ";
  for (const args of ["undo", "restore id-1"]) {
    for (const again of [false, true]) {
      const manager = start();
      omit(manager);
      if (again) {
        reuse(manager);
      }
      const { run, asked } = open(manager);
      expect(await run(args)).toBe(
        `Context saved: restore id-1${again ? "" : " · /hand context undo"}`,
      );
      expect(asked).toEqual([
        [
          `${args === "undo" ? "Undo: " : ""}Restore ‹Build›?`,
          "Now: Omitted. Call + result: ~0 → ~13 tokens",
          "The model gets the original command and output again.",
          ...(again ? [`${final}its call ID came up again.`] : []),
        ].join("\n"),
      ]);
    }
  }
  // One reused ID is enough, whichever member the restore names.
  for (const args of ["undo", "restore id-1", "restore id-3"]) {
    for (const again of [false, true]) {
      const manager = start();
      tidy(manager);
      if (again) {
        reuse(manager);
      }
      const { run, asked } = open(manager);
      expect(await run(args)).toBe("Context saved: batch restore (2)");
      expect(asked).toEqual([
        [
          "Operator reversal: Restore ALL 2 Bash pairs in requests?",
          "Untrusted descriptions:",
          'id-1 + id-2 (3 B) "Build"',
          'id-3 + id-4 (3 B) "Test"',
          "6 original output bytes, not net savings. History stays intact.",
          again
            ? `One decision. ${final}a call ID came up again. Type yes to confirm.`
            : "One decision. /hand context undo reverses the group. Type yes to confirm.",
        ].join("\n"),
      ]);
      expect(await run("undo")).toBe(
        again ? "No decision to undo" : "Context saved: batch tidy (2)",
      );
    }
  }
});

test("the Studio offers only restore, and nothing afterwards", () => {
  const manager = start();
  shorten(manager, "id-1");
  reuse(manager);
  const entry = () => {
    const view = readView(manager);
    const { entries, undo } = snapshot(open(manager).ctx, view, "t");
    // The oldest command stands above the first prompt.
    const { actions, summary: shown } = required(entries.at(-2));
    return { undo, actions, summary: shown };
  };
  expect(entry()).toEqual({ undo: true, actions: "r", summary: "Passed" });
  save(manager, readView(manager).undo);
  expect(entry()).toMatchObject({ undo: false, actions: "" });
});

test("the command stays closed to new edits, discovery and recall", async () => {
  const manager = start();
  omit(manager, "id-1", model);
  expect(canRecall(readView(manager), "id-1")).toBe(true);
  reuse(manager);
  const view = readView(manager);
  const later = `id-${manager.getBranch().length - 4}`;
  expect([...view.pairs.keys()]).toEqual(["id-3", "id-5"]);
  expect(canRecall(view, "id-1")).toBe(false);
  // Edited, so not locked. The later command is.
  expect(["id-1", "id-2", later].map((id) => view.reasons.get(id))).toEqual([
    undefined,
    undefined,
    "its call ID is not unique",
  ]);
  for (const id of ["id-1", later]) {
    for (const command of [
      `pictx exclude ${id}`,
      `pictx summarize ${id} Passed`,
      `pictx restore ${id}`,
      `pictx tidy ["${id}","id-3"]`,
      `pictx exclude ${id} id-3`,
    ]) {
      expect(parse(view, command, true, true)).toBeUndefined();
    }
  }
  const { run, writes, ctx, pi } = open(manager);
  for (const args of [
    "exclude id-1",
    "summarize id-1 Other",
    "inspect id-1",
    `exclude ${later}`,
    `restore ${later}`,
  ]) {
    expect(await run(args)).toContain("Protected or unknown");
  }
  expect(writes()).toBe(0);
  const page = await discovery(pi)("pictx list", "tool", ctx);
  const shown = required(page.content[0]).text;
  expect(shown).toContain("id-3");
  expect(shown).not.toMatch(/id-1\b/u);
});

// Refused as before: the request goes out unchanged, with a warning.
async function refused(manager: Manager) {
  expect(() => readView(manager)).toThrow("stale context decision");
  const { send, notes } = open(manager);
  expect(await send()).toEqual(manager.buildSessionProjection().messages);
  expect(notes.join("\n")).toContain("Working context unchanged");
}

test("a changed fingerprint and a native edit of the result are still refused", async () => {
  const forged = start();
  omit(forged, "id-1", { digest: "0".repeat(64) });
  reuse(forged);
  await refused(forged);
  for (const targetId of ["id-1", "id-2"]) {
    const changed = start();
    omit(changed);
    reuse(changed);
    const replacement = { content: "native" };
    changed.append({ type: "context_edit", targetId, replacement });
    await refused(changed);
  }
});

test("an ID used twice before the decision was saved is still refused", async () => {
  // Before the edited command, and after it.
  const before = two("a");
  save(before, { v: 1, ...target(two("z"), "id-5"), action: "exclude" });
  await refused(before);
  const single = start();
  const { digest } = target(single, "id-1");
  reuse(single);
  save(single, { v: 1, id: "id-1", digest, action: "exclude" });
  await refused(single);
  // Only the latest edit counts, also if an earlier one was in time.
  const twice = start();
  omit(twice);
  reuse(twice);
  await sends(twice, both);
  save(twice, { v: 1, id: "id-1", digest, action: "summary", text: "Late" });
  await refused(twice);
  // Nor can it name another target, to pass for that target's edit.
  const borrowed = start();
  omit(borrowed);
  reuse(borrowed);
  const targets = [target(borrowed, "id-3")];
  save(borrowed, { v: 1, id: "id-1", digest, action: "exclude", targets });
  await refused(borrowed);
  const group = start();
  const members = [target(group, "id-1"), target(group, "id-3")];
  reuse(group);
  save(group, { v: 2, action: "exclude", ...model, targets: members });
  await refused(group);
});
