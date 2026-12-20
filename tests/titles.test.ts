import { piDouble } from "./pi-double.ts";
import { expect, test } from "bun:test";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { getCurrentTools, resolveTranscriptTools } from "@earendil-works/pi-ai";
import type { SystemMessage } from "@earendil-works/pi-ai";
import { setupTitles } from "../src/titles.ts";

function declaration(title: boolean): SystemMessage {
  return {
    role: "system",
    content: "",
    timestamp: 1,
    toolsAdded: [
      {
        name: "bash",
        description: "fixture",
        parameters: {
          type: "object",
          properties: title ? { sessionTitle: { type: "string" } } : {},
        },
      },
    ],
  };
}
function fixture(trusted = true, saved = true) {
  const entries: Array<object> = [];
  const handlers = new Map<
    string,
    (
      event: object,
      ctx: ExtensionContext,
    ) => { messages: Array<SystemMessage> } | undefined
  >();
  const ctx = piDouble<ExtensionContext>({
    signal: undefined,
    model: undefined,
    mode: "rpc",
    isProjectTrusted: () => trusted,
    sessionManager: {
      getSessionId: () => "test",
      getSessionFile: () => (saved ? "fixture" : undefined),
      getSessionName: () => undefined,
      getEntries: () => entries.slice(),
    },
  });
  const prepare = setupTitles(
    piDouble<ExtensionAPI>({
      on: handlers.set.bind(handlers),
      setSessionName: (name: string) =>
        entries.push({ type: "session_info", id: "name", name }),
      appendEntry: (customType: string) =>
        entries.push({ type: "custom", parentId: "name", customType }),
    }),
    () => true,
  );
  function emit(name: string, event = {}) {
    return handlers.get(name)!(event, ctx);
  }
  return {
    entries,
    emit,
    start: () => {
      emit("before_agent_start");
      return prepare(ctx, () => true);
    },
    request: (messages: Array<SystemMessage>) =>
      emit("context_with_system", { messages })?.messages ?? messages,
    suggest: (sessionTitle: string) =>
      emit("tool_result", { toolName: "bash", input: { sessionTitle } }),
  };
}

test("missing setup fails closed even after a managed turn, without rewriting historical declarations", () => {
  const f = fixture();
  const old = declaration(false),
    current = declaration(true);
  const messages = [old, current];
  expect(f.start()).toBe(true);
  expect(f.request(messages)).toBe(messages);
  f.suggest("stale");
  f.emit("before_agent_start"); // no successful setup this time
  const filtered = f.request(messages);
  expect(filtered[0]).toBe(old);
  expect(JSON.stringify(getCurrentTools(filtered))).not.toContain(
    "sessionTitle",
  );
  expect(JSON.stringify(current)).toContain("sessionTitle");
  f.suggest("ignored");
  f.emit("agent_settled");
  expect(f.entries).toEqual([]);
});

test("a manual name inherited by a fork keeps the original prefix and disables the current field", () => {
  const f = fixture();
  f.entries.push({ type: "session_info", id: "inherited", name: "Mine" });
  expect(f.start()).toBe(false);
  const history = [declaration(true), declaration(false)];
  const projected = f.request(history);
  expect(projected).toBe(history);
  expect(
    resolveTranscriptTools(projected, "changes").foldedSystemMessages,
  ).toBe(0);
  expect(JSON.stringify(getCurrentTools(projected))).not.toContain(
    "sessionTitle",
  );
});

test("untrusted, ephemeral, invalid and aborted turns never claim titles", () => {
  for (const f of [fixture(false), fixture(true, false)]) {
    expect(f.start()).toBe(false);
    f.suggest("Ignored");
    f.emit("agent_settled");
    expect(f.entries).toEqual([]);
  }
  const f = fixture();
  for (const title of [
    " ",
    "a".repeat(61),
    "new\nline",
    "hidden\u202e",
    "!!!",
  ]) {
    expect(f.start()).toBe(true);
    f.suggest(title);
    f.emit("agent_settled");
    expect(f.entries).toEqual([]);
  }
  f.start();
  f.suggest("Aborted");
  f.emit("agent_settled", { aborted: true });
  expect(f.entries).toEqual([]);
});
