import { expect, test } from "bun:test";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { setupContext } from "../src/context/commands.ts";
import { historyClosed } from "../src/context/inspector.ts";
import { kind, readView } from "../src/context/projection.ts";
import { field, objectJSON } from "../src/values.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";
import {
  complete,
  response,
  invocation,
  output,
  command,
  allow,
  read,
} from "./retained-fixture.ts";
import { user } from "./context-fixture.ts";

function select(
  pages: Array<ReturnType<typeof objectJSON>>,
  change: () => void,
  mode: string,
  at: string,
): ReturnType<typeof context>["ui"]["select"] {
  return async (_title, options) => {
    const meta = objectJSON(required(options[0]));
    pages.push(meta);
    if ((meta.page ?? "list") === at) {
      change();
    }
    if (!meta.page) {
      const rows = options.slice(1).map((_, i) => i);
      return mode === "cancel"
        ? undefined
        : `history:${mode === "stale" ? "old" : meta.token}:${mode === "all" ? JSON.stringify(rows) : mode}`;
    }
    if (meta.page === "history") {
      return `preview:${meta.token}:2`;
    }
    if (meta.page === "working" || meta.page === "chart") {
      return `back:${meta.token}`;
    }
    return undefined;
  };
}
const noReading =
  "That reading can't be opened. Press H to load History again.";
