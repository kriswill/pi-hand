import { expect, test } from "bun:test";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { UsageRecord } from "@earendil-works/pi-coding-agent";
import { setupContext } from "../src/context/commands.ts";
import { draftProgress, inspectorTitle } from "../src/context/inspector.ts";
import { rowText } from "../src/context/browser.ts";
import { pickContext, snapshot } from "../src/context/picker.ts";
import { kind, readView } from "../src/context/projection.ts";
import { Inspector } from "../tui/inspector.ts";
import {
  bookmark,
  InspectorModel,
  previewHit,
} from "../tui/inspector-model.ts";
import {
  result,
  state,
  user,
  stop,
  assistant,
  call,
} from "./context-fixture.ts";
import { assistantMessage, tokens } from "./messages.ts";
import { context, api } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";
import { fixture } from "./session-fixture.ts";

test("manual summaries preserve joiners just like /hand context summarize", async () => {
  const text = "Repaired 👩‍💻 output";
  const ctx = context({
    ui: { select: async () => "e:3", editor: async () => text },
  });
  expect(
    await pickContext(
      ctx,
      readView(state()),
      () => true,
      "test",
      () => {},
    ),
  ).toBe(`summarize id-1 ${text}`);
});
test("hidden extension content is not displayed", () => {
  expect(
    rowText({
      id: "hidden",
      original: true,
      message: {
        role: "custom",
        customType: "secret",
        display: false,
        content: "PRIVATE",
        timestamp: 1,
        details: undefined,
      },
    }),
  ).toBe("Hidden extension message");
});
test("map exact, partial and fuzzy matches back to original UTF-16 offsets", () => {
  expect(previewHit("🌱İ cat", '"cat"')).toEqual({
    start: 4,
    length: 3,
    rank: 0,
  });
  expect(previewHit("İcat", "i")).toEqual({ start: 0, length: 1, rank: 0 });
  expect(previewHit("İcat", "it")).toEqual({ start: 0, length: 4, rank: 1 });
});
test("invalid snapshots and obsolete progress completions cannot close the next dialog", async () => {
  const { client } = fixture();
  const { dialog } = client;
  const base = {
    type: "extension_ui_request" as const,
    method: "select" as const,
  };
  dialog.ask({
    ...base,
    id: "bad",
    title: inspectorTitle,
    options: ["invalid"],
    timeout: 1,
  });
  expect(dialog.active).toBe(false);
  dialog.ask({
    ...base,
    id: "progress",
    title: draftProgress,
    options: ["current"],
  });
  dialog.finishDraft("previous");
  await Bun.sleep(10);
  expect(dialog.active).toBe(true);
  dialog.finishDraft("current");
  expect(dialog.active).toBe(false);
});
test("proposal actions wait for a rendered frame even after invalidation", () => {
  const { client } = fixture();
  const data = snapshot(context(), readView(state()), "test");
  data.proposal = "test draft";
  const choices: Array<string> = [];
  const ui = new Inspector(
    client.ui,
    new InspectorModel(data, bookmark("test")),
    (key) => choices.push(key),
  );
  for (const key of ["a", "e", "g"]) {
    ui.render(105);
    ui.invalidate();
    ui.handleInput(key);
  }
  expect(choices).toEqual([]);
  ui.render(105);
  ui.handleInput("a");
  expect(choices).toEqual(["a"]);
});
function guardedReview() {
  const image = { type: "image" as const, mimeType: "image/png", data: "AAAA" };
  const manager = state([{ ...user, content: [image] }, stop, user, stop]);
  const writes: Array<unknown> = [];
  const command = setupContext(
    api({
      on: hooks().on,
      getFlag: () => true,
      appendEntry: (_, data) => writes.push(data),
    }),
    () => true,
  );
  const abort = new AbortController();
  let selects = 0,
    confirms = 0;
  const ctx = context({
    mode: "rpc",
    signal: abort.signal,
    sessionManager: manager,
    hasUI: true,
    isIdle: () => true,
    hasPendingMessages: () => false,
    ui: {
      select: async () => (++selects === 1 ? "d:4" : undefined),
      confirm: async () => {
        confirms++;
        return true;
      },
    },
  });
  return {
    run: () => command("review", ctx),
    manager,
    writes,
    ctx,
    abort,
    counts: () => [selects, confirms],
  };
}
test("native UI never receives the private inspector transport", async () => {
  const g = guardedReview();
  g.ctx.mode = "tui";
  await g.run();
  expect(g.counts()).toEqual([0, 0]);
});
test("leaf movement while browsing prevents even a confirmation prompt", async () => {
  const g = guardedReview();
  g.ctx.ui.select = async () => {
    g.manager.append({ type: "message", message: user });
    return "d:4";
  };
  await g.run();
  expect(g.counts()).toEqual([0, 0]);
  expect(g.writes).toHaveLength(0);
});
for (const change of ["target", "abort"]) {
  test(`image approval rechecks ${change} immediately before saving`, async () => {
    const g = guardedReview();
    let confirmed = false;
    g.ctx.ui.confirm = async () => {
      confirmed = true;
      if (change === "abort") {
        g.abort.abort();
      } else {
        const row = required(g.manager.getBranch()[0]);
        if (row.type === "message") {
          row.message = user;
        }
      }
      return true;
    };
    await g.run();
    expect(confirmed).toBe(true);
    expect(g.writes).toEqual([]);
  });
}
function complete(
  stream: ReturnType<typeof createAssistantMessageEventStream>,
  change: string,
) {
  const reason = change === "length" || change === "error" ? change : "stop";
  const text = change === "oversize" ? "x".repeat(501) : "Summary";
  stream.end(
    assistantMessage({
      usage: tokens(17),
      content: [{ type: "text", text }],
      stopReason: reason,
      errorMessage: "PRIVATE",
    }),
  );
}
function scenario() {
  const manager = state();
  const registry = context().modelRegistry;
  const model = required(registry.getAll().find((m) => m.api !== "pi-virtual"));
  const stream = createAssistantMessageEventStream();
  const proposals: Array<string> = [],
    notices: Array<string> = [],
    charges: Array<UsageRecord> = [];
  const started = Promise.withResolvers<void>();
  const cancel = Promise.withResolvers<string | undefined>();
  const ctx = context({
    sessionManager: manager,
    model,
    modelRegistry: registry,
    isProjectTrusted: () => true,
    ui: {
      confirm: async () => true,
      notify: (text) => notices.push(text),
      select: async (title, options) => {
        if (title === draftProgress) {
          return cancel.promise;
        }
        const meta = required(options[0]);
        if (meta.includes('"proposal":""')) {
          return "s:3";
        }
        proposals.push(meta);
        return "a";
      },
    },
  });
  let signal: AbortSignal | undefined;
  registry.streamSimple = (_m, _c, opts) => {
    signal = opts?.signal;
    started.resolve();
    return stream;
  };
  const view = readView(manager);
  const run = () =>
    pickContext(
      ctx,
      view,
      () => true,
      "token",
      (record) => charges.push(record),
    );
  return {
    run,
    ctx,
    manager,
    stream,
    started: started.promise,
    cancel,
    proposals,
    notices,
    charges,
    signal: () => signal,
    view,
  };
}
for (const change of [
  "trust",
  "digest",
  "source",
  "length",
  "oversize",
  "error",
  "cancel",
  "success",
]) {
  test(`in-flight draft: ${change} (including usage on rejected output)`, async () => {
    const s = scenario();
    const pending = s.run();
    await s.started;
    if (change === "trust") {
      s.ctx.isProjectTrusted = () => false;
    }
    if (change === "digest") {
      const row = required(s.manager.getBranch()[1]);
      if (row.type === "message") {
        row.message = {
          ...assistant,
          content: [
            {
              ...call,
              arguments: { ...call.arguments, description: "changed" },
            },
          ],
        };
      }
    }
    if (change === "source") {
      // Break only the source lookup, leaving the live and saved digests equal.
      required(s.view.pairs.get("id-1")).result = "other";
    }
    if (change === "cancel") {
      s.cancel.resolve(undefined);
      await Bun.sleep(0);
      expect(s.signal()?.aborted).toBe(true);
    }
    complete(s.stream, change);
    const selection = await pending;
    expect(s.charges).toHaveLength(1);
    expect(s.charges[0]?.usage.output).toBe(17);
    expect(s.proposals.length).toBe(change === "success" ? 1 : 0);
    expect(s.notices.join("")).not.toContain("PRIVATE");
    if (change === "success") {
      expect(selection).toEqual({
        args: "summarize id-1 Summary",
        author: "model",
      });
    } else {
      expect(selection).toBe("back");
      expect(s.notices.join("")).toContain("charges may apply");
    }
  });
}

