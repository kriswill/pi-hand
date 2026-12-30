// A branch of simple Bash pairs and a proposal service with one client.
import { required } from "./required.ts";
import { hooks as listeners } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";
import { appender, conversation } from "./session-entry.ts";

import { expect } from "bun:test";
import { buildSessionProjection } from "@earendil-works/pi-coding-agent";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { response } from "../src/context/batch.ts";
import type { Batch } from "../src/context/batch.ts";
import { kind, readView } from "../src/context/projection.ts";
import { setupProposals } from "../src/context/proposals.ts";

export function history(count = 5) {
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

export function batchFixture(mode: string, count: number) {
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
