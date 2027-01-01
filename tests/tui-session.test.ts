import { assistantMessage, tokens } from "./messages.ts";
import { resolve } from "node:path";
import { reloadPlan, resumeFlags, standaloneArgs } from "../tui/launch.ts";
import { options } from "../tui/options.ts";
import { ModelControls } from "../tui/model-controls.ts";
import { interruption } from "../tui/interruption.ts";
import { catalog, resolveCommand } from "../tui/commands.ts";
import { expect, test } from "bun:test";
import { fixture, state } from "./session-fixture.ts";
import type { Reply } from "../tui/client.ts";
test("only the current state reply starts sync; both commands and messages gate input", () => {
  const { sent, sync, submit, editor, session } = fixture();
  sync.refresh(true);
  sync.response({ ...state, id: "old" });
  expect(sent).toEqual([{ type: "get_state" }]);
  sync.response(state);
  sync.response({
    type: "response",
    command: "get_commands",
    id: "4",
    success: true,
    data: { commands: [] },
  });
  expect(session.ready).toBe(false);
  submit("not yet");
  expect(editor.getText()).toBe("not yet");
  sync.response({
    type: "response",
    command: "get_messages",
    id: "3",
    success: true,
    data: { messages: [] },
  });
  expect(session.ready).toBe(true);
  expect(sent).toEqual([
    { type: "get_state" },
    { type: "get_session_stats" },
    { type: "get_messages" },
    { type: "get_commands" },
  ]);
});

test("a rejected prompt cannot overwrite a later draft or be recovered by an unrelated reply", () => {
  const { sent, sync, submit, drafts, editor, session } = fixture();
  session.ready = true;
  submit("first", true);
  editor.setText("second");
  const rejected = {
    type: "response",
    command: "prompt",
    success: false,
    error: "rejected",
  } as const;
  sync.response({ ...rejected, id: "unrelated" });
  expect(drafts.pending).toBe(true);
  sync.response({ ...rejected, id: "1" });
  expect(editor.getText()).toBe("second");
  expect(drafts.hasRejected).toBe(true);
  editor.setText("");
  submit("/recover");
  expect(editor.getText()).toBe("first");
  expect(drafts.hasRejected).toBe(false);
  expect(sent).toEqual([
    { type: "prompt", message: "first", streamingBehavior: "followUp" },
  ]);
});

function history(id: string): Reply<"get_messages"> {
  return {
    type: "response",
    command: "get_messages",
    success: true,
    id,
    data: { messages: [] },
  };
}
function commands(id: string): Reply<"get_commands"> {
  return {
    type: "response",
    command: "get_commands",
    success: true,
    id,
    data: { commands: [] },
  };
}

test("superseded replies cannot alter the menu, fail a refresh or release a draft", () => {
  const { client, sent, sync, submit, editor, session } = fixture();
  sync.refresh(true);
  sync.response(state);
  sync.refresh(true);
  sync.response({ ...state, id: "5" });
  sync.response(history("3"));
  sync.response(commands("4"));
  expect(client.menu.items).toEqual([]);
  sync.response({
    type: "response",
    id: "3",
    command: "get_messages",
    success: false,
    error: "old",
  });
  expect(session.syncFailed).toBe(false);
  submit("held");
  expect(editor.getText()).toBe("held");
  expect(sent).toHaveLength(8);
  sync.response(commands("8"));
  sync.response(commands("8"));
  expect(session.ready).toBe(false);
  sync.response(history("7"));
  expect(session.ready).toBe(true);
});

test("a failed refresh stays blocked until a complete retry", () => {
  const { sync, session, submit } = fixture();
  sync.refresh(true);
  sync.response(state);
  sync.response({
    type: "response",
    id: "4",
    command: "get_commands",
    success: false,
    error: "failed",
  });
  sync.response(history("3"));
  sync.response(commands("4"));
  expect(session.ready).toBe(false);
  expect(session.syncFailed).toBe(true);
  sync.refresh();
  expect(session.syncing).toBeUndefined();
  submit("/sync");
  sync.response({ ...state, id: "5" });
  sync.response(history("7"));
  sync.response(commands("8"));
  expect(session.ready).toBe(true);
  expect(session.syncFailed).toBe(false);
});

test("session replacement invalidates an in-flight background refresh", () => {
  const { sync, submit, sent, session } = fixture();
  sync.refresh(true);
  sync.response(state);
  sync.response(history("3"));
  sync.response(commands("4"));
  sync.refresh();
  submit("/new");
  sync.response({ ...state, id: "5" });
  expect(session.ready).toBe(false);
  expect(sent.at(-1)).toEqual({ type: "new_session" });
  sync.response({
    type: "response",
    command: "new_session",
    success: true,
    id: "6",
    data: { cancelled: true },
  });
  sync.response({ ...state, id: "7" });
  sync.response(history("9"));
  sync.response(commands("10"));
  expect(session.ready).toBe(true);
});

