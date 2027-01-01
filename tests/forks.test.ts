// /fork, /clone and what the transcript says after them, with a stand-in for Pi.
import { afterAll, expect, test } from "bun:test";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import type { Reply } from "../tui/client.ts";
import { setupTitles } from "../src/titles.ts";
import { statusPanel } from "../tui/status.ts";
import { assistantMessage } from "./messages.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";
import { fixture, state } from "./session-fixture.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-fork-")));
afterAll(() => rmSync(home, { recursive: true, force: true }));
const uuid = (end: string) => `01a2bb0c-d00f-7354-8ea8-1a5f${end}`;
let files = 0;
function saved(...prompts: Array<{ text: string }>) {
  const file = join(home, `${++files}.jsonl`);
  const lines = [
    { type: "session", version: 3, id: uuid("1f578503") },
    ...prompts.map(({ text }, i) => ({
      type: "message",
      id: `e${i}`,
      message: {
        role: "user",
        content: [{ type: "text", text }],
      },
    })),
  ];
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n"));
  return file;
}

function client(file: string | undefined, name = "Valve B") {
  const f = fixture();
  const { client: c, session, sent, sync } = f;
  session.state = {
    ...state.data,
    sessionId: uuid("1f578503"),
    sessionName: name,
    sessionFile: file,
  };
  session.ready = true;
  session.firstSync = false;
  const last = (type: string) =>
    String(
      sent.findLastIndex((command) =>
        JSON.stringify(command).includes(`"${type}"`),
      ) + 1,
    );
  return {
    ...f,
    last,
    text: () =>
      c.chat.render(100).map(stripTerminalSequences).join("\n").trimEnd(),
    menu: () => c.menu.render(100).map(stripTerminalSequences),
    key: (key: string) =>
      c.menu.handle(
        key,
        f.editor.getText(),
        (text) => f.editor.setText(text),
        () => {},
      ),
    // Pi's answers to the refresh after a change of session.
    load(end: string, sessionName?: string, sessionFile?: string) {
      sync.response({
        ...state,
        id: last("get_state"),
        data: { ...state.data, sessionId: uuid(end), sessionName, sessionFile },
      });
      sync.response({
        type: "response",
        command: "get_messages",
        id: last("get_messages"),
        success: true,
        data: { messages: [] },
      });
      sync.response({
        type: "response",
        command: "get_commands",
        id: last("get_commands"),
        success: true,
        data: { commands: [] },
      });
    },
  };
}
type Prompts = Reply<"get_fork_messages">["data"]["messages"];
async function picker(f: ReturnType<typeof client>, messages: Prompts) {
  f.submit("/fork");
  f.sync.response({
    type: "response",
    command: "get_fork_messages",
    id: f.last("get_fork_messages"),
    success: true,
    data: { messages },
  });
  await Bun.sleep(20);
}
const cloned = (id: string, cancelled = false): Reply<"clone"> => ({
  type: "response",
  command: "clone",
  id,
  success: true,
  data: { cancelled },
});
const forked = (id: string, text: string): Reply<"fork"> => ({
  type: "response",
  command: "fork",
  id,
  success: true,
  data: { text, cancelled: false },
});

test("/clone copies at once and says both names and IDs after the history", () => {
  const f = client(saved({ text: "One" }));
  f.submit("/clone");
  expect(f.sent).toEqual([{ type: "clone" }]);
  f.sync.response(cloned("1"));
  expect(f.text()).not.toContain("Forked");
  f.load("99923ccc", "Valve B · fork 1");
  expect(f.text()).toEndWith(
    [
      " │",
      " ├─ Forked from 1f578503 · Valve B",
      " │  Now in      99923ccc · Valve B · fork 1",
    ].join("\n"),
  );
  expect(f.session.ready).toBe(true);
});

