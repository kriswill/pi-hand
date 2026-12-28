import { expect, test } from "bun:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { imageTarget } from "../src/context/image-edit.ts";
import { kind, readView } from "../src/context/projection.ts";
import { user } from "./context-fixture.ts";
import {
  allow,
  complete,
  invocation,
  output,
  read,
  response,
} from "./retained-fixture.ts";
import { required } from "./required.ts";

const both = { checkpoint: true, edit: true };
const neither = { checkpoint: false, edit: false };
function setup(checkpoint = true, edit = true) {
  const { sm, one } = complete();
  sm.appendMessage(response(30));
  if (checkpoint) {
    sm.appendCompaction("tail", required(sm.getBranch()[0]).id, 500);
  }
  if (edit) {
    sm.appendCustomEntry(kind, { v: 1, ...one, action: "exclude" });
  }
  return { sm, one };
}
test("kept boundaries authorize immediate post-checkpoint omission and later restore, without a cross-checkpoint link or change", () => {
  const { sm, one } = setup();
  expect(readView(sm).active.has(one.id)).toBe(true);
  expect(read(sm).pending).toEqual(both);
  sm.appendMessage(response(70));
  expect(read(sm).samples.at(-1)).toEqual({
    ...both,
    input: 110,
    change: null,
    link: null,
  });
  sm.appendMessage(user);
  sm.appendCustomEntry(kind, { v: 1, ...one, action: "restore" });
  expect(read(sm).pending.edit).toBe(true);
  sm.appendMessage(response(80));
  expect(read(sm).samples.at(-1)).toMatchObject({
    checkpoint: false,
    edit: true,
    change: 10,
  });
});
test("a retained group and image can be edited immediately after a checkpoint", () => {
  const { sm, targets, one } = complete(2);
  sm.appendCompaction("tail", required(sm.getBranch()[0]).id, 500);
  sm.appendCustomEntry(kind, {
    v: 2,
    action: "exclude",
    origin: "model",
    authorization: "confirmed",
    targets,
  });
  expect(read(sm).pending).toEqual(both);
  sm.appendMessage(response(70));
  sm.appendCustomEntry(kind, required(readView(sm).groups.get(one.id)));
  expect(read(sm).pending.edit).toBe(true);
  const m = SessionManager.inMemory();
  const first = m.appendMessage({
    ...user,
    content: [{ type: "image", mimeType: "image/png", data: "U1lOVEhFVElD" }],
  });
  m.appendMessage(response(30));
  m.appendMessage(user);
  const target = required(imageTarget(required(readView(m).rows[0]), 0, true));
  m.appendCompaction("tail", first, 500);
  m.appendCustomEntry(kind, target);
  expect(read(m).pending).toEqual(both);
  m.appendMessage(response(70));
  expect(read(m).samples.at(-1)).toMatchObject(both);
  m.appendCustomEntry(kind, { ...target, omit: false });
  expect(read(m).pending.edit).toBe(true);
});
test("no edit proof from a partial turn or either missing user boundary", () => {
  const { sm } = setup();
  const users = sm
    .getBranch()
    .filter((e) => e.type === "message" && e.message.role === "user");
  expect(users).toHaveLength(2);
  for (const hidden of users) {
    expect(
      read(sm, { ...allow, permits: (id) => id !== hidden.id }).pending.edit,
    ).toBe(false);
  }
  const truncated = complete();
  truncated.sm.appendCompaction("cut", truncated.one.id, 500);
  expect(readView(truncated.sm).pairs.has(truncated.one.id)).toBe(false);
});
function shell(sm: SessionManager, excludeFromContext: boolean) {
  return sm.appendMessage({
    role: "bashExecution",
    command: "echo PRIVATE",
    output: "PRIVATE",
    timestamp: 1,
    excludeFromContext,
    exitCode: 0,
    cancelled: false,
    truncated: false,
  });
}
const visible = {
  model: (m: SessionManager) => m.appendModelChange("fixture", "new"),
  operator: (m: SessionManager) => shell(m, false),
  system: (m: SessionManager) =>
    m.appendMessage({ role: "system", content: "PRIVATE", timestamp: 1 }),
  extension: (m: SessionManager) =>
    m.appendCustomMessageEntry("demo", "PRIVATE", true),
};
for (const [name, append] of Object.entries(visible)) {
  test(`permitted ${name} ends comparison, not pending or attached event order`, () => {
    for (const flags of [
      both,
      { ...neither, edit: true },
      { ...neither, checkpoint: true },
    ]) {
      const { sm } = setup(flags.checkpoint, flags.edit);
      append(sm);
      expect(read(sm).pending).toEqual(flags);
      sm.appendMessage(response(70));
      expect(read(sm).samples.at(-1)).toEqual({
        ...flags,
        input: 110,
        change: null,
        link: null,
      });
    }
  });
  test(`denied ${name} clears both events`, () => {
    const { sm } = setup();
    const denied = append(sm);
    const policy = { ...allow, permits: (id: string) => id !== denied };
    expect(read(sm, policy).pending).toEqual(neither);
    sm.appendMessage(response(70));
    expect(read(sm, policy).samples.at(-1)).toEqual({
      ...neither,
      input: 110,
      change: null,
      link: null,
    });
  });
}
test("private shell, hidden extension, native removal, replacement and retry all clear pending marks", () => {
  for (const mode of ["private", "hidden", "removed", "replaced", "retry"]) {
    const { sm } = setup();
    if (mode === "private") {
      shell(sm, true);
    } else if (mode === "hidden") {
      sm.appendCustomMessageEntry("demo", "PRIVATE", false);
    } else if (mode === "retry") {
      const id = sm.appendMessage({ ...response(30), stopReason: "error" });
      sm.appendContextEdit(id, null);
    } else {
      const id = visible.extension(sm);
      sm.appendContextEdit(
        id,
        mode === "removed" ? null : { content: "PRIVATE" },
      );
    }
    expect(read(sm).pending).toEqual(neither);
    sm.appendMessage(response(70));
    expect(read(sm).samples.at(-1)).toEqual({
      ...neither,
      input: 110,
      change: null,
      link: null,
    });
  }
});
test("route differences block comparison and preview without transporting names; legacy replies still compare", () => {
  for (const [a, b, ok] of [
    ["routeA", "routeB", false],
    ["routeA", "routeA", true],
    [undefined, undefined, true],
    ["routeA", undefined, false],
  ] as const) {
    const sm = SessionManager.inMemory();
    sm.appendMessage(user);
    sm.appendMessage({
      ...invocation("a"),
      usage: response(30).usage,
      responseModel: a,
    });
    sm.appendMessage(output("a"));
    sm.appendMessage({ ...response(70), responseModel: b });
    const series = read(sm);
    expect(series.samples.at(-1)).toEqual({
      ...neither,
      input: 110,
      change: ok ? 40 : null,
      link: ok ? 2 : null,
    });
    expect(JSON.stringify(series)).not.toContain("route");
  }
});

