import { expect, test } from "bun:test";
import { WaitingQueue } from "../tui/waiting.ts";
import type { Lane } from "../tui/waiting.ts";
import { required } from "./required.ts";

function queue(...rows: Array<[string, Lane]>) {
  const owner = new WaitingQueue("synthetic");
  for (const [text, lane] of rows) {
    expect(owner.append({ text, lane, pictures: [] })).toBe(true);
  }
  return owner;
}
function drain(owner: WaitingQueue, lane: Lane) {
  const texts: Array<string> = [];
  for (let row = owner.take(lane); row; row = owner.take(lane)) {
    texts.push(row.text);
  }
  return texts;
}

test("each lane transfers in order, and each prompt only once", () => {
  const owner = queue(["a", "steer"], ["later", "followUp"], ["b", "steer"]);
  expect(drain(owner, "steer")).toEqual(["a", "b"]);
  expect(drain(owner, "followUp")).toEqual(["later"]);
  expect([owner.count, owner.take("steer")]).toEqual([0, undefined]);
});
test("an open edit holds both lanes; arrivals follow their own lane", () => {
  const owner = queue(["a", "steer"], ["b", "steer"], ["later", "followUp"]);
  const edit = required(owner.begin());
  expect(edit.edit(1, "a edited")).toBe(true);
  expect(edit.remove(2)).toBe(true);
  owner.append({ text: "new", lane: "steer", pictures: [] });
  expect([owner.take("steer"), owner.take("followUp")]).toEqual([
    undefined,
    undefined,
  ]);
  expect(edit.commit()).toBe(true);
  expect(drain(owner, "steer")).toEqual(["a edited", "new"]);
  expect(drain(owner, "followUp")).toEqual(["later"]);
});
test("abandoned edits change nothing and keep the hold", () => {
  const owner = queue(["a", "steer"], ["b", "steer"]);
  const edit = required(owner.begin());
  edit.remove(1);
  edit.abandon();
  expect([owner.count, owner.paused]).toEqual([2, true]);
  expect(owner.take("steer")).toBeUndefined();
});
test("stopped, closed and revoked work is never transferred", () => {
  for (const end of ["stop", "close", "revoke"] as const) {
    const owner = queue(["a", "steer"]);
    owner[end]();
    expect([owner.take("steer"), owner.count]).toEqual([undefined, 1]);
    expect(owner.append({ text: "b", lane: "steer", pictures: [] })).toBe(
      false,
    );
  }
});
test("commands, shell input and blank text are not accepted", () => {
  const owner = queue();
  for (const text of ["", "  ", "/quit", " /review", "!ls", "a\tb"]) {
    expect(owner.append({ text, lane: "steer", pictures: [] })).toBe(false);
  }
  expect(owner.count).toBe(0);
});
