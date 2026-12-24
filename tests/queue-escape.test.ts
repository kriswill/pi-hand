import { describe, expect, test } from "bun:test";
import { del, down, enter, esc, up } from "./queue-fixture.ts";
import {
  interrupt,
  pixel,
  resize,
  sized,
  text,
} from "./queue-panel-fixture.ts";
import type { Host } from "./queue-panel-fixture.ts";

const enhanced = "\u001b[27u",
  repeat = "\u001b[27;1:2u",
  release = "\u001b[27;1:3u";
const keep = "Esc close, keep edit";
// Each Escape is checked, so a later press cannot hide an earlier mistake.
function pressesAfterClose(h: Host, key: string) {
  for (const press of [key, repeat, release, key, key]) {
    h.key(press);
    expect(text(h)).toContain("queued here] · held");
    expect(text(h)).toContain("Edit kept");
    expect(h.editor.focused).toBe(true);
    expect(h.owner.paused).toBe(true);
    expect(h.owner.take("steer")).toBeUndefined();
    expect(h.sent).toEqual([]);
  }
}
const wheelUp = "\u001b[<64;6;1M",
  wheelDown = "\u001b[<65;6;1M";
function chatty() {
  const h = sized(56, 14);
  for (let i = 0; i < 12; i++) {
    h.client.chat.user(`Older message ${i}`);
  }
  return h;
}
function draftState(h: Host) {
  return [h.editor.getText(), h.editor.getCursor(), h.drafts.pictures.current];
}
// The verifier's scenes: an interrupted edit, then a draft that leaves one row.
function interrupted(cols: number, rows: number, lines: number, image = false) {
  const h = sized(cols, rows);
  h.key("alpha", enter, "beta", enter, up, enter, " plus");
  interrupt(h);
  h.editor.setText(
    Array.from({ length: lines }, (_, i) => `note ${i}`).join("\n"),
  );
  h.key("\u001b[A", "\u001b[D");
  if (image) {
    h.drafts.pictures.add(pixel, "x.png");
  }
  h.frame();
  return h;
}

function recovered(key: string) {
  for (const [cols, rows, lines, image] of [
    [32, 14, 4, true],
    [56, 11, 3, false],
  ] as const) {
    test(`one press keeps recovered typing ${cols}x${rows}`, () => {
      using h = interrupted(cols, rows, lines, image);
      const before = draftState(h);
      // Reopening while still collapsed must not wear the edit away.
      for (let round = 0; round < 2; round++) {
        h.click("queued here");
        expect(text(h)).toContain(keep);
        expect(h.editor.focused).toBe(false);
        h.key(key);
        expect(draftState(h)).toEqual(before);
        pressesAfterClose(h, key);
      }
      resize(h, cols, 30);
      h.click("queued here");
      expect(text(h)).toContain("alpha plus");
      h.click("[Save]");
      expect(h.owner.paused).toBe(true);
      h.click("[Done]");
      expect(draftState(h)).toEqual(before);
      expect(h.owner.take("steer")?.text).toBe("alpha plus");
      expect(h.owner.take("steer")?.text).toBe("beta");
      expect(h.sent).toEqual([]);
    });
  }
}
function resized(key: string) {
  test("resizing keeps list changes, the open edit and its cursor", () => {
    using h = sized(56, 24);
    h.key("one", enter, "two", enter, "three", enter, up, down, down, del);
    h.key(up, enter, " more", "\u001b[D");
    resize(h, 56, 9);
    expect(text(h)).toContain(keep);
    h.key(key);
    pressesAfterClose(h, key);
    // New work joins the held tail, as it does while the list is open.
    h.key("late", enter);
    expect(h.sent).toEqual([]);
    resize(h, 56, 24);
    h.click("queued here");
    h.key("X", enter);
    expect(text(h)).toContain("one morXe");
    expect(text(h)).not.toContain("#3 Steer");
    h.click("[Done]");
    const taken = Array.from({ length: 4 }, () => h.owner.take("steer"));
    expect(taken.map((item) => item?.text)).toEqual([
      "one morXe",
      "two",
      "late",
      undefined,
    ]);
  });
  test("a hidden removal is neither applied nor lost", () => {
    using h = sized(56, 24);
    h.key("one", enter, "two", enter, up, down, del);
    resize(h, 56, 9);
    h.key(key);
    pressesAfterClose(h, key);
    expect(h.owner.count).toBe(2);
    resize(h, 56, 24);
    h.click("queued here");
    expect(text(h)).toContain("1 edit");
    h.key("\u001a");
    expect(text(h)).toContain("#2 Steer");
    h.key(key);
    expect(h.owner.take("steer")?.text).toBe("one");
    expect(h.owner.take("steer")?.text).toBe("two");
  });
}
function scrolled(key: string) {
  test("a list opened after scrolling up keeps its edit until there is room", () => {
    using h = chatty();
    h.key("one", enter, "two", enter, up, enter, " more");
    interrupt(h);
    h.editor.setText("a\nb\nc");
    h.key(wheelUp, wheelUp);
    h.click("queued here");
    expect(text(h)).toContain(keep);
    h.key(key);
    pressesAfterClose(h, key);
    h.key(...Array.from({ length: 12 }, () => wheelDown));
    h.click("queued here");
    expect(text(h)).toContain("one more");
    expect(h.editor.getText()).toBe("a\nb\nc");
  });
  test("Escape on the one frame a wheel step collapses keeps the edit", () => {
    using h = chatty();
    h.key("one", enter, "two", enter);
    h.editor.setText("a\nb\nc");
    h.click("queued here");
    h.key(enter, " more", wheelUp);
    expect(h.client.ui.getScreenLines().join("\n")).toContain(keep);
    h.key(key);
    pressesAfterClose(h, key);
  });
}
for (const key of [esc, enhanced]) {
  describe(`collapsed ${JSON.stringify(key)}`, () => {
    recovered(key);
    resized(key);
    scrolled(key);
  });
}

