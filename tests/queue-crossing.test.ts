// What the client sent before it knew that Pi had opened another session. Pi's
// updates and replies arrive in one order, before the client verifies anything.
import { describe, expect, test } from "bun:test";
import { matters } from "../tui/pi-queue.ts";
import { altEnter, enter, up } from "./queue-fixture.ts";
import { interrupt, pixel } from "./queue-panel-fixture.ts";
import {
  answer,
  jump,
  queued,
  recovered,
  verify,
  wrote,
} from "./switch-fixture.ts";
import type { Host } from "./switch-fixture.ts";
import { testModel } from "./pi-fixture.ts";
import { required } from "./required.ts";
import { state } from "./session-fixture.ts";

const home = state.data.sessionId;
// Written, and Pi has not read it. Returns its ID.
function mine(h: Host) {
  const model = testModel({ input: ["text", "image"] });
  h.session.state = { ...required(h.session.state), model };
  h.drafts.pictures.add(pixel, "one");
  h.key("mine", altEnter);
  expect(h.sent.at(-1)).toMatchObject({ type: "prompt", message: "mine" });
  return String(h.sent.length);
}
// Pi opens another session by itself and starts a run there.
function moves(h: Host, session = "next") {
  h.pi.end();
  h.pi.restart(session);
  h.pi.emit({ type: "agent_start" });
}
const rows = (h: Host) =>
  required(h.queue).handoff.pi.entries.map(({ text, input }) => [
    text,
    input?.pictures.length,
  ]);
const update = (h: Host, ...followUp: Array<string>) =>
  h.pi.emit({ type: "queue_update", steering: [], followUp });
const parkedPictures = (h: Host) => {
  h.submit("/recover parked");
  return [h.editor.getText(), h.drafts.pictures.count];
};

describe("a prompt that the next session took", () => {
  test("keeps its picture and its owner there", () => {
    using h = queued("A");
    mine(h);
    moves(h);
    h.pi.read();
    verify(h, "next");
    expect(rows(h)).toEqual([["mine", 1]]);
    h.pi.signal();
    h.type(up);
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["mine", 1]);
    h.editor.setText("");
    h.drafts.pictures.show();
    // Only the old session's own prompt stayed behind.
    expect(recovered(h, 1)).toEqual(["A"]);
    expect(h.drafts.hasParked).toBe(false);
  });
  test("belongs to it once, also if the reply comes after the switch", () => {
    using h = queued();
    mine(h);
    moves(h);
    verify(h, "next");
    expect(h.drafts.hasParked).toBe(true);
    h.pi.read();
    expect(rows(h)).toEqual([["mine", 1]]);
    expect(h.drafts.hasParked).toBe(false);
  });
  test("refused: it comes back as a draft and waits nowhere", () => {
    using h = queued();
    h.pi.refusal = "Synthetic refusal";
    mine(h);
    moves(h);
    h.pi.read();
    verify(h, "next");
    expect(rows(h)).toEqual([]);
    expect(parkedPictures(h)).toEqual(["mine", 1]);
    expect(h.drafts.hasParked).toBe(false);
  });
  test("started: it runs, waits nowhere and is no draft", () => {
    using h = queued();
    h.pi.settle();
    verify(h);
    mine(h);
    h.pi.end();
    h.pi.restart("next");
    h.pi.read();
    verify(h, "next");
    expect(h.pi.delivered).toEqual(["mine"]);
    expect(rows(h)).toEqual([]);
    expect(h.drafts.hasParked).toBe(false);
  });
});
describe("a session that is left before the client knew it", () => {
  test("gives back the prompt that it took", () => {
    for (const last of ["third", home]) {
      using h = queued();
      mine(h);
      moves(h);
      h.pi.read();
      moves(h, last);
      verify(h, last);
      expect(rows(h)).toEqual([]);
      const back = last === home;
      expect(back ? h.editor.getText() : parkedPictures(h)[0]).toBe("mine");
      expect(h.drafts.pictures.count).toBe(1);
      expect(h.drafts.hasParked).toBe(false);
    }
  });
});
test("an equal text that an extension queued before the switch keeps nothing back", () => {
  using h = queued();
  const id = mine(h);
  // Not the user's: Pi has not read that one yet.
  update(h, "mine");
  moves(h);
  update(h, "mine");
  h.pi.emit({
    type: "response",
    command: "prompt",
    id,
    success: true,
    data: { disposition: "queued" },
  });
  verify(h, "next");
  expect(rows(h)).toEqual([["mine", 1]]);
  expect(h.drafts.hasParked).toBe(false);
});
test("a prompt that two switches overtook is queued, and no draft as well", () => {
  using h = queued();
  mine(h);
  moves(h);
  verify(h, "next");
  expect(h.drafts.hasParked).toBe(true);
  moves(h, "third");
  h.pi.read();
  verify(h, "third");
  expect(rows(h)).toEqual([["mine", 1]]);
  expect(h.drafts.hasParked).toBe(false);
});
test("a next session whose extension never asks has a count too", () => {
  using h = queued();
  h.sync.refresh(true);
  verify(h, "next");
  h.pi.push("X");
  expect(h.queue?.handoff.total).toBe(1);
});