test("summary actions are not offered on pictx calls or previously summarized pairs", () => {
  const s = scenario();
  const helper = state([
    user,
    {
      ...assistant,
      content: [{ ...call, arguments: { command: "pictx status" } }],
    },
    result,
    stop,
    user,
    stop,
  ]);
  expect(snapshot(s.ctx, readView(helper), "test").entries[3]?.actions).toBe(
    "ed",
  );
  const pair = required(s.view.pairs.get("id-1"));
  s.manager.append({
    type: "custom",
    customType: kind,
    data: {
      v: 1,
      id: pair.id,
      digest: pair.digest,
      action: "summary",
      text: "already reviewed",
    },
  });
  expect(snapshot(s.ctx, readView(s.manager), "test").entries[3]?.actions).toBe(
    "edr",
  );
});
for (const change of ["session", "leaf", "queued"]) {
  test(`a ${change} change during drafting never redirects accounting or opens a proposal`, async () => {
    const s = scenario();
    const records: Array<UsageRecord> = [];
    const command = setupContext(
      api({
        on: hooks().on,
        getFlag: () => true,
        appendUsage: (r) => records.push(r),
      }),
      () => true,
    );
    let queued = false;
    const ctx = context({
      mode: "rpc",
      isIdle: () => true,
      hasPendingMessages: () => queued,
      hasUI: true,
      sessionManager: s.manager,
      modelRegistry: s.ctx.modelRegistry,
      model: s.ctx.model,
      isProjectTrusted: () => true,
      ui: s.ctx.ui,
    });
    const pending = command("review", ctx);
    await s.started;
    if (change === "session") {
      ctx.sessionManager.getSessionId = () => "changed";
    } else if (change === "leaf") {
      s.manager.append({ type: "message", message: user });
    } else {
      queued = true;
    }
    complete(s.stream, "success");
    await pending;
    expect(records).toHaveLength(change === "queued" ? 1 : 0);
    expect(s.proposals).toHaveLength(0);
    expect(s.notices.join("")).toContain("Draft discarded");
  });
}
