import { describe, expect, test } from "bun:test";
import { altEnter, del, down, enter, esc, host, up } from "./queue-fixture.ts";
import { column, resize, sized, text } from "./queue-panel-fixture.ts";
import type { Host } from "./queue-panel-fixture.ts";

const enhanced = "\u001b[27u",
  repeat = "\u001b[27;1:2u",
  release = "\u001b[27;1:3u",
  ctrlC = "\u0003";
const note = "Esc ignored until another key";
const cancelled = { type: "extension_ui_response", id: "q", cancelled: true };
// Not keys: colour scheme, focus, cell size and pointer motion reports.
const reports = [
  "\u001b[?997;1n",
  "\u001b[I",
  "\u001b[6;20;10t",
  "\u001b[<35;5;5M",
];
function ask(h: Host, method: "confirm" | "input" = "confirm", id = "q") {
  h.events.receive(
    method === "confirm"
      ? {
          type: "extension_ui_request",
          id,
          method,
          title: "Check?",
          message: "Choose",
        }
      : { type: "extension_ui_request", id, method, title: "Check?" },
  );
  h.frame();
}
function untouched(h: Host, sent: Array<unknown> = []) {
  expect(h.sent).toEqual(sent);
  expect(h.owner.status).toBe("active");
}
function drain(h: Host) {
  return (["steer", "steer", "steer", "followUp"] as const).flatMap(
    (lane) => h.owner.take(lane)?.text ?? [],
  );
}
// The verifier's scene: a staged removal, a shrink, then one Escape.
function closed(key: string, kept = true) {
  const h = sized(56, 24);
  h.key("one", enter, "two", enter, up, ...(kept ? [del] : []));
  if (kept) {
    resize(h, 56, 9);
  }
  h.key(key);
  expect(h.owner.paused).toBe(kept);
  return h;
}

for (const method of ["confirm", "input"] as const) {
  for (const kept of [true, false]) {
    test(`marked Escape stops at each surface: ${method}, kept=${kept}`, () => {
      using h = closed(enhanced, kept);
      ask(h, method);
      for (const key of [repeat, ...reports, repeat, repeat]) {
        h.key(key);
        untouched(h);
        expect(h.client.dialog.active).toBe(true);
        expect(text(h)).toContain(note);
      }
      h.key(release);
      expect(text(h)).not.toContain(note);
      h.key(enhanced);
      untouched(h, [cancelled]);
      for (const key of [repeat, repeat, release, enhanced, repeat]) {
        h.key(key);
        untouched(h, [cancelled]);
      }
      expect(text(h)).toContain("Ctrl+C stops the job");
      h.key(ctrlC);
      expect(h.sent).toEqual([cancelled, { type: "abort" }]);
    });
    test(`bare Escape needs another key: ${method}, kept=${kept}`, () => {
      using h = closed(esc, kept);
      ask(h, method);
      for (const key of [esc, esc, ...reports, esc]) {
        h.key(key);
        untouched(h);
        expect(text(h)).toContain(note);
      }
      h.key(down);
      expect(text(h)).not.toContain(note);
      for (const key of [esc, esc, esc]) {
        h.key(key);
        untouched(h, [cancelled]);
      }
      // The same hold must not reach a second question.
      ask(h, method, "next");
      h.key(esc);
      untouched(h, [cancelled]);
      expect(h.client.dialog.active).toBe(true);
    });
  }
}
test("a queue that empties after closing still keeps Escape in one place", () => {
  using h = closed(enhanced, false);
  expect(drain(h)).toEqual(["one", "two"]);
  ask(h);
  h.key(repeat);
  untouched(h);
  h.key(release, enhanced);
  untouched(h, [cancelled]);
  for (const key of [repeat, repeat, release]) {
    h.key(key);
    untouched(h, [cancelled]);
  }
});
test("a question too large to read says the truth about Escape", () => {
  using h = closed(esc);
  resize(h, 56, 5);
  ask(h);
  expect(text(h)).toContain(note);
  h.key(esc);
  untouched(h);
  h.key(down, esc);
  untouched(h, [cancelled]);
});
test("Escape is unchanged when no prompts wait here", () => {
  for (const owned of [true, false]) {
    using h = host(92, owned);
    ask(h);
    expect(text(h)).not.toContain(note);
    h.key(esc);
    untouched(h, [cancelled]);
    h.key(esc);
    expect(h.sent).toEqual([cancelled, { type: "abort" }]);
  }
});

