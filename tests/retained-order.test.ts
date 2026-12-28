import { expect, test } from "bun:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { kind, readView, resetDecision } from "../src/context/projection.ts";
import { imageTarget } from "../src/context/image-edit.ts";
import { user } from "./context-fixture.ts";
import {
  allow,
  command,
  complete,
  read,
  response,
} from "./retained-fixture.ts";
import { required } from "./required.ts";

function retry(sm: SessionManager) {
  const id = sm.appendMessage({ ...response(30), stopReason: "error" });
  sm.appendContextEdit(id, null);
  return id;
}
function gap(sm: SessionManager, mode: string) {
  let denied = "";
  if (mode === "retry") {
    retry(sm);
  } else if (mode === "private") {
    sm.appendMessage({
      role: "bashExecution",
      command: "echo synthetic",
      output: "synthetic",
      timestamp: 1,
      excludeFromContext: true,
      exitCode: 0,
      cancelled: false,
      truncated: false,
    });
  } else if (mode === "hidden") {
    sm.appendCustomMessageEntry("demo", "synthetic", false);
  } else {
    denied = sm.appendMessage(response(600));
  }
  return { ...allow, permits: (id: string) => id !== denied };
}
for (const mode of ["private", "hidden", "retry", "denied"]) {
  test(`${mode}: completed targets survive, earlier waiting edits and comparisons do not`, () => {
    const { sm, one, targets } = complete(2);
    sm.appendMessage(response(30));
    const other = required(targets[1]);
    sm.appendCustomEntry(kind, { v: 1, ...other, action: "exclude" });
    expect(read(sm).pending.edit).toBe(true);
    const policy = gap(sm, mode);
    expect(read(sm, policy).pending.edit).toBe(false);
    sm.appendCustomEntry(kind, { v: 1, ...one, action: "exclude" });
    expect(read(sm, policy).pending.edit).toBe(true);
    sm.appendMessage(response(80));
    expect(read(sm, policy).samples.at(-1)).toEqual({
      input: 120,
      change: null,
      link: null,
      checkpoint: false,
      edit: true,
    });
    for (const target of [one, other]) {
      sm.appendCustomEntry(kind, { v: 1, ...target, action: "restore" });
      expect(read(sm, policy).pending.edit).toBe(true);
      sm.appendMessage(response(90));
      expect(read(sm, policy).samples.at(-1)?.edit).toBe(true);
    }
  });
  test(`${mode}: image already superseded before gap remains provable`, () => {
    const sm = SessionManager.inMemory();
    sm.appendMessage({
      ...user,
      content: [{ type: "image", mimeType: "image/png", data: "U1lOVEhFVElD" }],
    });
    sm.appendMessage(response(30));
    sm.appendMessage(user);
    sm.appendMessage(response(60));
    const image = required(
      imageTarget(required(readView(sm).rows[0]), 0, true),
    );
    const policy = gap(sm, mode);
    sm.appendCustomEntry(kind, image);
    expect(read(sm, policy).pending.edit).toBe(true);
    sm.appendMessage(response(80));
    expect(read(sm, policy).samples.at(-1)).toMatchObject({
      edit: true,
      change: null,
      link: null,
    });
    sm.appendCustomEntry(kind, { ...image, omit: false });
    expect(read(sm, policy).pending.edit).toBe(true);
  });
}
function interrupted() {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  const a = command(sm, "a");
  const failed = retry(sm);
  sm.appendMessage(response(10));
  sm.appendMessage(user);
  const b = command(sm, "b");
  sm.appendMessage(response(20));
  sm.appendMessage(user);
  const view = readView(sm);
  function target(id: string) {
    return {
      v: 1,
      id,
      digest: required(view.pairs.get(id)).digest,
      action: "exclude",
    };
  }
  return { sm, failed, first: target(a.source), second: target(b.source) };
}
test("valid replay of a retry-interrupted turn cannot mark it or its inverse, but leaves independent evidence intact", () => {
  for (const both of [false, true]) {
    const { sm, first, second } = interrupted();
    if (both) {
      sm.appendCustomEntry(kind, first);
      expect(read(sm).pending.edit).toBe(false);
      sm.appendMessage(response(50));
      expect(read(sm).samples.at(-1)?.edit).toBe(false);
    }
    sm.appendCustomEntry(kind, second);
    expect(read(sm).pending.edit).toBe(true);
    sm.appendMessage(response(60));
    expect(read(sm).samples.at(-1)?.edit).toBe(true);
    if (both) {
      sm.appendCustomEntry(kind, { ...first, action: "restore" });
      expect(read(sm).pending.edit).toBe(false);
      sm.appendCustomEntry(kind, resetDecision);
      expect(read(sm).pending.edit).toBe(false);
    }
  }
});
test("no independent pass after denial or impossible replay even when a reset makes final projection valid", () => {
  for (const mode of [
    "denied",
    "target",
    "retry",
    "invalid",
    "stale",
    "impossible",
  ]) {
    const { sm, failed, first, second } = interrupted();
    const data =
      mode === "invalid"
        ? { v: 99 }
        : mode === "stale"
          ? { ...first, digest: "a".repeat(64) }
          : mode === "impossible"
            ? { ...first, action: "restore" }
            : first;
    const entry = sm.appendCustomEntry(kind, data);
    sm.appendMessage(response(60));
    sm.appendCustomEntry(kind, second);
    sm.appendMessage(response(80));
    sm.appendCustomEntry(kind, resetDecision);
    const denied = { denied: entry, target: first.id, retry: failed };
    const policy = {
      ...allow,
      permits: (id: string) =>
        !(
          (mode === "denied" && id === denied.denied) ||
          (mode === "target" && id === denied.target) ||
          (mode === "retry" && id === denied.retry)
        ),
    };
    const series = read(sm, policy);
    expect(series.samples.slice(-2).map((s) => s.edit)).toEqual([false, false]);
    expect(series.pending.edit).toBe(false);
  }
});

test("a second native edit or a denied cleanup cannot establish independent replay", () => {
  for (const mode of ["duplicate", "denied"]) {
    const { sm, failed, first, second } = interrupted();
    const cleanup = required(
      sm.getBranch().find((e) => e.type === "context_edit"),
    );
    if (mode === "duplicate") {
      sm.appendContextEdit(failed, null);
    }
    sm.appendCustomEntry(kind, first);
    sm.appendMessage(response(60));
    sm.appendCustomEntry(kind, second);
    const series = read(sm, {
      ...allow,
      permits: (id) => mode !== "denied" || id !== cleanup.id,
    });
    expect(series.samples.at(-1)?.edit).toBe(false);
    expect(series.pending.edit).toBe(false);
  }
});
test("a group touching an unattested pair cannot certify its inverse or a dependent reset", () => {
  const { sm, first, second } = interrupted();
  const targets = [first, second].map(({ id, digest }) => ({ id, digest }));
  sm.appendCustomEntry(kind, {
    v: 2,
    action: "exclude",
    origin: "model",
    authorization: "confirmed",
    targets,
  });
  expect(read(sm).pending.edit).toBe(false);
  sm.appendMessage(response(80));
  sm.appendCustomEntry(kind, required(readView(sm).groups.get(second.id)));
  expect(read(sm).pending.edit).toBe(false);
  sm.appendCustomEntry(kind, resetDecision);
  expect(read(sm).pending.edit).toBe(false);
});