test("the receipt shows the name that the fork really has", () => {
  for (const name of ["Valve B", undefined]) {
    const f = client(saved({ text: "One" }), name);
    f.submit("/clone");
    f.sync.response(cloned("1"));
    f.load("99923ccc", name);
    expect(f.text()).toEndWith(
      ` │  Now in      99923ccc${name ? ` · ${name}` : ""}`,
    );
  }
});

test("/fork lists the prompts, newest first, and puts the chosen one back unsent", async () => {
  const f = client(saved({ text: "One" }, { text: "Two\nlines" }));
  await picker(f, [
    { entryId: "e0", text: "One" },
    { entryId: "e1", text: "Two\nlines" },
  ]);
  expect(f.menu()).toEqual([
    " Fork · the original stays, files are shared",
    " ❯ Copy whole conversation   ",
    "   Before: Two lines         ",
    "   Before: One               ",
    " ↑↓ move · enter select · esc cancel",
  ]);
  f.key("\u001b[B");
  f.key("\r");
  expect(f.sent.at(-1)).toEqual({ type: "fork", entryId: "e1" });
  f.sync.response(forked(f.last("fork"), "Two\nlines"));
  expect(f.editor.getText()).toBe("");
  f.load("99923ccc", "Valve B · fork 1");
  expect(f.editor.getText()).toBe("Two\nlines");
  expect(f.text()).toEndWith(
    [
      " │  Now in      99923ccc · Valve B · fork 1",
      " │  Stopped before this prompt. Its text is back in the editor, pictures are not.",
    ].join("\n"),
  );
  expect(JSON.stringify(f.sent)).not.toContain('"prompt"');
});

test("the same prompt twice forks before the chosen one", async () => {
  const f = client(saved({ text: "Go on." }, { text: "Go on." }));
  await picker(f, [
    { entryId: "e0", text: "Go on." },
    { entryId: "e1", text: "Go on." },
  ]);
  f.key("\u001b[B");
  f.key("\u001b[B");
  f.key("\r");
  expect(f.sent.at(-1)).toEqual({ type: "fork", entryId: "e0" });
});

// Fork before the only prompt, for which Pi returns this text.
async function before(text: string, file?: string) {
  const f = client(saved({ text }));
  await picker(f, [{ entryId: "e0", text }]);
  const row = required(f.menu()[2]);
  f.key("\u001b[B");
  f.key("\r");
  f.sync.response(forked(f.last("fork"), text));
  f.load("99923ccc", undefined, file);
  return { ...f, row };
}
test("returned text that Enter would run as a command is quoted, and the receipt says so", async () => {
  for (const text of [
    "!echo Hello",
    "!!ls",
    "/quit",
    "/etc/hosts?",
    "\n !ls",
  ]) {
    const f = await before(text);
    expect(f.editor.getText()).toBe(`> ${text}`);
    expect(f.text()).toEndWith(
      `It starts with ${required(text.trim()[0])}, so > keeps it from running as a command.`,
    );
    f.submit(f.editor.getText());
    expect(f.sent.at(-1)).toMatchObject({ type: "prompt" });
  }
  const f = await before("Say hi!");
  expect(f.editor.getText()).toBe("Say hi!");
  expect(f.text()).not.toContain("It starts with");
});

test("a skill prompt comes back as it was typed, with all its lines", async () => {
  const block =
    '<skill name="audit" location="/x/SKILL.md">\nReferences are relative to /x.\n\nSECRET\n</skill>';
  const f = await before(`${block}\n\ncheck row 5\nand row 9`);
  expect(f.row).toContain("Before: /skill:audit check row 5 and row 9");
  expect(f.editor.getText()).toBe("/skill:audit check row 5\nand row 9");
  expect(f.text()).not.toContain("It starts with");
  const bare = await before(block);
  expect(bare.editor.getText()).toBe("/skill:audit");
});

