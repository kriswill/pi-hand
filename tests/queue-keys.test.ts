import { describe, expect, test } from "bun:test";
import { catalog } from "../tui/commands.ts";
import { altEnter, del, down, enter, esc, host, up } from "./queue-fixture.ts";
import { pixel, text as screen } from "./queue-panel-fixture.ts";
import type { Host } from "./queue-panel-fixture.ts";

const ctrlQ = "\u0011",
  enhanced = "\u001b[113;5u",
  repeat = "\u001b[113;5:2u",
  release = "\u001b[113;5:3u",
  back = "\u007f",
  undo = "\u001f";
const newlines = {
  "Shift+Enter": "\u001b[13;2u",
  "Ctrl+J": "\n",
  "enhanced Ctrl+J": "\u001b[106;5u",
};
const text = (h: Host) => h.editor.getText();
type Open = () => Host;

function waiting(open: Open) {
  test("Ctrl+Q: picture, recall, hint and requeue stay in one lane", () => {
    using h = open();
    h.drafts.pictures.add(pixel, "one");
    const pictures = h.drafts.pictures.current;
    h.key("review", ctrlQ, repeat, release, ctrlQ);
    expect(h.owner.count).toBe(1);
    expect(h.owner.take("steer")).toBeUndefined();
    // Undo cannot bring back a queued draft.
    h.key(undo);
    expect(text(h)).toBe("");
    h.key(up);
    expect(text(h)).toBe("review");
    expect(h.drafts.pictures.current).toEqual(pictures);
    expect(screen(h)).toContain("Ctrl+Q later");
    expect(screen(h)).not.toContain("Alt+Enter");
    h.key("!", ctrlQ);
    const item = h.owner.take("followUp");
    expect([item?.text, item?.pictures]).toEqual(["review!", pictures]);
    expect(h.sent).toEqual([]);
  });
  test("a held or released key never queues a newer draft", () => {
    using h = open();
    h.key("newer", repeat, release);
    expect([h.owner.count, text(h), h.sent.length]).toEqual([0, "newer", 0]);
  });
  test("idle keeps the draft, cursor and picture", () => {
    using h = open();
    h.client.run.event({ type: "agent_settled", aborted: false });
    h.drafts.pictures.add(pixel, "one");
    h.key("draft", "\u001b[D");
    const cursor = h.editor.getCursor();
    h.key(ctrlQ, enhanced);
    expect([h.owner.count, h.sent.length]).toEqual([0, 0]);
    expect([text(h), h.drafts.pictures.count]).toEqual(["draft", 1]);
    expect(h.editor.getCursor()).toEqual(cursor);
  });
  for (const [name, newline] of Object.entries(newlines)) {
    test(`${name} adds a line, then Ctrl+Q queues both`, () => {
      using h = open();
      h.key("one", newline, "two");
      expect([h.owner.count, text(h)]).toEqual([0, "one\ntwo"]);
      h.key(ctrlQ);
      expect(h.owner.take("followUp")?.text).toBe("one\ntwo");
      expect(h.sent).toEqual([]);
    });
  }
  test("a stopped list refuses every press and keeps the text and picture", () => {
    using h = open();
    h.queue?.stop();
    h.drafts.pictures.add(pixel, "one");
    h.key("held", ctrlQ, ctrlQ, " ", "\u007f", ctrlQ);
    expect([h.owner.count, h.sent.length]).toEqual([0, 0]);
    expect([text(h), h.drafts.pictures.count]).toEqual(["held", 1]);
    expect(screen(h)).toContain("Not queued · Pi is stopping");
  });
}
function commands(open: Open) {
  // Pi expands templates and skills, but not ahead of the prompts held here.
  for (const name of ["/review", "/review tests", "/skill:tidy"]) {
    test(`${name} waits behind held prompts as typed`, () => {
      using h = open();
      h.client.menu.items = catalog([
        { name: "review", source: "prompt" },
        { name: "review-all", source: "prompt" },
        { name: "skill:tidy", source: "skill" },
      ]);
      h.key("first", ctrlQ, ...Array.from(name), ctrlQ, repeat, ctrlQ);
      expect(h.sent).toEqual([]);
      for (let press = 0; press < 3; press++) {
        h.key(undo);
        expect(text(h)).toBe("");
      }
      expect(h.owner.count).toBe(2);
      expect(h.owner.take("followUp")?.text).toBe("first");
      expect(h.owner.take("followUp")).toMatchObject({
        text: name,
        message: name,
        pictures: [],
      });
    });
  }
  for (const [draft, cue] of [
    ["/rev", "exact name"],
    ["/revew", "exact name"],
    ["/quit", "Press Enter to run a command"],
    ["!ls", "Press Enter to run a command"],
  ] as const) {
    test(`${draft} is neither queued nor run`, () => {
      using h = open();
      h.client.menu.items = catalog([{ name: "review", source: "prompt" }]);
      h.key(...Array.from(draft), ctrlQ);
      expect([h.owner.count, h.sent.length, text(h)]).toEqual([0, 0, draft]);
      expect(h.session.closing).toBe(false);
      expect(screen(h)).toContain(cue);
    });
  }
}
function editing(open: Open) {
  test("the open list and its inline edit ignore Ctrl+Q", () => {
    using h = open();
    h.key("one", enter, "two", enter, up, ctrlQ, enhanced);
    expect(screen(h)).toContain("Queue paused");
    h.key(enter, " more", ctrlQ, enhanced);
    expect(screen(h)).toContain("Enter save");
    h.key(enter, esc);
    expect(h.owner.take("steer")?.text).toBe("one more");
    expect(h.owner.take("steer")?.text).toBe("two");
    expect(h.owner.take("followUp")).toBeUndefined();
    expect(h.sent).toEqual([]);
  });
  test("one edited and one removed: only the edited prompt transfers, once", () => {
    using h = open();
    h.key("first", ctrlQ, "second", ctrlQ, "draft");
    h.drafts.pictures.add(pixel, "mine");
    const pictures = h.drafts.pictures.current;
    h.click("queued");
    h.key(enter, " edited", enter, down, del);
    expect(h.owner.take("followUp")).toBeUndefined();
    h.click("[Done]");
    expect(h.owner.take("followUp")?.text).toBe("first edited");
    expect(h.owner.take("followUp")).toBeUndefined();
    expect([text(h), h.drafts.pictures.current]).toEqual(["draft", pictures]);
    expect(h.sent).toEqual([]);
  });
}
for (const windows of [true, false]) {
  const open = () => host(92, true, windows, "Ctrl+Q");
  describe(windows ? "native Windows" : "WSL", () => {
    waiting(open);
    commands(open);
    editing(open);
  });
}
test("Linux and macOS name Alt+Enter and give Ctrl+Q no action", () => {
  using h = host();
  h.key("draft", ctrlQ, enhanced);
  expect([h.owner.count, text(h)]).toEqual([0, "draft"]);
  h.key(altEnter, up);
  expect(screen(h)).toContain("Alt+Enter later");
});