function crossed(...extra: Array<string>) {
  const h = queued("A", "B");
  const { length } = h.sent;
  h.key(up);
  // The extension confirms first that prompts wait.
  while (!wrote(h, length).includes("clear_queue")) {
    h.pi.read(1);
  }
  moves(h);
  for (const text of extra) {
    h.pi.push(text);
  }
  h.pi.read();
  verify(h, "next");
  h.pi.signal();
  return h;
}
describe("clear_queue that reaches the next session", () => {
  test("leaves no phantom count", () => {
    using h = crossed();
    expect(h.queue?.handoff.total).toBe(0);
    expect(h.queue?.handoff.waiting).toBe(false);
    expect(h.screen()).not.toMatch(/queued|already sent/u);
    expect(recovered(h, 2)).toEqual(["A", "B"]);
  });
  test("puts back what an extension had queued there", () => {
    using h = crossed("X");
    expect(h.queue?.open).toBe(false);
    h.pi.read();
    h.pi.read();
    expect(h.pi.waiting).toEqual(["X"]);
    expect(h.queue?.handoff.total).toBe(1);
    expect(h.editor.getText()).toBe("");
  });
});

describe("the events kept for a session that is not verified", () => {
  test("are only those that the queue reads", () => {
    using h = queued();
    moves(h);
    h.pi.push("X");
    for (let i = 0; i < 1000; i++) {
      h.pi.emit({
        type: "tool_execution_update",
        toolCallId: "t",
        toolName: "bash",
        args: {},
        partialResult: { content: [], details: undefined },
      });
    }
    const { pi } = required(h.queue).handoff;
    const receive = pi.receive.bind(pi);
    let replayed = 0;
    pi.receive = (e) => {
      replayed++;
      receive(e);
    };
    verify(h, "next");
    expect(rows(h)).toEqual([["X", undefined]]);
    expect(replayed).toBeLessThan(10);
    expect(matters({ type: "agent_start" })).toBe(true);
  });
  test("survive a reload of the extensions there", () => {
    using h = queued();
    moves(h);
    h.pi.push("X");
    h.pi.end();
    h.pi.restart("next");
    verify(h, "next");
    expect(h.queue?.handoff.total).toBe(1);
  });
});
describe("the events of another visit or session", () => {
  test("go when that session is left, even with nothing in between", () => {
    using h = queued();
    moves(h);
    h.pi.push("X");
    h.pi.end();
    h.pi.restart("third");
    h.pi.end();
    h.pi.restart("next");
    verify(h, "next");
    expect(h.queue?.handoff.total).toBe(0);
  });
  test("are not replayed into another session", () => {
    using h = queued();
    moves(h);
    h.pi.push("X");
    // Pi can answer from a third session before its extension has asked.
    verify(h, "third");
    expect(h.queue?.handoff.total).toBe(0);
  });
  test("fill the first session's queue too", () => {
    using h = queued();
    const { handoff, owner } = required(h.queue);
    owner.leave("");
    h.session.state = undefined;
    h.pi.push("X");
    expect(handoff.total).toBe(0);
    h.session.state = state.data;
    handoff.follow();
    expect(handoff.total).toBe(1);
  });
});

describe("what the screen offers", () => {
  test("no review while only the session is loading", () => {
    using h = queued("A");
    expect(h.screen()).toContain("[1 queued] ↑ review");
    h.sync.refresh(true);
    expect(h.session.commandPending).toBe(false);
    expect(h.screen()).toContain("[1 queued]");
    expect(h.screen()).not.toContain("↑ review");
    // Its own row has the count, so no other does.
    expect(h.screen().split("1 queued")).toHaveLength(2);
  });
  test("no click on a kept edit while a command runs", () => {
    using h = queued("A", "B");
    h.type(up);
    h.key(enter, "!");
    // A question takes the keyboard and leaves the edit behind.
    interrupt(h);
    expect(h.screen()).toContain("held · Recover");
    expect(h.screen()).toContain("click count to recover typing");
    jump(h);
    expect(h.screen()).toContain("[2 queued here] · held");
    expect(h.screen()).not.toMatch(/Recover|click count/u);
  });
  test("a review behind a command says what it waits for", () => {
    using h = queued("A", "B");
    h.pi.take();
    h.type(up);
    expect(h.screen()).toContain("Waiting for Pi to finish this step");
    const id = jump(h);
    expect(h.screen()).toContain("Waiting for the command to finish");
    h.pi.announce();
    answer(h, id);
    expect(h.screen()).not.toContain("the command to finish");
  });
});
