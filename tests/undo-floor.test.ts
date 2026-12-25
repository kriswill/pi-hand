import { describe, expect, test } from "bun:test";
import { catalog } from "../tui/commands.ts";
import {
  acceptImages,
  ctrlQ,
  enter,
  finishSwitch,
  host,
  idle,
  notes,
  notSent,
  pixel,
  reply,
  uncertain,
} from "./keyboard-fixture.ts";
import type { Host } from "./keyboard-fixture.ts";

const back = "\u007f";
const open = (windows = true) => host(windows, "Ctrl+Q");
const text = (h: Host) => h.editor.getText();

// Check every press: a later one can hide text that an earlier one returned.
function staysEmpty(h: Host, key: string) {
  for (let press = 0; press < 3; press++) {
    h.key(key);
    expect(text(h)).toBe("");
  }
}
// Three presses at the floor, an edit and its undo, then an edit back to the
// same text, whose steps must still undo one by one.
function holds(h: Host, key: string, loaded: string) {
  const cursor = h.editor.getCursor();
  for (let press = 0; press < 3; press++) {
    h.key(key);
    expect(text(h)).toBe(loaded);
    expect(h.editor.getCursor()).toEqual(cursor);
  }
  h.key(" more", key);
  expect(text(h)).toBe(loaded);
  h.key("x", back, key);
  expect(text(h)).toBe(loaded + "x");
  h.key(key, key, key);
  expect(text(h)).toBe(loaded);
}

function deliveryLabels(key: string, windows: boolean) {
  for (const send of [enter, ctrlQ]) {
    test(`no submission ID: ${JSON.stringify(send)}`, () => {
      using h = open(windows);
      let calls = 0;
      h.client.api.send = () => {
        calls++;
        return undefined;
      };
      h.key("unsent", send);
      expect(h.drafts.pending).toBe(false);
      holds(h, key, "unsent");
      expect(calls).toBe(1);
      expect(notes(h)).toContain(notSent);
      expect(notes(h)).not.toContain(uncertain);
    });
    test(`unanswered prompt and picture stay after a session change: ${JSON.stringify(send)}`, () => {
      using h = open(windows);
      acceptImages(h);
      h.drafts.pictures.add(pixel, "one");
      const pictures = h.drafts.pictures.current;
      h.key("maybe", send);
      h.sync.refresh(true);
      finishSwitch(h, "other");
      staysEmpty(h, key);
      h.drafts.recover("parked");
      holds(h, key, "maybe");
      expect(h.drafts.pictures.current).toEqual(pictures);
      expect(notes(h)).toContain(uncertain);
      expect(notes(h)).not.toContain(notSent);
    });
  }
}
function recoveries(key: string, windows: boolean) {
  for (const send of [enter, ctrlQ]) {
    for (const newer of ["", "newer"]) {
      test(`refused prompt and picture stay: ${JSON.stringify([send, newer])}`, () => {
        using h = open(windows);
        acceptImages(h);
        h.drafts.pictures.add(pixel, "one");
        const pictures = h.drafts.pictures.current;
        h.key("refused", send, ...(newer ? [newer] : []));
        reply(h, false);
        if (newer) {
          expect([text(h), h.drafts.pictures.count]).toEqual(["newer", 0]);
          h.key(...Array.from(newer, () => back));
          h.drafts.recover();
        }
        holds(h, key, "refused");
        expect(h.drafts.pictures.current).toEqual(pictures);
        expect(h.sent).toHaveLength(1);
      });
    }
  }
  test("draft parked by a real session change, then /recover parked", () => {
    using h = open(windows);
    idle(h);
    h.key("parked", " draft");
    h.drafts.pictures.add(pixel, "one");
    const pictures = h.drafts.pictures.current;
    h.sync.refresh(true);
    finishSwitch(h, "other");
    staysEmpty(h, key);
    expect(h.drafts.pictures.count).toBe(0);
    h.drafts.recover("parked");
    holds(h, key, "parked draft");
    expect(h.drafts.pictures.current).toEqual(pictures);
    expect(h.drafts.hasParked).toBe(false);
  });
  test("prompt held locally because the session is not ready", () => {
    using h = open(windows);
    h.session.ready = false;
    h.key("early", enter);
    expect(h.sent).toEqual([]);
    holds(h, key, "early");
  });
}