function initial() {
  return {
    enabled: true,
    installed: true,
    tools: true,
    restricted: false,
    trusted: true,
    pending: false,
    idle: true,
    attached: true,
  };
}
function host(sm: SessionManager) {
  const events = hooks(),
    abort = new AbortController();
  const state = initial();
  const pi = api({
    on: events.on,
    getFlag: (key) =>
      key === "hand-client"
        ? state.attached
        : key === "hand-read-only" && state.restricted,
    getActiveTools: () => (state.tools ? ["bash"] : []),
  });
  const review = setupContext(
    pi,
    () => state.enabled,
    undefined,
    undefined,
    undefined,
    () => state.installed,
  );
  const notices: Array<string> = [];
  const ctx = {
    ...context({
      mode: "rpc",
      hasUI: true,
      isIdle: () => state.idle,
      hasPendingMessages: () => state.pending,
      isProjectTrusted: () => state.trusted,
      signal: abort.signal,
      ui: { notify: (t) => notices.push(t) },
    }),
    cwd: sm.getCwd(),
    sessionManager: sm,
  };
  const pages: Array<ReturnType<typeof objectJSON>> = [];
  let scans = 0;
  const project = sm.buildSessionProjection.bind(sm);
  sm.buildSessionProjection = (...args) => {
    scans++;
    return project(...args);
  };
  async function run(change = () => {}, mode = "all", at = "history") {
    ctx.ui.select = select(pages, change, mode, at);
    await review("review", ctx);
    return pages.map((p) => p.page ?? "list");
  }
  return {
    // Every sentence the user gets: over the list, or after it has closed.
    said: () => [
      ...pages.flatMap((p) => (p.reason ? [String(p.reason)] : [])),
      ...notices,
    ],
    ctx,
    state,
    run,
    pages,
    abort,
    revision: () => events.fire("session_tree", {}, ctx),
    scans: () => scans,
  };
}
test("ordinary inspector opens once, no history scan or numeric payload", async () => {
  const h = host(complete().sm);
  expect(await h.run(undefined, "cancel")).toEqual(["list"]);
  expect(h.scans()).toBe(1);
  expect(h.pages[0]?.series).toBeUndefined();
});
for (const key of [
  "enabled",
  "installed",
  "tools",
  "restricted",
  "trusted",
  "pending",
  "idle",
  "attached",
] as const) {
  test("no working preview after change to " + key, async () => {
    const h = host(complete().sm);
    expect(
      await h.run(() => {
        h.state[key] = !h.state[key];
      }),
    ).toEqual(["list", "history"]);
    expect(h.said()).toEqual([historyClosed]);
  });
}
test("invalid filter, obsolete snapshot and untrusted or restricted entry open no History", async () => {
  for (const mode of ["[true]", "[-1]", "{}", "[999]", "[0,0]", "["]) {
    const h = host(complete().sm);
    expect(await h.run(undefined, mode)).toEqual(["list", "resume"]);
    expect(h.said()).toEqual([
      "History could not read this list. Press H to try again.",
    ]);
  }
  const old = host(complete().sm);
  expect(await old.run(undefined, "stale")).toEqual(["list"]);
  expect(old.said()).toEqual([historyClosed]);
  for (const key of ["restricted", "installed", "tools", "trusted"] as const) {
    const h = host(complete().sm);
    h.state[key] = !h.state[key];
    expect(await h.run()).toEqual(["list"]);
    expect(h.pages[0]?.history).toBeUndefined();
  }
});
for (const at of ["list", "history", "working", "chart"]) {
  test(
    "recheck revision, abort, leaf, session and same-leaf target at " + at,
    async () => {
      for (const reason of [
        "revision",
        "abort",
        "leaf",
        "session",
        "body",
        "usage",
      ]) {
        const { sm } = complete();
        const h = host(sm);
        const result = await h.run(
          () => {
            if (reason === "revision") {
              h.revision();
            } else if (reason === "abort") {
              h.abort.abort();
            } else if (reason === "leaf") {
              sm.appendMessage(user);
            } else if (reason === "session") {
              sm.getSessionId = () => "changed";
            } else {
              for (const e of sm.getBranch()) {
                if (e.type !== "message") {
                  continue;
                }
                if (reason === "body" && e.message.role === "toolResult") {
                  e.message.content = [{ type: "text", text: "different" }];
                }
                if (reason === "usage" && e.message.role === "assistant") {
                  e.message.usage.input += 1;
                }
              }
            }
          },
          "all",
          at,
        );
        if (at === "list" && reason === "usage") {
          expect(result).toContain("history");
        } else {
          expect(result.at(-1)).toBe(at);
          expect(h.said()).toEqual([historyClosed]);
        }
      }
    },
  );
}
test("History with nothing to show says so over the list", async () => {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  const h = host(sm);
  expect(await h.run()).toEqual(["list", "resume"]);
  expect(h.said()).toEqual([
    "History is empty: no model response here yet. Send a prompt first.",
  ]);
});
test("History that cannot trust the records says so over the list", async () => {
  const { sm } = complete();
  const h = host(sm);
  const project = sm.buildSessionProjection.bind(sm);
  const path = await h.run(
    () => {
      // Copies: nothing shows any more that they are the branch's own entries.
      sm.buildSessionProjection = () => {
        const projection = project();
        return {
          ...projection,
          entries: projection.entries.map((e) => ({
            ...e,
            sourceEntry: { ...e.sourceEntry },
          })),
        };
      };
    },
    "all",
    "list",
  );
  expect(path).toEqual(["list", "resume"]);
  expect(h.said()).toEqual([
    "History can't confirm the order of these records. The list still works.",
  ]);
});
test("closing the list or History yourself says nothing", async () => {
  const h = host(complete().sm);
  await h.run(undefined, "cancel");
  const all = host(complete().sm);
  await all.run();
  expect([...h.said(), ...all.said()]).toEqual([]);
});
function samples(h: ReturnType<typeof host>) {
  const list: unknown = field(h.pages[1]?.series, "samples");
  if (!Array.isArray(list)) {
    throw Error("Missing series");
  }
  return list.map((s: unknown) => ({
    input: field(s, "input"),
    link: field(s, "link"),
    edit: field(s, "edit"),
  }));
}
test("working only, no original preview for summary; edits preserve readings and restoration re-enables a link", async () => {
  const { sm, one } = complete();
  for (const action of ["summary", "exclude", "restore"]) {
    sm.appendCustomEntry(kind, {
      v: 1,
      ...one,
      action,
      ...(action === "summary" ? { text: "37 cm" } : null),
    });
    const h = host(sm);
    const path = await h.run();
    const expected = action === "exclude" ? null : 2;
    expect(samples(h)).toEqual([
      { input: 100, link: null, edit: false },
      { input: 1000, link: expected, edit: false },
    ]);
    expect(field(h.pages[1]?.series, "pending")).toEqual({
      checkpoint: false,
      edit: true,
    });
    expect(JSON.stringify(h.pages[1])).not.toMatch(/PRIVATE|echo/);
    if (action === "exclude") {
      expect(path).toEqual(["list", "history", "resume"]);
      expect(h.said()).toEqual([noReading]);
      continue;
    }
    expect(path).toEqual(["list", "history", "working", "chart", "resume"]);
    const preview = h.pages[2]?.preview;
    expect(field(preview, "working")).toBe(
      action === "summary" ? "37 cm" : "PRIVATE_OUTPUT",
    );
    if (action === "summary") {
      expect(JSON.stringify(preview)).not.toContain("PRIVATE_OUTPUT");
    }
  }
});
function current(n: number) {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  sm.appendMessage(invocation("x"));
  for (let i = 0; i < n; i++) {
    sm.appendMessage(output("x"));
  }
  sm.appendMessage(response(960));
  return sm;
}
test("protected link vs filter, duplicate and missing result: same neutral wire shape", async () => {
  const yes = host(current(1));
  await yes.run();
  expect(field(yes.pages[2]?.preview, "protected")).toBe(true);
  const filtered = host(current(1));
  await filtered.run(undefined, "[]");
  expect(filtered.pages).toHaveLength(3);
  expect(filtered.said()).toEqual([noReading]);
  for (const n of [0, 2]) {
    const h = host(current(n));
    await h.run();
    expect(h.pages[1]?.series).toEqual(filtered.pages[1]?.series);
    expect(h.pages).toHaveLength(3);
    expect(h.said()).toEqual(filtered.said());
  }
});
test("omitted result is indistinguishable from filtered valid summary with same event marks", async () => {
  const packets = [];
  for (const action of ["exclude", "summary"]) {
    const { sm, one } = complete();
    sm.appendCustomEntry(kind, {
      v: 1,
      ...one,
      action,
      ...(action === "summary" ? { text: "37 cm" } : null),
    });
    const h = host(sm);
    await h.run(undefined, action === "summary" ? "[]" : "all");
    expect(h.pages).toHaveLength(3);
    packets.push([h.pages[1]?.series, h.said()]);
  }
  expect(packets[0]).toEqual(packets[1]);
});