for (const [stopReason, outcome, status, warn] of [
  ["stop", "completed", "done", true],
  ["length", "truncated", "done", true],
  ["error", "failed", "error", false],
  ["aborted", "interrupted", "done", false],
] as const) {
  test(`settlement: ${outcome}`, () => {
    const { client, events, stats, session } = fixture();
    session.state = state.data;
    session.ready = true;
    const statuses: Array<string> = [];
    client.status = (s) => statuses.push(s);
    client.clock = () => {};
    const receipts: Array<string> = [];
    client.chat.finish = (o) => receipts.push(o);
    type Event = Parameters<typeof events.receive>[0];
    const emit = (e: Event) => events.receive(e);
    const finish = (reason: typeof stopReason) =>
      emit({
        type: "message_end",
        message: assistantMessage({ stopReason: reason, usage: tokens(1) }),
      });
    emit({ type: "agent_start" });
    if (stopReason === "stop") {
      finish("error");
      emit({
        type: "auto_retry_start",
        attempt: 1,
        maxAttempts: 2,
        delayMs: 0,
        errorMessage: "test",
      });
      emit({
        type: "auto_retry_end",
        attempt: 1,
        success: true,
        finalError: undefined,
      });
    }
    finish(stopReason);
    emit({ type: "agent_settled", aborted: false });
    expect(receipts).toEqual([outcome]);
    expect(statuses.at(-1)).toBe(status);
    stats.pressure.link("synthetic", session.syncing, "stats");
    expect(stats.pressure.sample("synthetic", "stats", 90)).toBe(warn);
  });
}

test("reserved commands never reach Pi and login arguments never enter history", () => {
  const { client, session, sent, submit } = fixture();
  session.ready = true;
  const history: Array<string> = [];
  client.editor.addToHistory = (t) => history.push(t);
  client.menu.items = catalog(
    ["login", "context", "new", "reload"].map((name) => ({
      name,
      source: "extension",
    })),
  );
  submit("/login dummy");
  expect(history).toEqual([]);
  submit("/new invalid");
  submit("/context");
  expect(sent).toEqual([]);
  expect(resolveCommand("/reload", catalog([], false, true), true).kind).toBe(
    "reload",
  );
  submit("/reload   now");
  expect(sent).toEqual([
    { type: "prompt", message: "/reload now", streamingBehavior: "steer" },
  ]);
});
test("context alias requires the hand extension and steers even on follow-up", () => {
  const { client, session, sent, submit } = fixture();
  session.ready = true;
  client.menu.items = catalog([{ name: "hand", source: "extension" }]);
  submit("/context", true);
  expect(sent).toEqual([
    {
      type: "prompt",
      message: "/hand context review",
      streamingBehavior: "steer",
    },
  ]);
});

test("reload hints and interruption gates distinguish filters, held work and queued turns", () => {
  const { client, drafts, session, editor } = fixture();
  session.ready = true;
  const check = (action: "login" | "resume" | "reload") =>
    interruption(action, client, drafts);
  editor.setText("filter");
  expect(check("login")).toBeUndefined();
  expect(check("reload")).toBe("clear draft");
  editor.setText("");
  client.run.queued = 1;
  expect(check("resume")).toBeUndefined();
  expect(check("reload")).toBe("wait for queue");
  expect(check("login")).toBe("wait for queue");
  client.run.queued = 0;
  for (const action of ["login", "resume", "reload"] as const) {
    expect(check(action)).toBeUndefined();
    expect(
      interruption(action, client, {
        ...draftState(drafts),
        readingClipboard: true,
      }),
    ).toBe("wait for clipboard");
    expect(
      interruption(action, client, {
        ...draftState(drafts),
        hasRejected: true,
      }),
    ).toBe("recover draft");
    expect(
      interruption(
        action,
        {
          ...client,
          checkpoint: { active: true },
        },
        drafts,
      ),
    ).toBe("resolve checkpoint");
  }
});
function draftState({
  pending,
  hasRejected,
  pictures,
  paste,
  readingClipboard,
}: Parameters<typeof interruption>[2]) {
  return { pending, hasRejected, pictures, paste, readingClipboard };
}

const target = { id: "requested", path: "synthetic.jsonl", stamp: "synthetic" };

test("failed switch drops its target and reconciles the actual session before allowing prompts", () => {
  const { session, sync, sent, submit } = fixture();
  session.ready = true;
  sync.replace(target);
  const failure = {
    type: "response",
    command: "switch_session",
    success: false,
    error: "rejected",
  } as const;
  sync.response({ ...failure, id: "old" });
  expect(session.switching).toEqual(target);
  sync.response({ ...failure, id: "1" });
  expect(session.switching).toBeUndefined();
  submit("held");
  expect(sent).toEqual([
    { type: "switch_session", sessionPath: target.path },
    { type: "get_state" },
  ]);
  sync.response({ ...state, id: "2" });
  sync.response(history("4"));
  expect(session.ready).toBe(false);
  sync.response(commands("5"));
  expect(session.ready).toBe(true);
});

test("successful switch RPC does not authorize a different saved session", () => {
  const { session, sync, sent } = fixture();
  session.ready = true;
  sync.replace(target);
  sync.response({
    type: "response",
    command: "switch_session",
    success: true,
    id: "1",
    data: { cancelled: false },
  });
  expect(() => sync.response({ ...state, id: "2" })).toThrow(
    "Session changed during switch",
  );
  expect(session.ready).toBe(false);
  expect(sent).toHaveLength(2);
});

