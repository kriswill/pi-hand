import { describe, expect, test } from "bun:test";
import { altEnter, del, down, enter, esc, up } from "./queue-fixture.ts";
import { finishSwitch, notes, uncertain } from "./keyboard-fixture.ts";
import { pixel } from "./queue-panel-fixture.ts";
import { testModel } from "./pi-fixture.ts";
import { connected } from "./queue-pi.ts";
import { state } from "./session-fixture.ts";

const stop = "\u0003";
const wait = "wait for your next prompt";
const model = (...input: Array<"text" | "image">) => ({
  ...state.data,
  model: testModel({ input }),
});
function queued(...texts: Array<string>) {
  const h = connected();
  for (const text of texts) {
    h.type(text, altEnter);
  }
  h.pi.commands.length = 0;
  return h;
}
type Host = ReturnType<typeof connected>;
// Nothing went out, whatever happened to the list.
function quiet(h: Host) {
  h.pi.read();
  expect(h.pi.delivered).toEqual([]);
  expect(h.screen()).toContain(wait);
}
function next(h: Host, ...then: Array<string>) {
  h.type("next", enter);
  h.pi.finish();
  expect(h.pi.delivered).toEqual(["next", ...then]);
  expect(h.screen()).not.toContain("queued");
}

describe("after Stop nothing goes until the user sends", () => {
  test("list open", () => {
    using h = queued("A", "B");
    h.type(up);
    expect(h.screen()).toContain("Esc done, resumes");
    h.type(stop);
    expect(h.sent.at(-1)).toEqual({ type: "abort" });
    expect(h.screen()).toContain("Esc done, waits for your next prompt");
    h.pi.settle(true);
    h.type(esc);
    quiet(h);
    expect(h.screen()).toContain("[2 queued here]");
    next(h, "A", "B");
  });
  test("prompts still in Pi, list never opened", () => {
    using h = queued("A", "B");
    h.type(stop);
    h.pi.settle(true);
    quiet(h);
    expect(h.screen()).toContain("[2 queued] · wait");
  });
  test("Stop, then open, cancel one and close", () => {
    using h = queued("A", "B", "C");
    h.type(stop);
    h.pi.settle(true);
    h.type(up);
    expect(h.screen()).toContain("Esc done, waits for your next prompt");
    h.type(down, del, esc);
    quiet(h);
    h.type(up, esc);
    quiet(h);
    next(h, "A", "C");
  });
});
describe("while Pi is stopping, or runs something else", () => {
  test("Stop, open and close before Pi has stopped", () => {
    using h = queued("A", "B");
    h.type(stop, up, esc);
    quiet(h);
    h.type("early", enter);
    expect(h.editor.getText()).toBe("early");
    expect(h.screen()).toContain("Not queued · Pi is stopping");
    h.pi.settle(true);
    quiet(h);
    h.type(enter);
    h.type("x", "\u007f", enter);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["early", "A", "B"]);
  });
  test("a prompt sent before Pi has stopped does not end up behind them", () => {
    using h = queued("A", "B");
    h.type(stop, "early", enter);
    expect(h.editor.getText()).toBe("early");
    expect(h.screen()).toContain("Not queued · Pi is stopping");
    h.pi.settle(true);
    quiet(h);
    h.type(enter);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["early", "A", "B"]);
  });
  test("a run the user did not start leaves them here", () => {
    using h = queued("A", "B");
    h.type(up, stop);
    h.pi.settle(true);
    h.type(esc);
    h.pi.begin();
    quiet(h);
    // Joining that run is still the user's next prompt.
    h.type("next", enter);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["next", "A", "B"]);
  });
});
test("a reply that ends with the list open resumes on closing", () => {
  using h = queued("A", "B");
  h.type(up);
  h.pi.finish();
  expect(h.screen()).toContain("agent finished");
  expect(h.screen()).toContain("Esc done, resumes");
  h.type(esc);
  h.pi.finish();
  expect(h.pi.delivered).toEqual(["A", "B"]);
});
test("a list opened again while Pi is idle waits as well", () => {
  using h = queued("A", "B");
  h.type(up);
  h.pi.settle();
  h.pi.refusal = "No API key";
  h.type(esc);
  expect(h.screen()).toContain("held · No API key");
  h.pi.refusal = undefined;
  h.type(up, esc);
  quiet(h);
  next(h, "A", "B");
});