test("known events interrupt even a structurally linkable interval", () => {
  for (const append of Object.values(visible)) {
    const sm = SessionManager.inMemory();
    sm.appendMessage(user);
    sm.appendMessage(invocation("a"));
    sm.appendMessage(output("a"));
    append(sm);
    sm.appendMessage(response(70));
    expect(read(sm).samples.at(-1)).toEqual({
      ...neither,
      input: 110,
      change: null,
      link: null,
    });
  }
});
test("checkpoint clears old decision state even when both target and later user remain", () => {
  const { sm, one } = setup(false, true);
  sm.appendMessage(response(70));
  sm.appendCompaction("tail", required(sm.getBranch()[0]).id, 500);
  expect(readView(sm).active.size).toBe(0);
  sm.appendCustomEntry(kind, { v: 1, ...one, action: "restore" });
  expect(read(sm).pending).toEqual({ ...neither, checkpoint: true });
});
test("a denied user cannot be replaced by a later user to complete a partial turn", () => {
  const { sm, one } = setup(true, false);
  const hidden = required(
    sm
      .getBranch()
      .findLast((e) => e.type === "message" && e.message.role === "user"),
  );
  sm.appendMessage(user);
  sm.appendCustomEntry(kind, { v: 1, ...one, action: "exclude" });
  expect(
    read(sm, { ...allow, permits: (id) => id !== hidden.id }).pending.edit,
  ).toBe(false);
});