// Undo never goes behind text the list returned, nor from one surface to another.
function floor(h: Host, key: string, shows: () => string, loaded: string) {
  for (let press = 0; press < 3; press++) {
    h.key(key);
    expect(shows()).toBe(loaded);
  }
  h.key(" more", key);
  expect(shows()).toBe(loaded);
  h.key("x", back, key);
  expect(shows()).toBe(loaded + "x");
  h.key(key, key, key);
  expect(shows()).toBe(loaded);
}
for (const key of ["\u001a", "\u001b[122;5u", undo]) {
  describe(`native Windows undo ${JSON.stringify(key)}`, () => {
    for (const send of [enter, ctrlQ]) {
      test(`a recalled prompt and picture stay: ${JSON.stringify(send)}`, () => {
        using h = host(92, true, true);
        h.drafts.pictures.add(pixel, "one");
        const pictures = h.drafts.pictures.current;
        h.key("waiting", send, up);
        floor(h, key, () => text(h), "waiting");
        expect(h.drafts.pictures.current).toEqual(pictures);
        h.key(send);
        const item = h.owner.take(send === enter ? "steer" : "followUp");
        expect([item?.text, item?.pictures]).toEqual(["waiting", pictures]);
      });
    }
    test("an inline edit starts at the original prompt", () => {
      using h = host(92, true, true);
      h.key("one", enter, "two", enter, up, enter);
      const shows = () =>
        h
          .frame()
          .map((line) => line.replace("›", "").trim())
          .find((line) => line.startsWith("one")) ?? "";
      floor(h, key, shows, "one");
      h.key(enter, esc);
      expect(h.owner.take("steer")?.text).toBe("one");
      expect(h.owner.take("steer")?.text).toBe("two");
    });
  });
}
for (const key of ["\u001a", "\u001b[122;5u"]) {
  test(`list undo restores a removal, not the draft: ${JSON.stringify(key)}`, () => {
    using h = host(92, true, true);
    h.key("one", enter, "two", enter, "draft");
    h.click("queued");
    h.key(down, del);
    expect(screen(h)).not.toContain("#2 Steer");
    h.key(key);
    expect(screen(h)).toContain("#2 Steer");
    h.key(esc);
    expect([text(h), h.owner.count, h.sent.length]).toEqual(["draft", 2, 0]);
  });
}
for (const followUp of ["Alt+Enter", "Ctrl+Q"] as const) {
  test(`${followUp === "Ctrl+Q" ? "WSL" : "Linux and macOS"} undo and a prompt taken back`, () => {
    using h = host(92, true, false, followUp);
    h.key("waiting", enter, up, "\u001a");
    expect(text(h)).toBe("waiting");
    h.key(undo);
    expect(text(h)).toBe(followUp === "Ctrl+Q" ? "waiting" : "");
  });
}