function change(h: Host) {
  h.sync.refresh(true);
  finishSwitch(h, "other");
}
function recovered(h: Host) {
  h.editor.setText("");
  h.drafts.pictures.show();
  h.drafts.recover("parked");
  return [h.editor.getText(), h.drafts.pictures.count];
}
describe("a session change", () => {
  test("a prompt without a reply is never resent; all return in order", () => {
    using h = connected();
    h.session.state = model("text", "image");
    h.type("Z", altEnter);
    h.drafts.pictures.add(pixel, "one");
    h.type("A", altEnter, "B", altEnter);
    h.type(up);
    h.key(esc);
    // Z is in Pi again. A has been written, but Pi has not answered.
    const { length } = h.sent;
    h.pi.read();
    h.key("typing");
    h.pi.commands.length = 0;
    change(h);
    const prompts = h.sent.slice(length).map((x) => JSON.stringify(x));
    expect(prompts.filter((x) => x.includes('"Z"'))).toEqual([]);
    expect(h.screen()).not.toContain("queued");
    expect(recovered(h)).toEqual(["typing", 0]);
    expect(notes(h)).not.toContain(uncertain);
    expect(recovered(h)).toEqual(["Z", 0]);
    expect(notes(h)).toContain(uncertain);
    expect(recovered(h)).toEqual(["A", 1]);
    expect(recovered(h)).toEqual(["B", 0]);
    expect(h.drafts.hasParked).toBe(false);
  });
  test("held prompts and an unfinished edit become drafts of their session", () => {
    using h = queued("A", "B");
    h.type(up, enter, " changed");
    const { length } = h.sent;
    change(h);
    expect(h.screen()).toContain("F6 return");
    h.key("\u001b[17~");
    expect(notes(h)).toContain("Drafts held in memory");
    expect(recovered(h)).toEqual(["A changed", 0]);
    expect(recovered(h)).toEqual(["B", 0]);
    expect(notes(h)).not.toContain(uncertain);
    expect(JSON.stringify(h.sent.slice(length))).not.toContain('"prompt"');
    // The new session has a queue of its own.
    h.editor.setText("");
    h.key("fresh", enter);
    expect(h.sent.at(-1)).toMatchObject({ message: "fresh" });
  });
});
describe("a session change after a Stop or a send", () => {
  test("prompts a Stop left in Pi are not dropped with its session", () => {
    using h = queued("A", "B");
    h.type(stop);
    h.pi.settle(true);
    change(h);
    expect(recovered(h)).toEqual(["A", 0]);
    expect(notes(h)).toContain(uncertain);
    expect(recovered(h)).toEqual(["B", 0]);
  });
  test("a prompt in flight alone is uncertain", () => {
    using h = queued("A", "B");
    h.type(up);
    h.key(esc);
    const { length } = h.sent;
    change(h);
    expect(recovered(h)).toEqual(["A", 0]);
    expect(notes(h)).toContain(uncertain);
    expect(recovered(h)).toEqual(["B", 0]);
    expect(JSON.stringify(h.sent.slice(length))).not.toContain('"prompt"');
  });
});

test("pictures wait for a model that takes them", () => {
  using h = connected();
  h.session.state = model("text", "image");
  h.drafts.pictures.add(pixel, "one");
  h.type("look", altEnter, "B", altEnter, up);
  h.session.state = model("text");
  h.pi.commands.length = 0;
  h.type(esc);
  expect(h.screen()).toContain("held · this model takes no images");
  expect(h.pi.commands).toEqual([]);
  h.session.state = model("text", "image");
  h.type(up, esc);
  expect(h.pi.commands.slice(-2)).toEqual([
    ["look", "followUp", 1],
    ["B", "followUp", 0],
  ]);
});
describe("writing while Pi is asked keeps the list closed", () => {
  for (const typed of ["draft", ""]) {
    test(typed || "only a picture", () => {
      using h = connected();
      h.session.state = model("text", "image");
      h.type("A", altEnter, "B", altEnter);
      h.key(up);
      if (typed) {
        h.key(typed);
      } else {
        h.drafts.pictures.add(pixel, "mine");
      }
      const pictures = h.drafts.pictures.current;
      h.pi.read();
      expect(h.screen()).not.toContain("Queue paused");
      expect(h.screen()).toContain(
        "Queue unchanged · open it again when ready",
      );
      h.key("more");
      expect(h.editor.getText()).toBe(`${typed}more`);
      expect(h.drafts.pictures.current).toBe(pictures);
      h.pi.read();
      expect(h.pi.waiting).toEqual(["A", "B"]);
    });
  }
  test("a draft that was there before and has not changed", () => {
    using h = connected();
    h.type("A", altEnter);
    h.key("draft");
    h.click("queued]");
    h.pi.read();
    expect(h.screen()).toContain("Queue paused");
    h.type(esc);
    expect(h.editor.getText()).toBe("draft");
    expect(h.pi.waiting).toEqual(["A"]);
  });
});

test("after a Stop with nothing waiting, /compact holds prompts as usual", () => {
  using h = connected();
  h.session.firstSync = false;
  h.key(esc);
  h.pi.settle(true);
  h.sent.length = 0;
  h.pi.rewind();
  h.submit("/compact");
  h.pi.emit({ type: "compaction_start", reason: "manual" });
  expect(h.screen()).toContain("it is sent after the compaction");
  h.type("NEXT", enter, "THEN", enter);
  expect(h.screen()).toContain("[2 queued here] · held · Pi is compacting");
  h.pi.emit({
    type: "compaction_end",
    reason: "manual",
    result: undefined,
    aborted: false,
    willRetry: false,
    errorMessage: "Compaction failed: Synthetic failure",
  });
  h.pi.emit({
    type: "response",
    command: "compact",
    id: "1",
    success: false,
    error: "Synthetic failure",
  });
  h.pi.read();
  h.pi.finish();
  expect(h.pi.delivered).toEqual(["NEXT", "THEN"]);
});
