import { expect, test } from "bun:test";
import { altEnter, del, down, enter, esc, up } from "./queue-fixture.ts";
import { column, resize, sized, text } from "./queue-panel-fixture.ts";
import type { Host } from "./queue-panel-fixture.ts";

const enhanced = "\u001b[27u",
  repeat = "\u001b[27;1:2u",
  release = "\u001b[27;1:3u";
function arrive(h: Host) {
  for (const lane of ["steer", "followUp"] as const) {
    expect(h.owner.append({ lane, text: `new ${lane}`, pictures: [] })).toBe(
      true,
    );
  }
}
function take(h: Host) {
  return (["steer", "steer", "followUp", "followUp"] as const).flatMap(
    (lane) => h.owner.take(lane)?.text ?? [],
  );
}
const original = ["alpha", "new steer", "beta", "new followUp"];
const revised = ["alpha revised", ...original.slice(1)];
const notice = "+2 new · Done sends them too";
function recovered() {
  const h = sized(32, 16);
  h.key("alpha", enter, "beta", altEnter, up, enter, " revised");
  resize(h, 32, 9);
  h.key(enhanced, release);
  arrive(h);
  resize(h, 32, 16);
  h.click("queued here");
  expect(text(h)).toContain("[Save]");
  expect(text(h)).not.toContain(notice);
  return h;
}
for (const key of [esc, enhanced]) {
  test(`recovered Save + ${JSON.stringify(key)} needs a decision frame`, () => {
    using h = recovered();
    h.raw(enter);
    h.raw(key);
    expect(h.owner.paused).toBe(true);
    expect(take(h)).toEqual([]);
    expect(text(h)).toContain(notice);
    h.key(key === esc ? esc : repeat);
    expect(take(h)).toEqual([]);
    h.key(key === esc ? down : release, key);
    expect(take(h)).toEqual(revised);
    expect(h.sent).toEqual([]);
  });
}
test("a frame between Save and Escape needs no extra confirmation", () => {
  using h = recovered();
  h.key(enter);
  expect(text(h)).toContain(notice);
  h.key(enhanced);
  expect(take(h)).toEqual(revised);
});
test("Cancel cannot reuse a list seen before editing", () => {
  using h = sized(56, 16);
  h.key("alpha", enter, "beta", altEnter, up);
  arrive(h);
  expect(text(h)).toContain(notice);
  h.key(enter, " revised");
  h.raw(enhanced);
  h.raw(release);
  h.raw(enhanced);
  expect(take(h)).toEqual([]);
  expect(text(h)).toContain(notice);
  h.click("[Done]");
  expect(take(h)).toEqual(original);
});
test("a press on the editor cannot become Done after Save", () => {
  using h = sized(56, 16);
  h.key("alpha", enter, "beta", altEnter, up);
  arrive(h);
  const x = column(h, "[Done]") + 1,
    y = h.row("[Done]");
  h.key(enter, " revised");
  h.mouse(x, y, "press");
  h.key(enter);
  expect(h.row("[Done]")).toBe(y);
  h.mouse(x, y, "release");
  expect(take(h)).toEqual([]);
  h.mouse(x + 3, y, "press");
  h.mouse(x + 3, y, "release");
  expect(take(h)).toEqual(revised);
});
test("a changed staged set needs its own decision even at the same owner version", () => {
  using h = sized(32, 16);
  h.key("alpha", enter, "beta", altEnter, up);
  arrive(h);
  expect(text(h)).toContain(notice);
  h.raw(del);
  h.raw(esc);
  expect(take(h)).toEqual([]);
  h.key("\u001a");
  expect(text(h)).toContain(notice);
  h.click("[Done]");
  expect(take(h)).toEqual(original);
});
for (const width of [16, 20, 24]) {
  test(`compact ${width}: show the whole effect or keep held`, () => {
    using h = sized(32, 16);
    h.key("alpha", enter, "beta", altEnter, up);
    arrive(h);
    resize(h, width, 9);
    const view = text(h);
    h.key(esc);
    if (width < 24) {
      expect(view).toContain("Esc hold · widen");
      expect(view).not.toContain("sends");
      expect(take(h)).toEqual([]);
      expect(h.editor.focused).toBe(true);
      resize(h, 32, 16);
      h.click("queued here");
      expect(text(h)).toContain(notice);
      h.key(esc);
    } else {
      expect(view).toContain("Esc done, sends all 4");
    }
    expect(take(h)).toEqual(original);
  });
}
test("Stop stays held in the compact view", () => {
  using h = sized(32, 16);
  h.key("alpha", enter, "beta", altEnter, up);
  arrive(h);
  h.click("[Stop]");
  resize(h, 32, 9);
  expect(text(h)).toContain("Esc done, stays held");
  expect(text(h)).not.toContain("sends");
  h.key(esc);
  expect(h.editor.focused).toBe(true);
  expect(h.owner.status).toBe("stopped");
  expect(take(h)).toEqual([]);
  expect(h.sent).toEqual([{ type: "abort" }]);
});
for (const width of [32, 56]) {
  test(`one accurate confirmation hint at ${width} while Escape is fenced`, () => {
    using h = sized(width, 9);
    h.key("one", enter, "two", enter, up, enhanced);
    h.events.receive({
      type: "extension_ui_request",
      method: "confirm",
      id: "q",
      title: "Check?",
      message: "Choose",
    });
    h.key(repeat);
    const view = text(h);
    expect(view.match(/Esc/g)).toHaveLength(1);
    expect(view).toContain(
      width === 32 ? "Esc off until next key" : "Esc ignored until another key",
    );
    expect(h.sent).toEqual([]);
    h.key(release);
    expect(text(h)).toContain(width === 32 ? "Enter   Esc" : "Esc  Cancel");
    h.key(enhanced);
    expect(h.sent).toEqual([
      { type: "extension_ui_response", id: "q", cancelled: true },
    ]);
  });
}
test("fenced input does not also offer Escape to cancel", () => {
  using h = sized(56, 14);
  h.key("alpha", enter, "beta", enter, up, enhanced);
  h.events.receive({
    type: "extension_ui_request",
    method: "input",
    id: "q",
    title: "Check?",
  });
  expect(text(h)).toContain("Esc ignored until another key");
  expect(text(h)).not.toContain("Esc to cancel");
  h.key(release);
  expect(text(h)).toContain("Esc to cancel");
  expect(h.sent).toEqual([]);
});
test("without arrivals a deliberate Save and Escape still finishes immediately", () => {
  using h = sized(32, 16);
  h.key("alpha", enter, "beta", altEnter, up, enter, " revised");
  h.raw(enter);
  h.raw(esc);
  expect(take(h)).toEqual(["alpha revised", "beta"]);
  expect(h.sent).toEqual([]);
});