test("a fork without a file says that it is not saved yet", async () => {
  const line = "Not saved until you send a message.";
  const gone = await before("One", join(home, "gone.jsonl"));
  expect(gone.text()).toEndWith(line);
  const kept = await before("One", saved({ text: "One" }));
  expect(kept.text()).not.toContain(line);
});

test("text typed while Pi forks stays, and the prompt waits for /recover", async () => {
  const f = client(saved({ text: "One" }));
  await picker(f, [{ entryId: "e0", text: "One" }]);
  f.key("\u001b[B");
  f.key("\r");
  f.editor.setText("typed");
  f.sync.response(forked(f.last("fork"), "One"));
  f.load("99923ccc");
  expect(f.editor.getText()).toBe("typed");
  expect(f.text()).toContain(
    "Stopped before a prompt. Its text is held for /recover, pictures are not.",
  );
  f.editor.setText("");
  f.submit("/recover");
  expect(f.editor.getText()).toBe("One");
});

test("what blocks a switch blocks a fork, before the list opens and on Enter", async () => {
  const f = client(saved({ text: "One" }));
  f.drafts.stagePath("tests/assets/checks.png");
  for (const command of ["/fork", "/clone"]) {
    f.submit(command);
  }
  expect(f.sent).toEqual([]);
  expect(f.text()).toContain(
    "Send the staged images or use /detach before switching. · ×2",
  );
  f.submit("/detach");
  await picker(f, [{ entryId: "e0", text: "One" }]);
  f.client.run.event({ type: "agent_start" });
  f.key("\r");
  expect(JSON.stringify(f.sent)).not.toContain("clone");
  expect(f.text()).toContain("Before switching: wait for run.");
});

test("a list that cannot be read keeps what is typed until Esc", () => {
  const f = client(saved({ text: "One" }));
  f.submit("/fork");
  expect(f.menu()).toEqual([" Loading prompts…", " Esc to cancel"]);
  f.editor.setText("typed");
  f.key("\r");
  f.sync.response({
    type: "response",
    command: "get_fork_messages",
    id: f.last("get_fork_messages"),
    success: false,
    error: "Gone",
  });
  expect(f.menu()[0]).toBe(" Could not list the prompts. Retry /fork.");
  f.key("\r");
  expect(f.sent).toHaveLength(1);
  f.key("\u001b");
  expect(f.editor.getText()).toBe("");
});

test("a picker's filter goes with it when Pi opens another session", () => {
  const f = client(saved({ text: "One" }));
  f.submit("/fork");
  f.editor.setText("typed");
  f.sync.refresh(true);
  expect(f.client.menu.active).toBe(false);
  expect(f.editor.getText()).toBe("");
});

test("a closed list stays closed when Pi answers late", async () => {
  const f = client(saved({ text: "One" }));
  f.submit("/fork");
  f.key("\u001b");
  f.sync.response({
    type: "response",
    command: "get_fork_messages",
    id: f.last("get_fork_messages"),
    success: true,
    data: { messages: [] },
  });
  await Bun.sleep(20);
  expect(f.client.menu.active).toBe(false);
});

test("a fork that cannot happen gets a plain answer", () => {
  const unsaved = saved();
  unlinkSync(unsaved);
  for (const [file, answer] of [
    [undefined, "Forking needs a saved session."],
    [unsaved, "Nothing to fork yet. Send a message first."],
  ] as const) {
    for (const command of ["/fork", "/clone"]) {
      const f = client(file);
      f.submit(command);
      expect(f.sent).toEqual([]);
      expect(f.text()).toContain(answer);
    }
  }
  const f = client(saved({ text: "One" }));
  f.submit("/clone");
  f.sync.response(cloned("1", true));
  f.load("1f578503", "Valve B");
  expect(f.text()).toContain("Fork cancelled.");
  expect(f.text()).not.toContain("Forked from");
  expect(f.session.ready).toBe(true);
});

