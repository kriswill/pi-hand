// On native Windows, Ctrl+C copies selected text and does nothing else.
// Escape stops, cancels and closes. Other systems keep both keys.
import { describe, expect, test } from "bun:test";
import { inspectorTitle } from "../src/context/inspector.ts";
import { cleanup, repaired } from "../tui/showcase.ts";
import { catalog } from "../tui/commands.ts";
import { ReloadDraft } from "../tui/reload.ts";
import { del, down, enter, esc, host, up } from "./queue-fixture.ts";
import { fixture, state } from "./session-fixture.ts";
import { response } from "./retained-fixture.ts";

type Host = ReturnType<typeof host>;
const ctrlC = "\u0003",
  released = "\u001b[27;1:3u",
  abort = { type: "abort" };
const formats = [
  ctrlC,
  "\u001b[99;5u",
  "\u001b[99;5:2u",
  "\u001b[99;5:3u",
  "\u001b[27;5;99~",
];
const ask = (h: Host, q: object = { method: "confirm", message: "Choose" }) =>
  h.events.receive({
    type: "extension_ui_request",
    id: "q",
    title: "Check?",
    method: "confirm",
    message: "Choose",
    ...q,
  });
const settle = (h: Host) => {
  h.client.run.event({ type: "agent_settled", aborted: false });
  h.owner.finish();
};
// What the console delivers when it handles the key itself.
function interrupt(h: Host) {
  const before = process.listeners("SIGINT");
  const remove = h.keys.listenForShutdown(h.shutdown);
  try {
    for (const listener of process.listeners("SIGINT")) {
      if (!before.includes(listener)) {
        listener("SIGINT");
      }
    }
  } finally {
    remove();
  }
}
// Everything but the running clock.
const seen = (h: Host) => ({
  rows: h.frame().filter((row) => !/interrupt|\d+s\b/u.test(row)),
  text: h.editor.getText(),
  cursor: h.editor.getCursor(),
  sent: [...h.sent],
  closing: h.session.closing,
  held: h.owner.status,
});

type State = {
  open: (h: Host) => void;
  // Escape, and what has happened after it.
  out?: Array<string>;
  done?: (h: Host) => void;
  // Nothing for Ctrl+C to do on other systems either.
  inert?: boolean;
};
const sentLast = (command: object) => (h: Host) =>
  expect(h.sent.at(-1)).toEqual(command);
const closed = (h: Host) => {
  expect(h.client.menu.active).toBe(false);
  expect(h.client.dialog.active).toBe(false);
  expect(h.drafts.paste.active).toBe(false);
};
const cancelled = (h: Host) => {
  closed(h);
  expect(h.sent.at(-1)).toMatchObject({ id: "q", cancelled: true });
};
const list = (h: Host) => h.key("one", enter, "two", enter, up);
const states: Record<string, State> = {
  "idle draft": {
    open(h) {
      settle(h);
      h.key("half a prompt");
    },
  },
  run: { open() {}, done: sentLast(abort) },
  "run with a draft": {
    open: (h) => h.key("half a prompt"),
    done(h) {
      sentLast(abort)(h);
      expect(h.editor.getText()).toBe("half a prompt");
    },
  },
  "shell command": {
    open(h) {
      settle(h);
      h.key("!!echo test", enter);
      expect(h.session.shell.running).toBe(true);
    },
    done: sentLast({ type: "abort_bash" }),
  },
  "/ menu": {
    open(h) {
      settle(h);
      h.client.menu.items = catalog([]);
      h.key("/mo");
      expect(h.client.menu.active).toBe(true);
    },
    done(h) {
      closed(h);
      expect(h.editor.getText()).toBe("/mo");
    },
  },
  "? shortcuts": {
    open(h) {
      settle(h);
      h.key("?");
      expect(h.client.menu.active).toBe(true);
    },
    done: closed,
  },
  "picker with a filter": {
    open(h) {
      settle(h);
      h.client.menu.choose("Pick", [
        { group: "Model", name: "one", description: "" },
        { group: "Model", name: "two", description: "" },
      ]);
      h.key("tw");
      expect(h.client.menu.choosing).toBe(true);
    },
    done(h) {
      closed(h);
      expect(h.editor.getText()).toBe("");
    },
  },
  "confirm dialog": { open: ask, done: cancelled },
  "input dialog": {
    open(h) {
      ask(h, { method: "input" });
      h.frame();
      h.key("typed");
    },
    done: cancelled,
  },
  "context view": {
    open(h) {
      settle(h);
      const list = { token: "t", usage: "~1 / 9 tokens", proposal: "" };
      ask(h, {
        method: "select",
        title: inspectorTitle,
        options: [JSON.stringify(list)],
      });
      expect(h.frame().join("\n")).toContain("◈ Context");
    },
    done: cancelled,
  },
  "paste question": {
    open(h) {
      settle(h);
      h.key("\u001b[200~/tmp/synthetic.png\u001b[201~");
      expect(h.drafts.paste.active).toBe(true);
    },
    done: closed,
  },
  "clipboard read": {
    open(h) {
      settle(h);
      Reflect.set(h.drafts, "reading", new AbortController());
      expect(h.drafts.readingClipboard).toBe(true);
    },
    done: (h) => expect(h.drafts.readingClipboard).toBe(false),
  },
  "run under the / menu": {
    open(h) {
      h.client.menu.items = catalog([]);
      h.key("/mo");
      expect(h.client.menu.active).toBe(true);
    },
    out: [esc, esc],
    done: sentLast(abort),
  },
  "queue list": {
    open(h) {
      list(h);
      expect(h.queue?.open).toBe(true);
    },
    out: [esc, down, esc],
    done(h) {
      expect(h.queue?.open).toBe(false);
      expect(h.sent).toEqual([abort]);
    },
  },
  "queue list with an open edit": {
    open(h) {
      list(h);
      h.key(enter, " more");
    },
    out: [esc, down, esc, down, esc],
    done: sentLast(abort),
  },
  "queue list just closed": {
    open(h) {
      list(h);
      h.key(esc);
    },
    out: [released, esc],
    done: sentLast(abort),
  },
  "held prompts": {
    open(h) {
      h.key("one", enter);
      settle(h);
      h.owner.stop();
    },
    inert: true,
  },
};

