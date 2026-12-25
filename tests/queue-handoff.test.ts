import { describe, expect, test } from "bun:test";
import { catalog } from "../tui/commands.ts";
import { altEnter, del, down, enter, esc, up } from "./queue-fixture.ts";
import { pixel } from "./queue-panel-fixture.ts";
import { connected } from "./queue-pi.ts";
import { state } from "./session-fixture.ts";
import { testModel } from "./pi-fixture.ts";

const seeing = {
  ...state.data,
  model: testModel({ input: ["text", "image"] }),
};
const list = "Queue paused";
const waiting = "Waiting for Pi to finish this step";
const later = (text: string) => [text, "followUp", 0];
function queued(...texts: Array<string>) {
  const h = connected();
  for (const text of texts) {
    h.type(text, altEnter);
  }
  h.pi.commands.length = 0;
  return h;
}

describe("untouched", () => {
  test("prompts go straight to Pi and nothing else is written", () => {
    using h = connected();
    h.type("one", enter, "two", altEnter);
    expect(h.screen()).toContain("[2 queued] ↑ review");
    h.pi.finish();
    expect(h.sent).toEqual([
      { type: "prompt", message: "one", streamingBehavior: "steer" },
      { type: "prompt", message: "two", streamingBehavior: "followUp" },
      { type: "get_state" },
    ]);
    expect(h.pi.delivered).toEqual(["one", "two"]);
    expect(h.screen()).not.toContain("queued]");
  });
});
describe("review", () => {
  for (const [lane, key] of [
    ["steering", enter],
    ["followUp", altEnter],
  ] as const) {
    test(`cancel the middle prompt; the others arrive once: ${lane}`, () => {
      using h = connected();
      h.type("A", key, "B", key, "C", key, up);
      expect(h.screen()).toContain(list);
      expect(h.pi.waiting).toEqual([]);
      h.type(down, del);
      // The reply ends with the list open: nothing may start.
      h.pi.finish();
      expect(h.pi.delivered).toEqual([]);
      h.type(esc);
      h.pi.finish();
      expect(h.pi.delivered).toEqual(["A", "C"]);
      expect(h.pi.commands.slice(-2)).toEqual([
        ["A", lane, 0],
        ["C", lane, 0],
      ]);
    });
  }
  test("each prompt waits for the acknowledgement of the one before", () => {
    using h = queued("A", "B", "C");
    h.type(up);
    h.key(esc);
    const prompts = () =>
      h.sent
        .slice(4)
        .map((x) => JSON.stringify(x).match(/message":"(.)/u)?.[1]);
    expect(prompts()).toEqual(["A"]);
    // Typed meanwhile: behind the others, not ahead of them.
    h.key("D", altEnter);
    expect(prompts()).toEqual(["A"]);
    h.pi.read();
    expect(h.pi.waiting).toEqual(["A", "B", "C", "D"]);
  });
});
describe("what was typed and attached", () => {
  test("a single prompt returns to the composer with its picture", () => {
    using h = connected();
    h.session.state = seeing;
    h.drafts.pictures.add(pixel, "one");
    const pictures = h.drafts.pictures.current;
    h.type("look", altEnter);
    expect(h.drafts.pictures.count).toBe(0);
    h.type(up);
    expect(h.editor.getText()).toBe("look");
    expect(h.drafts.pictures.current).toEqual(pictures);
    expect([h.pi.waiting, h.owner.count]).toEqual([[], 0]);
  });
  test("equal texts keep their own pictures", () => {
    using h = connected();
    h.session.state = seeing;
    h.type("same", altEnter);
    h.drafts.pictures.add(pixel, "one");
    h.type("same", altEnter, "same", altEnter);
    // The first goes to the model. The one with the picture is now first.
    h.pi.take();
    h.pi.announce();
    h.pi.signal();
    h.type(up);
    expect(h.screen()).toContain("#1 Later +1 img");
    h.type(esc);
    expect(h.pi.commands.slice(-2)).toEqual([
      ["same", "followUp", 1],
      ["same", "followUp", 0],
    ]);
  });
  test("a template returns as typed, not as Pi expanded it", () => {
    using h = connected();
    h.client.menu.items = catalog([{ name: "review", source: "prompt" }]);
    h.pi.expand.set("/review", "Read every changed file.");
    h.drafts.pictures.show();
    h.editor.setText("/review");
    h.client.menu.dismiss();
    h.type(altEnter, "B", altEnter, up);
    expect(h.screen()).toContain("#1 Later  /review");
    h.type(esc);
    expect(h.pi.commands.slice(-2)).toEqual([later("/review"), later("B")]);
    expect(h.pi.waiting).toEqual(["Read every changed file.", "B"]);
  });
});
describe("the stretch in which Pi has taken a prompt", () => {
  test("wait, then ask; the taken prompt is not in the list", () => {
    using h = queued("A", "B", "C");
    h.pi.take();
    h.type(up);
    expect(h.screen()).toContain(waiting);
    expect(h.pi.commands).toEqual([]);
    h.pi.announce();
    expect(h.sent.at(-1)).not.toEqual({ type: "clear_queue" });
    // Before the model's first token.
    h.pi.signal();
    h.pi.read();
    expect(h.screen()).toContain(list);
    expect(h.screen()).not.toContain("Later  A");
    h.type(esc);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["A", "B", "C"]);
  });
  test("Escape while waiting leaves Pi's queue as it was", () => {
    using h = queued("A", "B");
    h.pi.take();
    h.type(up, esc);
    expect(h.screen()).not.toContain(waiting);
    h.pi.announce();
    h.pi.signal();
    h.pi.finish();
    expect(h.pi.commands).toEqual([]);
    expect(h.pi.delivered).toEqual(["A", "B"]);
    expect(h.sent).not.toContainEqual({ type: "abort" });
  });
  test("a reply that lands inside leaves out what was announced after it", () => {
    using h = queued("A", "B", "C");
    h.key(up);
    // Asked at a safe moment, but Pi took A before it read the command.
    h.pi.take();
    h.pi.read();
    expect(h.screen()).toContain(waiting);
    expect(h.screen()).not.toContain(list);
    h.pi.announce();
    expect(h.screen()).not.toContain(list);
    h.pi.signal();
    expect(h.screen()).toContain(list);
    expect(h.screen()).toContain("1 already sent to the model");
    expect(h.screen()).not.toContain("Later  A");
    h.type(del, esc);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["A", "C"]);
  });
});
describe("a reply near that stretch", () => {
  test("Escape after asking gives everything back in order", () => {
    using h = queued("A", "B", "C");
    h.key(up, esc);
    h.pi.read();
    expect(h.screen()).not.toContain(list);
    expect(h.pi.waiting).toEqual(["A", "B", "C"]);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["A", "B", "C"]);
  });
  test("a prompt that starts a run is not mistaken for an equal queued one", () => {
    using h = connected();
    h.pi.settle();
    h.type("same", enter, "same", altEnter, "B", altEnter);
    h.pi.reply();
    h.pi.take();
    h.pi.announce();
    h.pi.signal();
    h.type(up);
    expect(h.editor.getText()).toBe("B");
    expect(h.pi.delivered).toEqual(["same", "same"]);
  });
  test("the last prompt was already taken: say so and open nothing", () => {
    using h = queued("A");
    h.key(up);
    h.pi.take();
    h.pi.read();
    h.pi.announce();
    h.pi.signal();
    expect(h.screen()).toContain("already sent");
    expect([h.owner.count, h.editor.getText()]).toEqual([0, ""]);
    expect(h.pi.delivered).toEqual(["A"]);
  });
});
describe("giving back", () => {
  test("a refusal keeps the rest here, with the reason, until tried again", () => {
    using h = queued("A", "B");
    h.type(up);
    h.pi.refusal = "No API key";
    h.type(esc);
    expect(h.screen()).toContain("[2 queued here] · held · No API key");
    expect(h.pi.commands.filter((x) => x !== "clear_queue")).toEqual([
      later("A"),
    ]);
    h.pi.refusal = undefined;
    h.type(up, esc);
    expect(h.pi.waiting).toEqual(["A", "B"]);
  });
  test("compaction holds them and its end releases them", () => {
    using h = queued("A", "B");
    h.type(up);
    h.pi.emit({ type: "compaction_start", reason: "threshold" });
    h.type(esc);
    expect(h.screen()).toContain("[2 queued here] · held · Pi is compacting");
    expect(h.pi.waiting).toEqual([]);
    h.pi.emit({
      type: "compaction_end",
      reason: "threshold",
      result: undefined,
      aborted: false,
      willRetry: false,
    });
    h.pi.read();
    expect(h.pi.waiting).toEqual(["A", "B"]);
  });
  test("a prompt the profile stopped is held, not lost", () => {
    using h = queued("A", "B");
    h.type(up);
    h.pi.settle();
    h.key(esc);
    h.pi.emit({
      type: "extension_ui_request",
      id: "unsent",
      method: "setStatus",
      statusKey: "pi-hand:unsent",
      statusText: "1",
    });
    h.pi.emit({
      type: "response",
      command: "prompt",
      id: String(h.sent.length),
      success: true,
      data: { disposition: "handled" },
    });
    expect(h.owner.count).toBe(2);
    expect(h.screen()).toContain("stopped before it was sent");
  });
});
describe("after a stop or a session change", () => {
  test("after Stop they stay here and follow the next prompt", () => {
    using h = queued("A", "B");
    h.type(up, "\u0003");
    expect(h.sent.at(-1)).toEqual({ type: "abort" });
    h.pi.settle(true);
    h.type(esc);
    expect(h.pi.delivered).toEqual([]);
    expect(h.owner.count).toBe(2);
    h.type("next", enter);
    h.pi.finish();
    expect(h.pi.delivered).toEqual(["next", "A", "B"]);
  });
  test("a prompt whose fate is unknown is never sent again", () => {
    using h = queued("A", "B");
    h.type(up);
    h.key(esc);
    const written = h.sent.length;
    h.session.state = h.session.state && {
      ...h.session.state,
      sessionId: "other",
    };
    h.pi.emit({ type: "queue_update", steering: [], followUp: [] });
    expect(h.screen()).toContain("may already have accepted");
    expect(h.sent.length).toBe(written);
    expect([h.owner.count, h.owner.available]).toEqual([1, false]);
  });
});
describe("prompts from an extension", () => {
  test("they show their origin, can move, and return unchanged", () => {
    using h = queued("A");
    h.pi.push("From elsewhere");
    h.type(up);
    expect(h.screen()).toContain("(extension)  From elsewhere");
    h.type(down, enter);
    expect(h.screen()).toContain("move or remove only");
    h.type("\u001b[1;3A", esc);
    expect(h.pi.waiting).toEqual(["From elsewhere", "A"]);
  });
  test("a lone one opens the list instead of the composer", () => {
    using h = connected();
    h.pi.push("From elsewhere");
    h.type(up);
    expect(h.editor.getText()).toBe("");
    expect(h.screen()).toContain(list);
  });
  test("one that would run as a command keeps the list closed", () => {
    using h = queued("A");
    h.pi.push("/deploy now");
    h.type(up);
    expect(h.screen()).toContain("starts with /");
    expect(h.pi.commands).toEqual([]);
    expect(h.pi.waiting).toEqual(["A", "/deploy now"]);
  });
  test("one that arrives as Pi is asked is held, never run", () => {
    using h = queued("A", "B");
    h.key(up);
    h.pi.push("/deploy now");
    h.pi.read();
    h.type(esc);
    expect(h.pi.waiting).toEqual(["A", "B"]);
    expect(h.screen()).toContain("would run as a command");
    expect(h.owner.count).toBe(1);
  });
});