test("a bare repeat across a resize closes held, never finishes", () => {
  using h = sized(56, 24);
  h.key("one", enter, "two", enter, up, enter, " more", esc);
  resize(h, 56, 9);
  expect(text(h)).toContain("Esc close · queue paused");
  h.key(esc);
  expect(text(h)).toContain("Queue held · click count to open");
  h.key(esc, esc);
  expect([h.owner.paused, h.sent.length]).toEqual([true, 0]);
  resize(h, 56, 24);
  h.click("queued here");
  h.key(esc);
  expect(h.owner.take("steer")?.text).toBe("one");
});
test("full-size Escape still cancels, then ignores bare repeats", () => {
  using h = sized(56, 24);
  h.key("one", enter, "two", enter, up, enter, " more", esc);
  for (let press = 0; press < 3; press++) {
    h.key(esc);
    expect(text(h)).toContain("Queue paused");
    expect(text(h)).toContain("Click Done or select a row");
  }
  h.click("[Done]");
  expect(h.owner.take("steer")?.text).toBe("one");
});
test("an unchanged collapsed list still finishes on one Escape", () => {
  using h = sized(56, 9);
  h.key("one", enter, "two", enter, up);
  expect(text(h)).toContain("Esc done");
  h.key(esc);
  expect(h.owner.take("steer")?.text).toBe("one");
  expect(h.sent).toEqual([]);
});
test("a question after closing cannot be approved or lose the edit", () => {
  using h = interrupted(56, 11, 3);
  h.click("queued here");
  h.key(esc);
  h.events.receive({
    type: "extension_ui_request",
    id: "later",
    method: "confirm",
    title: "Allow?",
    message: "Choose",
  });
  h.frame();
  h.key(repeat, release);
  expect(JSON.stringify(h.sent)).not.toContain('"confirmed":true');
  h.key(esc);
  h.sent.length = 0;
  resize(h, 56, 30);
  h.click("queued here");
  expect(text(h)).toContain("alpha plus");
  expect(h.owner.paused).toBe(true);
});
test("a refresh never says Escape stops the run while the list takes it", () => {
  using h = sized(92, 24);
  h.key("one", enter, "two", enter, up);
  h.session.ready = false;
  for (const failed of [false, true]) {
    h.session.syncFailed = h.session.commandPending = failed;
    expect(h.queue?.holdsEscape).toBe(true);
    expect(text(h)).not.toContain("Esc stops run");
  }
  h.key(esc, "x");
  expect(h.queue?.holdsEscape).toBe(false);
  expect(text(h)).toContain("Esc stops run");
  expect(h.sent).toEqual([]);
});
