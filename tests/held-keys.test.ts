import { describe, expect, test } from "bun:test";
import {
  acceptImages,
  altEnter,
  ctrlQ,
  enter,
  esc,
  host,
  notes,
  pixel,
  prompts,
  reply,
  up,
} from "./keyboard-fixture.ts";
import { connected } from "./queue-pi.ts";

const marked = {
  "Ctrl+Q": "\u001b[113;5:2u",
  Enter: "\u001b[13;1:2u",
  Up: "\u001b[1;1:2A",
  Escape: "\u001b[27;1:2u",
};
const f = (key: string, count = 5) => Array.from({ length: count }, () => key);

describe("one attempt while Ctrl+Q stays down through a refusal", () => {
  for (const windows of [true, false]) {
    for (const repeat of [ctrlQ, marked["Ctrl+Q"]]) {
      test(`windows=${windows} ${JSON.stringify(repeat)}`, () => {
        using h = host(windows, "Ctrl+Q");
        acceptImages(h);
        h.drafts.pictures.add(pixel, "one");
        h.key("check", ctrlQ, ...f(repeat));
        reply(h, false);
        h.key(...f(repeat));
        expect(prompts(h)).toHaveLength(1);
        expect(h.editor.getText()).toBe("check");
        expect(h.drafts.pictures.count).toBe(1);
        if (repeat === ctrlQ) {
          const said = "Press another key first, then Ctrl+Q.";
          expect(notes(h).split(said)).toHaveLength(2);
        }
        // Any edit makes the next press a new one.
        h.key("!", ctrlQ);
        expect(prompts(h)).toHaveLength(2);
      });
    }
  }
  test("releasing Ctrl+Q ends it, whichever key goes up first", () => {
    for (const release of ["\u001b[113;5:3u", "\u001b[113;1:3u"]) {
      using h = host(true);
      h.key("check", "\u001b[113;5u");
      reply(h, false);
      h.key(release, "\u001b[113;5u");
      expect(prompts(h)).toHaveLength(2);
    }
  });
  test("a refusal before anything is sent counts too", () => {
    using h = host(true);
    h.drafts.pictures.add(pixel, "one");
    h.key("check", ...f(ctrlQ));
    expect(prompts(h)).toEqual([]);
    expect(notes(h).split("does not accept images")).toHaveLength(2);
    expect(h.editor.getText()).toBe("check");
  });
});
describe("the Ctrl+Q rule leaves other keys alone", () => {
  for (const [name, key] of [
    ["Enter", enter],
    ["Alt+Enter", altEnter],
  ] as const) {
    test(`${name} may try again at once`, () => {
      using h = host(true);
      h.key("check", key);
      reply(h, false);
      h.key(key);
      expect(prompts(h)).toHaveLength(2);
      expect(h.editor.getText()).toBe("");
      expect(notes(h)).not.toContain("Press another key first");
    });
  }
  test("where Ctrl+Q queues nothing, it is left alone", () => {
    using h = host(false, "Alt+Enter");
    h.key("check", enter, ctrlQ);
    reply(h, false);
    h.key(ctrlQ);
    expect(notes(h)).not.toContain("Press another key first");
  });
  test("a dialog still takes Enter after a refusal", () => {
    using h = host(true);
    h.key("check", enter);
    reply(h, false);
    h.events.receive({
      type: "extension_ui_request",
      id: "q",
      method: "input",
      title: "Name?",
    });
    h.screen();
    h.key(enter);
    expect(h.sent.at(-1)).toMatchObject({ type: "extension_ui_response" });
  });
});

for (const [name, key] of [
  ["Enter", enter],
  ["Alt+Enter", altEnter],
  ["Ctrl+Q", ctrlQ],
] as const) {
  test(`the filtered guest gives text and pictures back: ${name}`, () => {
    using h = host(false, "Ctrl+Q", (text) => !text.includes("no"));
    acceptImages(h);
    h.drafts.pictures.add(pixel, "one");
    const pictures = h.drafts.pictures.current;
    h.key("no", "\u001b[13;2u", "way", key);
    expect(h.sent).toEqual([]);
    expect(h.editor.getText()).toBe("no\nway");
    expect(h.drafts.pictures.current).toBe(pictures);
    expect(notes(h)).toContain("Command unavailable");
  });
}

function queued(...texts: Array<string>) {
  const h = connected();
  for (const text of texts) {
    h.type(text, altEnter);
  }
  return h;
}
for (const how of ["marked", "unmarked"] as const) {
  const held = (name: "Up" | "Escape" | "Enter", key: string) =>
    f(how === "marked" ? marked[name] : key);
  describe(`held keys and the queue, ${how}`, () => {
    test("Up opens the list once and asks Pi once", () => {
      using h = queued("A", "B");
      h.key(up, ...held("Up", up));
      h.pi.read();
      h.type(...held("Up", up));
      expect(h.screen()).toContain("› ⠿ #1");
      expect(h.pi.commands.filter((x) => x === "clear_queue")).toHaveLength(1);
    });
    test("Up recalls one prompt and does not run on into the history", () => {
      using h = queued("sent before", "A");
      h.pi.take();
      h.pi.announce();
      h.pi.signal();
      h.type(up, ...held("Up", up));
      expect(h.editor.getText()).toBe("A");
    });
    test("Up that came too late does not bring back what was sent", () => {
      using h = queued("A");
      h.key(up);
      h.pi.take();
      h.pi.read();
      h.pi.announce();
      h.pi.signal();
      h.type(...held("Up", up));
      expect(h.screen()).toContain("already sent");
      expect(h.editor.getText()).toBe("");
      // A new press is a new wish.
      h.type("x", "\u007f", up);
      expect(h.editor.getText()).toBe("A");
    });
  });
  describe(`held Escape and Enter, ${how}`, () => {
    test("Escape closes the list, and does not stop the reply", () => {
      using h = queued("A", "B");
      h.type(up, esc, ...held("Escape", esc));
      expect(h.screen()).not.toContain("Queue paused");
      expect(h.sent).not.toContainEqual({ type: "abort" });
      expect(h.pi.waiting).toEqual(["A", "B"]);
    });
    test("Escape cancels the wait once", () => {
      using h = queued("A", "B");
      h.pi.take();
      h.type(up, esc, ...held("Escape", esc));
      expect(h.sent).not.toContainEqual({ type: "abort" });
      expect(h.pi.commands).not.toContain("clear_queue");
    });
    test("Enter opens an edit and does not close it; saves and stays", () => {
      using h = queued("A", "B");
      h.type(up, enter, ...held("Enter", enter));
      expect(h.screen()).toContain("Editing");
      h.type("!", enter, ...held("Enter", enter));
      expect(h.screen()).not.toContain("Editing");
      h.type(esc);
      expect(h.pi.waiting).toEqual(["A!", "B"]);
    });
    test("Enter sends one prompt behind held ones", () => {
      using h = queued("A", "B");
      h.type(up);
      h.key(esc, "C", enter, ...held("Enter", enter));
      h.pi.read();
      expect(h.pi.waiting.toSorted()).toEqual(["A", "B", "C"]);
    });
  });
}