test("a session that an extension opens meanwhile gets no receipt of the fork", () => {
  const f = client(saved({ text: "One" }));
  f.submit("/clone");
  f.sync.response(cloned("1"));
  f.sync.response({
    ...state,
    id: f.last("get_state"),
    data: { ...state.data, sessionId: uuid("99923ccc") },
  });
  f.sync.refresh(true);
  f.load("0d40c104");
  expect(f.session.ready).toBe(true);
  expect(f.text()).not.toContain("Forked from");
});

test("a failed fork leaves no receipt for the next session", () => {
  const f = client(saved({ text: "One" }));
  f.submit("/clone");
  f.sync.response({
    type: "response",
    command: "clone",
    id: "1",
    success: false,
    error: "Disk full",
  });
  f.load("1f578503", "Valve B");
  f.submit("/new");
  f.sync.response({
    type: "response",
    command: "new_session",
    id: f.last("new_session"),
    success: true,
    data: { cancelled: false },
  });
  f.load("0d40c104");
  expect(f.text()).not.toContain("Forked from");
});

test("/status has the ID, and for a fork its original", () => {
  const stats = {
    sessionFile: "/x.jsonl",
    sessionId: "x",
    userMessages: 0,
    assistantMessages: 0,
    toolCalls: 0,
    toolResults: 0,
    totalMessages: 0,
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    cost: 0,
  };
  const rows = (copied: boolean) =>
    statusPanel("/status", state.data, stats, {}, 0, {
      id: "99923ccc",
      origin: { id: "1f578503", name: "Valve B", copied },
    })
      .render(80)
      .map(stripTerminalSequences)
      .join("\n");
  expect(rows(true)).toContain(" ID             99923ccc\n");
  expect(rows(true)).toContain(" Fork of        1f578503 · Valve B\n");
  expect(rows(false)).toContain(" Started from   1f578503 · Valve B\n");
});

// The extension names the fork before Pi answers the client.
async function name(
  original: string | undefined,
  {
    auto = false,
    others = [],
  }: { auto?: boolean; others?: Array<string> } = {},
) {
  const dir = mkdtempSync(join(home, "names-"));
  const make = (title?: string, mark = false) => {
    const manager = SessionManager.create(home, dir);
    manager.appendMessage({ role: "user", content: "One", timestamp: 1 });
    manager.appendMessage(assistantMessage());
    if (title) {
      manager.appendSessionInfo(title);
    }
    if (mark) {
      manager.appendCustomEntry("pi-hand:auto-title", {});
    }
    return manager;
  };
  for (const other of others) {
    make(other);
  }
  const from = make(original, auto);
  const fork = make();
  const handlers = hooks();
  setupTitles(
    api({
      on: handlers.on,
      setSessionName: (title) => void fork.appendSessionInfo(title),
      appendEntry: (type, data) => void fork.appendCustomEntry(type, data),
    }),
    () => true,
  );
  handlers.fire(
    "session_start",
    { previousSessionFile: required(from.getSessionFile()) },
    context({ mode: "rpc", cwd: home, sessionManager: fork }),
  );
  // Naming reads the other sessions first. On a busy machine that takes a while.
  for (let i = 0; i < 100 && fork.getSessionName() === undefined; i++) {
    await Bun.sleep(original ? 20 : 1);
  }
  await Bun.sleep(20);
  const last = fork.getEntries().at(-1);
  return [fork.getSessionName(), last?.type === "custom"];
}

test("a fork gets the next free number, and the model may retitle only its own names", async () => {
  expect(await name("Valve B")).toEqual(["Valve B · fork 1", false]);
  expect(await name("Valve B", { auto: true })).toEqual([
    "Valve B · fork 1",
    true,
  ]);
  const others = ["Valve B · fork 1", "Valve B · fork 2", "Pump · fork 3"];
  expect(await name("Valve B · fork 1", { others })).toEqual([
    "Valve B · fork 3",
    false,
  ]);
  expect(await name(undefined)).toEqual([undefined, false]);
});