function bookkeeping(sm: SessionManager, mode: string) {
  if (mode === "title") {
    sm.appendSessionInfo("TITLE_CANARY");
    sm.appendCustomEntry("pi-hand:auto-title", {});
  }
  if (mode === "rollover") {
    sm.appendCustomEntry("pi-hand:rollover-cancelled", { v: 1 });
  }
  if (mode === "other") {
    sm.appendCustomEntry("STATE_CANARY", { data: "PRIVATE_STATE" });
  }
}
async function traced(mode: string, inside: boolean) {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  const first = command(sm, "first");
  if (inside) {
    bookkeeping(sm, mode);
  }
  sm.appendMessage(response(960));
  if (!inside) {
    bookkeeping(sm, mode);
  }
  sm.appendMessage(user);
  sm.appendMessage(response(1160));
  function edit(id: string) {
    const { digest } = required(readView(sm).pairs.get(id));
    sm.appendCustomEntry(kind, {
      v: 1,
      id,
      digest,
      action: "summary",
      text: "37 cm",
    });
    bookkeeping(sm, mode);
  }
  edit(first.source);
  sm.appendMessage(user);
  const second = command(sm, "second");
  sm.appendMessage(response(840));
  sm.appendMessage(user);
  edit(second.source);
  const pending = host(sm);
  await pending.run();
  sm.appendMessage(response(920));
  const ready = host(sm);
  await ready.run();
  expect(field(pending.pages[1]?.series, "pending")).toEqual({
    edit: true,
    checkpoint: false,
  });
  expect(samples(ready).map((s) => s.edit)).toEqual([
    false,
    false,
    false,
    true,
    false,
    true,
  ]);
  const wire = ready.pages[1]?.series;
  expect(JSON.stringify(wire)).not.toMatch(
    /CANARY|PRIVATE|auto-title|rollover/,
  );
  return [pending.pages[1]?.series, wire, ready.pages[2]?.preview];
}
for (const inside of [true, false]) {
  test(`host: plain state ${inside ? "inside" : "between"} turns is indistinguishable from no state`, async () => {
    const base = await traced("clean", inside);
    const rows = field(base[1], "samples");
    if (!Array.isArray(rows)) {
      throw Error("Expected samples");
    }
    expect(field(rows[1], "link")).toBe(2);
    expect(field(rows[2], "change")).toBe(200);
    for (const mode of ["title", "rollover", "other"]) {
      expect(await traced(mode, inside)).toEqual(base);
    }
  });
}
test("custom messages and explicitly denied plain records are still boundaries", async () => {
  for (const display of [false, true]) {
    const sm = SessionManager.inMemory();
    sm.appendMessage(user);
    command(sm, "id");
    sm.appendCustomMessageEntry("STATE_CANARY", "PRIVATE_STATE", display);
    sm.appendMessage(response(960));
    const h = host(sm);
    expect(await h.run()).toEqual(["list", "history", "resume"]);
    const rows = field(h.pages[1]?.series, "samples");
    if (!Array.isArray(rows)) {
      throw Error("Expected samples");
    }
    expect(field(rows[1], "change")).toBeNull();
    expect(field(rows[1], "link")).toBeNull();
    expect(JSON.stringify(rows)).not.toContain("PRIVATE_STATE");
  }
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  command(sm, "id");
  const denied = sm.appendCustomEntry("state", {});
  sm.appendMessage(response(960));
  expect(
    read(sm, { ...allow, permits: (id) => id !== denied }).samples[1],
  ).toMatchObject({ link: null, change: null });
});
