import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  linkSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { contextWorkspace } from "../dev/context-workspace.ts";
import { field, objectJSON } from "../src/values.ts";
import { kind, readView } from "../src/context/projection.ts";
import { expirationEvents } from "./context-events.ts";
import { assistant, call, pair, state, stop, user } from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) {
    clean();
  }
});
async function unused(): Promise<never> {
  throw Error("Unexpected route");
}
// A confirmed model edit, unlike an operator's, stays eligible evidence.
const confirmed = {
  v: 1,
  action: "summary",
  origin: "model",
  authorization: "confirmed",
} as const;
function setup(answer = "yes", during: () => void = () => {}) {
  const manager = state([
    user,
    ...pair("one", "First"),
    ...pair("two", "Second"),
    ...pair("three", "Hidden"),
    stop,
    user,
  ]);
  const digest = (id: string) =>
    required(readView(manager).pairs.get(id)).digest;
  const decide = (id: string, action: string) => {
    const data = { v: 1, id, digest: digest(id), action };
    manager.append({ type: "custom", customType: kind, data });
  };
  const summarize = (id: string, text: string) => {
    const data = { ...confirmed, id, digest: digest(id), text };
    manager.append({ type: "custom", customType: kind, data });
  };
  decide("id-5", "exclude");
  const listeners = hooks();
  const gate = { allowed: true, session: "session" };
  let prompts = 0;
  const ctx = context({
    sessionManager: { ...manager, getSessionId: () => gate.session },
    ui: {
      input: async () => {
        prompts++;
        during();
        return answer;
      },
    },
  });
  const workspace = contextWorkspace(
    api({ on: listeners.on }),
    () => gate.allowed,
  );
  cleanups.push(() => listeners.fire("session_shutdown"));
  let calls = 0;
  const issue = async (command = "pictx export") => {
    const id = `${command} ${calls++}`;
    const content = [{ ...call, id, arguments: { command } }];
    manager.append({ type: "message", message: { ...assistant, content } });
    const reply = await workspace.route(unused, unused)(command, id, ctx);
    const text = required(reply.content[0]).text;
    return { ...reply, text, path: /^(\/.*working\.json): /.exec(text)?.[1] };
  };
  return {
    decide,
    summarize,
    listeners,
    gate,
    ctx,
    issue,
    prompts: () => prompts,
    apply: () => workspace.compile("pictx apply", ctx),
  };
}
function fill(path: string, summary = "Fact") {
  const data = objectJSON(readFileSync(path, "utf8"));
  if (!Array.isArray(data.slots)) {
    throw Error("Missing slots");
  }
  const slots = data.slots.map((slot: unknown) => ({
    id: field(slot, "id"),
    description: field(slot, "description"),
    output: field(slot, "output"),
    summary,
  }));
  writeFileSync(path, JSON.stringify({ ...data, slots }));
}

test("only visible unedited originals reach a private copy, for one attempt", async () => {
  const s = setup();
  const { path = "", text, isError } = await s.issue();
  expect(isError).toBe(false);
  expect(text).toContain("2 of 2 originals");
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
  const raw = readFileSync(path, "utf8");
  expect(raw).not.toMatch(/Hidden|id-5|PRIVATE/);
  fill(path);
  expect(s.apply()).toBe('pictx tidy [["id-1","Fact"],["id-3","Fact"]]');
  expect(existsSync(dirname(path))).toBe(false);
  expect(s.apply()).toBe("");
});

test("a second export keeps the open file and its summaries, and asks nothing", async () => {
  const s = setup();
  const { path = "" } = await s.issue();
  fill(path);
  const filled = readFileSync(path, "utf8");
  const again = await s.issue();
  expect(again.isError).toBe(true);
  expect(again.text).toContain("Finish it first: run pictx apply alone.");
  expect(s.prompts()).toBe(1);
  expect(readFileSync(path, "utf8")).toBe(filled);
  expect(s.apply()).toBe('pictx tidy [["id-1","Fact"],["id-3","Fact"]]');
  expect((await s.issue()).path).toBeDefined();
  expect(s.prompts()).toBe(2);
});

test("each lifecycle event lets a new export start", async () => {
  for (const event of expirationEvents) {
    const s = setup();
    await s.issue();
    s.listeners.fire(event);
    expect((await s.issue()).path).toBeDefined();
    expect(s.prompts()).toBe(2);
  }
});

test("an already summarized result is not offered for export again", async () => {
  const s = setup();
  s.summarize("id-1", "Kept fact");
  const { path = "", text } = await s.issue();
  expect(text).toContain("1 of 1 originals");
  const { slots } = objectJSON(readFileSync(path, "utf8"));
  expect(slots).toEqual([
    { id: "id-3", description: "Second", output: "ONE", summary: null },
  ]);
});

test("each lifecycle event ends the approval and deletes the copy", async () => {
  for (const event of expirationEvents) {
    const s = setup();
    const { path = "" } = await s.issue();
    fill(path);
    s.listeners.fire(event);
    expect(existsSync(dirname(path))).toBe(false);
    expect(s.apply()).toBe("");
  }
});

test("lost permission, another session and changed targets reject the whole file", async () => {
  const changes: Array<(s: ReturnType<typeof setup>) => void> = [
    (s) => {
      s.gate.allowed = false;
    },
    (s) => {
      s.gate.session = "other";
    },
    (s) => s.decide("id-3", "exclude"),
    (s) => s.decide("id-3", "restore"),
  ];
  for (const change of changes) {
    const s = setup();
    const { path = "" } = await s.issue();
    fill(path);
    change(s);
    expect(s.apply()).toBe("");
    expect(existsSync(dirname(path))).toBe(false);
  }
});

test("shared, linked, oversized and over-limit files are refused", async () => {
  const changes: Array<(path: string) => void> = [
    (path) => chmodSync(dirname(path), 0o755),
    (path) => linkSync(path, join(dirname(path), "second")),
    (path) => writeFileSync(path, " ".repeat(1024 * 1024) + "{}"),
    (path) => fill(path, "x".repeat(501)),
    (path) => fill(path, "hidden\u202e"),
  ];
  for (const change of changes) {
    const s = setup();
    const { path = "" } = await s.issue();
    fill(path);
    change(path);
    expect(s.apply()).toBe("");
  }
});

test("a refusal or a change during approval writes nothing", async () => {
  const denied = setup("");
  expect((await denied.issue()).text).toContain("not approved");
  expect((await denied.issue()).text).toContain("declined this run");
  expect(denied.prompts()).toBe(1);
  const holder: { act?: () => void } = {};
  for (const act of ["tree", "gate", "target"]) {
    const s = setup("yes", () => holder.act?.());
    holder.act = () => {
      if (act === "tree") {
        s.listeners.fire("session_tree");
      } else if (act === "gate") {
        s.gate.allowed = false;
      } else {
        s.decide("id-3", "exclude");
      }
    };
    const reply = await s.issue();
    expect(reply.text).toBe("Export expired. Nothing written.");
    expect(reply.path).toBeUndefined();
  }
});

test("without permission both words stay with the ordinary dispatcher", async () => {
  const s = setup();
  s.gate.allowed = false;
  for (const command of ["pictx export", "pictx apply"]) {
    await expect(s.issue(command)).rejects.toThrow("Unexpected route");
  }
  expect(s.prompts()).toBe(0);
});