for (const [name, { open, out = [esc], done, inert }] of Object.entries(
  states,
)) {
  describe(name, () => {
    test("Windows: Ctrl+C does nothing, Escape is the way out", () => {
      using h = host(92, true, true);
      open(h);
      const before = seen(h);
      for (const key of formats) {
        h.key(key);
        expect(seen(h)).toEqual(before);
      }
      interrupt(h);
      expect(seen(h)).toEqual(before);
      expect(h.frame().join("\n")).not.toContain("Ctrl+C");
      h.key(...out);
      done?.(h);
      expect(h.session.closing).toBe(false);
      expect(h.frame().join("\n")).not.toContain("Ctrl+C");
    });
    test("elsewhere: Ctrl+C still acts", () => {
      using h = host();
      open(h);
      const before = seen(h);
      h.key(ctrlC);
      if (!inert) {
        expect(seen(h)).not.toEqual(before);
      }
    });
  });
}

// Drags over the start of the row, which itself copies on release.
function select(windows: boolean, open: (h: Host) => void = () => {}) {
  const h = host(92, true, windows);
  h.client.chat.user("Synthetic words");
  open(h);
  const written: Array<string> = [];
  h.client.terminal.write = (data) => void written.push(data);
  const y = h.row("Synthetic words");
  h.mouse(0, y, "press");
  h.mouse(30, y, "drag");
  h.mouse(30, y, "release");
  const copies = () =>
    written.splice(0).flatMap((data) =>
      data
        .split("\u001b]52;c;")
        .slice(1)
        .map((s) =>
          Buffer.from(s.split("\u0007", 1)[0] ?? "", "base64").toString(),
        ),
    );
  return { h, copies, text: copies() };
}
describe("text selected in pi-hand", () => {
  for (const [name, open] of [
    ["run", () => {}],
    ["idle draft", states["idle draft"]?.open],
    ["queue list", list],
  ] as const) {
    test(`Windows: ${name}, Ctrl+C copies it as releasing the mouse did`, () => {
      const { h, copies, text } = select(true, open);
      using _ = h;
      expect(text).toHaveLength(1);
      expect(text[0]).toContain("Synthetic words");
      const { sent, text: draft } = seen(h);
      for (const key of [ctrlC, "\u001b[99;5u", "\u001b[27;5;99~"]) {
        h.key(key);
        expect(copies()).toEqual(text);
      }
      expect(h.frame().join("\n")).toContain("Copied!");
      // A held key and its release copy no more.
      h.key("\u001b[99;5:2u", "\u001b[99;5:3u");
      expect(copies()).toEqual([]);
      interrupt(h);
      expect(copies()).toEqual(text);
      expect(seen(h)).toMatchObject({ sent, text: draft });
    });
  }
  test("elsewhere: Ctrl+C stops the run and copies nothing", () => {
    const { h, copies } = select(false);
    using _ = h;
    h.key(ctrlC);
    expect(copies()).toEqual([]);
    expect(h.sent).toEqual([abort]);
  });
});