function surfaces(key: string, windows: boolean) {
  test("typing from empty still undoes to empty, through a full deletion", () => {
    using h = open(windows);
    h.key("ab", back, back, "c");
    const seen = Array.from({ length: 5 }, () => {
      h.key(key);
      return text(h);
    });
    expect(seen.at(-1)).toBe("");
    expect(seen).toContain("ab");
  });
  test("a picker closed without a key leaves no filter behind", () => {
    using h = open(windows);
    h.client.menu.choose("Pick", [], () => {});
    h.key("filter");
    // Same calls as a failed provider load or a retired copy source.
    h.client.menu.dismiss();
    h.editor.setText("");
    staysEmpty(h, key);
  });
  test("a deleted draft does not follow an extension's session change", () => {
    using h = open(windows);
    idle(h);
    h.key("old", back, back, back);
    h.sync.refresh(true);
    finishSwitch(h, "other");
    staysEmpty(h, key);
    expect(h.drafts.hasParked).toBe(false);
  });
  test("an approved switch keeps newer text and only its own undo", () => {
    using h = open(windows);
    idle(h);
    h.key("old", back, back, back);
    expect(h.sync.replace("new_session")).toBe(true);
    h.key("newer", " text");
    h.sync.response({
      type: "response",
      command: "new_session",
      id: String(h.sent.length),
      success: true,
      data: { cancelled: false },
    });
    finishSwitch(h, "fresh");
    expect(text(h)).toBe("newer text");
    h.key(key);
    expect(text(h)).toBe("newer");
    staysEmpty(h, key);
  });
}

for (const [name, key, windows] of [
  ["native Windows", "\u001a", true],
  ["native Windows", "\u001b[122;5u", true],
  ["native Windows", "\u001f", true],
  ["WSL", "\u001f", false],
  ["WSL", "\u001b[45;5u", false],
] as const) {
  describe(`${name} ${JSON.stringify(key)}`, () => {
    recoveries(key, windows);
    deliveryLabels(key, windows);
    surfaces(key, windows);
  });
}

test("loading text reports one change; Tab completion stays undoable", () => {
  using h = open();
  h.key("typed");
  const seen: Array<string> = [];
  const { onChange } = h.editor;
  h.editor.onChange = (value) => seen.push(value);
  h.editor.setText("a\tb\r\nc");
  expect(seen).toEqual(["a    b\nc"]);
  h.editor.onChange = onChange;
  h.editor.setText("");
  h.client.menu.items = [{ name: "review", description: "", group: "Pi" }];
  h.key("/rev", "\t");
  expect(text(h)).toBe("/review ");
  h.key("\u001a");
  expect(text(h)).toBe("/rev");
});

test("Linux and macOS undo is unchanged", () => {
  using h = host(false, "Alt+Enter");
  h.key("refused", enter);
  reply(h, false);
  h.key("\u001a");
  expect(text(h)).toBe("refused");
  h.key("\u001f");
  expect(text(h)).toBe("");
});
test("WSL does not undo with Ctrl+Z", () => {
  using h = open(false);
  h.key("typed", " text", "\u001a", "\u001b[122;5u");
  expect(text(h)).toBe("typed text");
});
test("a command sent from open suggestions does not come back in WSL", () => {
  using h = open(false);
  h.client.menu.items = catalog([{ name: "review", source: "prompt" }]);
  h.key(...Array.from("/review"));
  expect(h.client.menu.active).toBe(true);
  h.key(enter);
  expect([h.sent.length, text(h)]).toEqual([1, ""]);
  staysEmpty(h, "\u001f");
});