test("transcript rebuild preserves rejected work until session identity changes", () => {
  const { sync, client, session, editor, submit, drafts } = fixture();
  session.state = state.data;
  session.ready = true;
  submit("first", true);
  editor.setText("second");
  sync.response({
    type: "response",
    command: "prompt",
    success: false,
    error: "rejected",
    id: "1",
  });
  drafts.stagePath("tests/assets/checks.png");
  expect(drafts.pictures.count).toBe(1);
  sync.refresh(true);
  sync.response({ ...state, id: "2" });
  const changed = history("4");
  changed.data.messages.push({
    role: "user",
    content: "older history",
    timestamp: 1,
  });
  sync.response(changed);
  sync.response(commands("5"));
  expect(editor.getText()).toBe("second");
  expect(drafts.hasRejected).toBe(true);
  expect(drafts.pictures.count).toBe(1);
  drafts.detach("");
  editor.setText("");
  submit("/recover");
  expect(editor.getText()).toBe("first");
  drafts.restore({ text: "private" });
  drafts.stagePath("tests/assets/checks.png");
  sync.refresh(true);
  sync.response({
    ...state,
    id: client.session.syncing,
    data: { ...state.data, sessionId: "different" },
  });
  expect(drafts.hasRejected).toBe(false);
  expect(drafts.pictures.count).toBe(0);
});

test("only matching picker completions release reload, even when the menu cannot open", () => {
  const { client, session, editor } = fixture();
  session.ready = true;
  const models = new ModelControls(client);
  models.request("/model");
  models.request("/effort");
  models.failure("1");
  expect(models.pending).toBe(true);
  models.failure("2");
  expect(models.pending).toBe(false);
  models.request("/model");
  editor.setText("newer input");
  models.models({
    type: "response",
    id: "3",
    command: "get_available_models",
    success: true,
    data: { models: [] },
  });
  expect(models.pending).toBe(false);
  expect(client.menu.active).toBe(false);
  models.request("/effort");
  expect(models.cancelPicker()).toBe(true);
  editor.setText("");
  models.levels({
    type: "response",
    id: "4",
    command: "get_available_thinking_levels",
    success: true,
    data: { levels: ["high"] },
  });
  expect(client.menu.active).toBe(false);
});

test("launch policy preserves restrictions, not session selectors or arbitrary values in printed hints", () => {
  const config = options([
    "--no-hand-telemetry",
    "--hand-read-only",
    "--hand-confirm-edits",
    "--hand-feedback",
    "--tools",
    "read",
    "--session",
    "old.jsonl",
    "--thinking",
    "high",
  ]);
  expect(resumeFlags(config)).toEqual([
    "--no-hand-telemetry",
    "--hand-read-only",
    "--hand-confirm-edits",
    "--hand-feedback",
    "--tools",
    "'read'",
  ]);
  expect(standaloneArgs(config)).toContain("--standalone-hand-read-only");
  expect(standaloneArgs(config)).not.toContain("--standalone-hand-telemetry");
  const live = { ...state.data, sessionFile: "live.jsonl" };
  expect(reloadPlan(config, live).args).toEqual([
    "--no-hand-telemetry",
    "--hand-read-only",
    "--hand-confirm-edits",
    "--hand-feedback",
    "--tools",
    "read",
    "--thinking",
    "off",
    "--session",
    resolve("live.jsonl"),
  ]);
  const experiment = options([
    "--hand-pictx",
    "--hand-strategy",
    "adaptive",
    "--continue",
  ]);
  expect(resumeFlags(experiment)).toEqual([
    "--hand-pictx",
    "--hand-strategy",
    "adaptive",
  ]);
  expect(
    reloadPlan(experiment, { ...state.data, sessionFile: "unsaved.jsonl" })
      .args,
  ).toEqual([
    "--hand-pictx",
    "--hand-strategy",
    "adaptive",
    "--thinking",
    "off",
  ]);
});

for (const [cmd, type] of [
  ["/new", "new_session"],
  ["/fork", "get_fork_messages"],
] as const) {
  test(`${cmd} requires resolving rejected work and staged images before leaving`, () => {
    for (const held of ["text", "image", "both"]) {
      const { submit, session, editor, drafts, sent } = fixture();
      session.state = { ...state.data, sessionFile: import.meta.path };
      session.ready = true;
      if (held !== "image") {
        editor.setText("occupied");
        drafts.restore({ text: "first" });
        editor.setText("");
      }
      if (held !== "text") {
        drafts.stagePath("tests/assets/checks.png");
      }
      submit(cmd);
      expect(sent).toEqual([]);
      expect(session.ready).toBe(true);
      if (held !== "text") {
        expect(drafts.pictures.count).toBe(1);
        submit("/detach");
      }
      if (held !== "image") {
        submit("/recover");
        expect(editor.getText()).toBe("first");
        editor.setText("");
      }
      submit(cmd);
      expect(sent).toEqual([{ type }]);
    }
  });
}