describe("Windows: Escape after the queue list", () => {
  const notice = "↓ then Esc stops the job";
  test("one held Escape closes the list and never stops the job", () => {
    using h = host(92, true, true);
    list(h);
    h.key(esc, esc, "\u001b[27;1:2u", esc);
    expect(h.sent).toEqual([]);
    expect(h.frame().join("\n")).toContain(notice);
    // Not another key: it does nothing at all.
    h.key(ctrlC, esc);
    expect(h.sent).toEqual([]);
    h.key(down, esc);
    expect(h.sent).toEqual([abort]);
  });
  test("closed with the mouse, the first Escape stops the job", () => {
    using h = host(92, true, true);
    list(h);
    h.click("[Done]");
    expect(h.frame().join("\n")).toContain("esc to interrupt");
    h.key(esc);
    expect(h.sent).toEqual([abort]);
  });
  test("an edit kept in a small window", () => {
    using h = host(56, true, true);
    list(h);
    h.key(del);
    Object.defineProperty(h.client.terminal, "rows", { value: 9 });
    h.frame();
    h.key(esc, esc);
    expect(h.frame().join("\n")).toContain(`Edit kept · ${notice}`);
    h.key(released, esc);
    expect(h.sent).toEqual([abort]);
  });
  test("a shell command behind a cancelled quit question", () => {
    using h = host(92, true, true);
    h.key("one", enter);
    settle(h);
    Object.defineProperty(h.session.shell, "running", { value: true });
    h.key("/quit", enter);
    expect(h.frame().join("\n")).toContain("lose unsent work");
    h.key("d", "i", "s", "c", ctrlC, esc, esc);
    expect(h.sent).toEqual([]);
    expect(h.frame().join("\n")).toContain(notice);
    h.key(down, esc);
    expect(h.sent).toEqual([{ type: "abort_bash" }]);
  });
});
test("Windows: Ctrl+C does not restart the typed quit answer", () => {
  using h = host(92, true, true);
  h.key("one", enter);
  settle(h);
  h.owner.revoke();
  h.key("/quit", enter, "d", "i", "s", "c");
  const before = h.frame();
  expect(before.join("\n")).toContain("Enter: disc");
  h.key(ctrlC);
  expect(h.frame()).toEqual(before);
});

for (const windows of [true, false]) {
  test(`a restart that holds a draft, windows=${windows}`, () => {
    const { press, session, restart } = fixture(undefined, windows);
    session.closing = true;
    restart.restarting = state.data;
    press("late");
    press(ctrlC);
    expect(restart.late.text).toBe(windows ? "late" : "");
    press(ctrlC);
    expect(!!restart.restarting).toBe(windows);
    // The way out on screen.
    for (const _ of "late") {
      press("\u007f");
    }
    expect(restart.late.text).toBe("");
  });
  test(`a draft held at startup, windows=${windows}`, () => {
    const held = new ReloadDraft();
    const { press, session } = fixture(undefined, windows, held);
    press("held");
    press(ctrlC);
    expect(held.text).toBe(windows ? "held" : "");
    expect(session.closing).toBe(false);
  });
}

// The demo sends its next prompt by itself, unless the user stopped it.
function demoGoesOn(windows: boolean, key: string) {
  using h = host(92, false, windows);
  h.client.run.event({ type: "agent_settled", aborted: false });
  h.playback.ready();
  h.playback.advance({
    type: "message_end",
    message: {
      ...response(40),
      content: [{ type: "text", text: repaired }],
    },
  });
  h.key(key);
  h.playback.settle("completed");
  return h.sent.some((x) =>
    JSON.stringify(x).includes(JSON.stringify(cleanup)),
  );
}
test("playback: Windows stops it with Escape only, elsewhere Ctrl+C does", () => {
  expect(demoGoesOn(true, ctrlC)).toBe(true);
  expect(demoGoesOn(true, esc)).toBe(false);
  expect(demoGoesOn(false, ctrlC)).toBe(false);
  expect(demoGoesOn(false, esc)).toBe(true);
});
