import { describe, expect, test } from "bun:test";
import { ctrlQ, enter, esc, host, pixel } from "./keyboard-fixture.ts";
import type { Host } from "./keyboard-fixture.ts";

const sub = "\u001a",
  enhanced = "\u001b[122;5u",
  repeat = "\u001b[122;5:2u",
  release = "\u001b[122;5:3u",
  old = "\u001f";
const open = () => host(true);
// Two separate undo steps, so one press must return exactly the first.
function draft(h: Host) {
  h.key("first", " second");
}
const text = (h: Host) => h.editor.getText();
const quiet = (h: Host) => {
  expect(h.sent).toEqual([]);
  expect(h.session.closing).toBe(false);
};

function promptCases(key: string) {
  test("undoes one unsent prompt edit per press", () => {
    using h = open();
    draft(h);
    h.key(key);
    expect(text(h)).toBe("first");
    h.key(repeat, release);
    expect(text(h)).toBe("first");
    h.key(key);
    expect(text(h)).toBe("");
    h.key(key);
    expect(text(h)).toBe("");
    expect(h.client.run.busy).toBe(true);
    quiet(h);
  });
  test("undoes typed characters and a deletion", () => {
    using h = open();
    h.key("one", " two", "\u007f");
    expect(text(h)).toBe("one tw");
    h.key(key);
    expect(text(h)).toBe("one two");
    quiet(h);
  });
  test("removes a just-added picture first, then text on a new press", () => {
    using h = open();
    draft(h);
    h.drafts.pictures.add(pixel, "one");
    h.drafts.pictures.add(pixel, "two");
    h.drafts.justStaged = true;
    h.key(key, repeat, release);
    expect([text(h), h.drafts.pictures.count]).toEqual(["first second", 1]);
    h.key(key);
    expect([text(h), h.drafts.pictures.count]).toEqual(["first", 1]);
    quiet(h);
  });
  test("keeps an older picture and undoes text", () => {
    using h = open();
    h.drafts.pictures.add(pixel, "one");
    h.drafts.justStaged = true;
    h.key("typed");
    h.key(key);
    expect([text(h), h.drafts.pictures.count]).toEqual(["", 1]);
    quiet(h);
  });
}
function sentCases(key: string) {
  for (const submit of [enter, ctrlQ]) {
    test(`never returns a prompt sent with ${JSON.stringify(submit)}`, () => {
      using h = open();
      h.key("sent", submit);
      expect(h.sent).toHaveLength(1);
      for (const press of [key, repeat, release, key]) {
        h.key(press);
        expect(text(h)).toBe("");
      }
      h.key("fresh");
      h.key(key);
      expect(text(h)).toBe("");
      expect(h.sent).toHaveLength(1);
    });
  }
}
for (const key of [sub, enhanced]) {
  describe(`native Windows ${JSON.stringify(key)}`, () => {
    promptCases(key);
    sentCases(key);
  });
}

describe("native Windows boundaries", () => {
  test("Ctrl+- still undoes when the terminal forwards it", () => {
    using h = open();
    draft(h);
    h.key(old);
    expect(text(h)).toBe("first");
  });
  test("dialog text is not undone", () => {
    using h = open();
    draft(h);
    h.events.receive({
      type: "extension_ui_request",
      id: "q",
      method: "input",
      title: "Name?",
    });
    h.screen();
    h.key("answer", sub, enhanced);
    expect(h.screen()).toContain("answer");
    h.key(enter);
    expect(h.sent).toEqual([
      { type: "extension_ui_response", id: "q", value: "answer" },
    ]);
    expect(text(h)).toBe("first second");
  });
  test("a picker never shows the prompt draft, nor the prompt its filter", () => {
    using h = open();
    h.editor.setText("private draft");
    h.editor.setText("");
    h.client.menu.choose("Pick", [], () => {});
    h.key(sub, enhanced);
    expect([text(h), h.client.menu.choosing]).toEqual(["", true]);
    h.key("filter", sub);
    expect(text(h)).toBe("filter");
    h.key(esc);
    expect(h.client.menu.choosing).toBe(false);
    for (const press of [sub, enhanced]) {
      h.key(press);
      expect(text(h)).toBe("");
    }
    quiet(h);
  });
  test("a parked draft stays with its session", () => {
    using h = open();
    draft(h);
    h.drafts.changeSession("other", false);
    for (const press of [sub, enhanced]) {
      h.key(press);
      expect(text(h)).toBe("");
    }
    expect(h.drafts.hasParked).toBe(true);
    h.drafts.recover("parked");
    expect(text(h)).toBe("first second");
  });
});

for (const followUp of ["Alt+Enter", "Ctrl+Q"] as const) {
  test(`${followUp === "Ctrl+Q" ? "WSL" : "Linux and macOS"} keep Ctrl+- only`, () => {
    using h = host(false, followUp);
    draft(h);
    h.drafts.pictures.add(pixel, "one");
    h.drafts.justStaged = true;
    h.key(sub, enhanced);
    expect([text(h), h.drafts.pictures.count]).toEqual(["first second", 1]);
    h.key(old);
    expect([text(h), h.drafts.pictures.count]).toEqual(["first second", 0]);
    h.key(old);
    expect(text(h)).toBe("first");
  });
}
