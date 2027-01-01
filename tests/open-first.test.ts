// `pi-hand resume` and `pi-hand login` in today's client. blood/client/client_tests.blood has
// the same for the next one, and tests/wasm-launch.ts plays both on real Pi.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { reloadPlan } from "../tui/launch.ts";
import { options } from "../tui/options.ts";
import { field } from "../src/values.ts";
import { tree } from "./config-fixture.ts";
import { testModel } from "./pi-fixture.ts";
import { fixture, state } from "./session-fixture.ts";

const t = tree();
const profile = process.env.PI_CODING_AGENT_DIR;
beforeAll(() => {
  process.env.PI_CODING_AGENT_DIR = t.dir("agent");
});
afterAll(() => {
  if (profile === undefined) {
    delete process.env.PI_CODING_AGENT_DIR;
  } else {
    process.env.PI_CODING_AGENT_DIR = profile;
  }
  t.remove();
});

const done = { type: "response", success: true } as const;
function starting(open: "resume" | "login") {
  const all = fixture(undefined, false, undefined, open);
  const { client, events, sent, sync } = all;
  const { menu } = client;
  /** The number that the client gave its last request of this kind. */
  const id = (type: string) => {
    const at = sent.findLastIndex((command) => field(command, "type") === type);
    expect([type, at]).not.toEqual([type, -1]);
    return String(at + 1);
  };
  const titles: Array<string> = [];
  const choose = menu.choose.bind(menu);
  menu.choose = (title, ...more) => {
    titles.push(title);
    return choose(title, ...more);
  };
  sync.refresh(true);
  return {
    ...all,
    /** Until then it reads the profile, which must be the one of this test. */
    async loaded() {
      while (menu.choosing && titles.at(-1)?.startsWith("Loading")) {
        await Bun.sleep(5);
      }
      expect(titles.at(-1)).toMatch(
        open === "login" ? /^Sign in with Pi/u : /other saved|^Resume/u,
      );
    },
    menu,
    id,
    state: () => events.receive({ ...state, id: id("get_state") }),
    messages: () =>
      events.receive({
        ...done,
        command: "get_messages",
        id: id("get_messages"),
        data: { messages: [] },
      }),
    commands: () =>
      events.receive({
        ...done,
        command: "get_commands",
        id: id("get_commands"),
        data: { commands: [] },
      }),
  };
}

for (const open of ["resume", "login"] as const) {
  test(`${open} opens once, as soon as the session is there and a question is answered`, async () => {
    const pi = starting(open);
    const { client, events, sent, sync, editor, menu } = pi;
    const { config, dialog } = client;
    pi.state();
    pi.messages();
    expect(menu.choosing).toBe(false);
    events.receive({
      type: "extension_ui_request",
      id: "q",
      method: "confirm",
      title: "Sure?",
      message: "",
    });
    pi.commands();
    expect(client.session.ready).toBe(true);
    expect([dialog.active, menu.choosing, config.open]).toEqual([
      true,
      false,
      open,
    ]);
    const before = sent.length;
    dialog.cancel();
    expect([menu.choosing, config.open]).toEqual([true, undefined]);
    // Only the answer to the question went to Pi.
    expect(sent.slice(before)).toEqual([
      { type: "extension_ui_response", id: "q", cancelled: true },
    ]);
    await pi.loaded();
    menu.dismiss();
    sync.refresh(true);
    client.session.settled?.();
    expect(menu.choosing).toBe(false);
    expect(editor.getText()).toBe("");
  });

  test(`${open} leaves alone what the user has begun to type, paste or attach`, () => {
    const begun: Record<string, (pi: ReturnType<typeof starting>) => void> = {
      text: ({ editor }) => editor.setText("half a prompt"),
      picture: ({ drafts }) =>
        void drafts.pictures.add(
          { type: "image", data: "AA==", mimeType: "image/png" },
          "a.png",
        ),
      path: ({ drafts }) =>
        void drafts.paste.offer("\u001b[200~/a/b.png\u001b[201~"),
      paste: ({ actions }) => {
        const input = new EventEmitter();
        actions.watchPaste(input);
        input.emit("data", "x\u001b[20");
        input.emit("data", "0~half");
      },
    };
    for (const [what, begin] of Object.entries(begun)) {
      const pi = starting(open);
      const { client, editor, menu, drafts } = pi;
      const notes: Array<string> = [];
      client.chat.note = (text) => void notes.push(text);
      begin(pi);
      const text = editor.getText();
      pi.state();
      pi.messages();
      pi.commands();
      expect([what, client.session.ready, menu.choosing]).toEqual([
        what,
        true,
        false,
      ]);
      expect(editor.getText()).toBe(text);
      expect(drafts.pictures.count).toBe(what === "picture" ? 1 : 0);
      expect(notes.filter((note) => note.startsWith("The prompt"))).toEqual([
        `The prompt is in use, so nothing opened. Type /${open} when you are done.`,
      ]);
      // Not later either.
      editor.setText("");
      client.session.settled?.();
      expect([what, menu.choosing]).toEqual([what, false]);
    }
  });

  test(`${open} waits until the remembered model is set`, async () => {
    t.write("agent/pi-hand-model.json", '{"provider":"p","id":"m"}');
    try {
      const pi = starting(open);
      const { client, events, menu, sent } = pi;
      pi.state();
      expect(sent.at(-1)).toEqual({
        type: "set_model",
        provider: "p",
        modelId: "m",
      });
      expect([client.session.ready, menu.choosing]).toEqual([false, false]);
      events.receive({
        ...done,
        command: "set_model",
        id: pi.id("set_model"),
        data: testModel({ provider: "p", id: "m" }),
      });
      pi.state();
      pi.messages();
      expect(menu.choosing).toBe(false);
      pi.commands();
      expect(menu.choosing).toBe(true);
      await pi.loaded();
      menu.dismiss();
      client.session.settled?.();
      expect(menu.choosing).toBe(false);
    } finally {
      t.write("agent/pi-hand-model.json", "{}");
    }
  });
}
test("a paste that has ended is no longer under way", async () => {
  const { actions, editor, menu, ...pi } = starting("resume");
  const input = new EventEmitter();
  actions.watchPaste(input);
  input.emit("data", "\u001b[200~all of it\u001b[2");
  input.emit("data", "01~");
  editor.setText("");
  pi.state();
  pi.messages();
  pi.commands();
  expect(menu.choosing).toBe(true);
  expect(input.listenerCount("data")).toBe(0);
  await pi.loaded();
});
test("a live reload does not open it again", () => {
  const config = options(["--open=login", "--no-mcp"]);
  expect(config.open).toBe("login");
  expect(config.args).toEqual(["--no-mcp"]);
  const { args } = reloadPlan(config, { ...state.data });
  expect(args).toEqual(["--no-mcp", "--thinking", "off"]);
});