function late(h: Host, value: string, lane: "steer" | "followUp" = "steer") {
  expect(h.owner.append({ text: value, lane, pictures: [] })).toBe(true);
}
function countedArrivals() {
  for (const width of [32, 40, 56, 94]) {
    for (const [removed, left] of [
      [0, ["one", "two"]],
      [1, ["two"]],
      [2, []],
    ] as const) {
      test(`are counted before Done or Escape: ${width}, removed ${removed}`, () => {
        for (const finish of ["Done", esc, enhanced]) {
          using h = sized(width, 24);
          h.key("one", enter, "two", enter, up, enter);
          h.key(esc, down, up, ...Array.from({ length: removed }, () => del));
          resize(h, width, 9);
          h.key(enhanced);
          if (!removed) {
            // Unedited, so it finished. Open it again before the arrivals.
            h.key(up);
          } else {
            expect(h.owner.paused).toBe(true);
          }
          late(h, "new steer");
          late(h, "new later", "followUp");
          resize(h, width, 14);
          if (removed) {
            h.click("queued here");
          }
          expect(text(h)).toContain("+2 new · Done sends them too");
          expect(text(h)).not.toContain("No prompts left");
          expect(drain(h)).toEqual([]);
          if (finish === "Done") {
            h.click("[Done]");
          } else {
            h.key(finish);
          }
          expect(drain(h)).toEqual([...left, "new steer", "new later"]);
          expect(h.sent).toEqual([]);
        }
      });
    }
  }
}
function shownArrivals() {
  test("Undo restores removed prompts ahead of arrivals", () => {
    using h = sized(32, 14);
    h.key("one", enter, "two", altEnter, up, del, del);
    late(h, "new");
    expect(text(h)).toContain("+1 new · Done sends it too");
    expect(text(h)).toContain("All listed prompts removed");
    h.key("\u001a", "\u001a", esc);
    expect(drain(h)).toEqual(["one", "new", "two"]);
  });
  test("an empty list without arrivals still says so", () => {
    using h = sized(32, 14);
    h.key("one", enter, "two", enter, up, del, del);
    expect(text(h)).toContain("No prompts left");
    expect(text(h)).not.toContain("new");
  });
}
function unseenArrivals() {
  test("one that arrives after the last frame is not released unseen", () => {
    for (const key of [esc, enhanced]) {
      using h = sized(56, 14);
      h.key("one", enter, "two", enter, up);
      late(h, "new");
      for (const press of [key, ...(key === esc ? [esc, esc] : [repeat])]) {
        h.key(press);
        expect(h.owner.paused).toBe(true);
        expect(text(h)).toContain("+1 new · Done sends it too");
      }
      h.key(...(key === esc ? [down] : [release]), key);
      expect(drain(h)).toEqual(["one", "two", "new"]);
    }
  });
  // The harness draws after every event, so the arrival appears between the
  // press and the release of the first click.
  for (const drift of [0, 1]) {
    test(`a click burst Done refused never releases: drift ${drift}`, () => {
      using h = sized(56, 14);
      h.key("one", enter, "two", enter, up);
      const x = column(h, "[Done]") + 1,
        y = h.row("[Done]");
      late(h, "new");
      for (let click = 0; click < 9; click++) {
        const at = x + (click % 2) * drift;
        h.mouse(at, y, "press");
        h.mouse(at, y, "release");
        expect(h.owner.paused).toBe(true);
      }
      expect(text(h)).toContain("+1 new · Done sends it too");
      h.mouse(x + 3, y, "press");
      h.mouse(x + 3, y, "release");
      expect(drain(h)).toEqual(["one", "two", "new"]);
    });
  }
}
function compactArrivals() {
  test("the collapsed line counts them, or keeps the hold", () => {
    using h = sized(56, 9);
    h.key("one", enter, "two", enter, up);
    late(h, "unseen");
    h.key(esc);
    expect([h.owner.paused, h.editor.focused]).toEqual([true, false]);
    expect(text(h)).toContain("Esc close · queue paused");
    h.key(esc);
    expect([h.owner.paused, h.editor.focused]).toEqual([true, true]);
    h.key(up);
    expect(text(h)).toContain("Esc done, sends all 3");
    h.key(esc);
    expect(drain(h)).toEqual(["one", "two", "unseen"]);
  });
  test("a stopped queue says arrivals stay held", () => {
    using h = sized(32, 14);
    h.key("one", enter, "two", enter, up);
    late(h, "new");
    h.click("[Stop]");
    expect(text(h)).toContain("+1 new · held too");
    h.key(esc);
    expect(drain(h)).toEqual([]);
  });
}
describe("arrivals", () => {
  countedArrivals();
  shownArrivals();
  unseenArrivals();
  compactArrivals();
});
