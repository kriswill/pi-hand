// pictx tidy with a single item is the single edit in another spelling.
import { expect, test } from "bun:test";
import { kind, readView } from "../src/context/projection.ts";
import { parse } from "../src/context/proposal-parser.ts";
import { batchFixture } from "./batch-fixture.ts";
import { assistant, call, pair, state, stop, user } from "./context-fixture.ts";
import { required } from "./required.ts";

async function edit(mode: string, command: string) {
  const { h, p, ctx, notices, stats } = batchFixture(mode, 5);
  if (mode === "grant") {
    await p.permission("grant exclude s1", ctx);
  }
  h.tool("propose", command);
  const offered = await p.offer(command, "propose", ctx);
  h.result("propose", required(offered.content[0]).text);
  const { messages } = h.manager.buildSessionProjection();
  await p.commit(messages, ctx);
  const saved = h.manager
    .getBranch()
    .flatMap((e) =>
      e.type === "custom" && e.customType === kind ? [e.data] : [],
    );
  const { undo, active, groups } = h.view();
  expect(groups.size).toBe(0);
  const before = [...active];
  if (undo) {
    h.record(undo);
    expect(h.view().active.size).toBe(0);
  }
  const manual = [...h.view().manual];
  return { offered, saved, notices, before, undo, manual, ...stats() };
}

test("tidy with one item saves exactly the single edit, with its question, notice and undo", async () => {
  for (const [mode, one, single, action] of [
    ["yes", '["s1"]', "exclude s1", "exclude"],
    ["yes", '[["s1","one fact"]]', "summarize s1 one fact", "summary"],
    ["grant", '["s1"]', "exclude s1", "exclude"],
  ] as const) {
    const saved = await edit(mode, `pictx tidy ${one}`);
    expect(saved).toEqual(await edit(mode, `pictx ${single}`));
    expect(saved.saved).toMatchObject([{ v: 1, id: "s1", action }]);
    expect(saved.asked).toBe(mode === "grant" ? 0 : 1);
  }
});
test("tidy with one item is refused for a result, and for an eligible ID where no group is accepted", async () => {
  // s1 is the ID that the test above edits; s2 is the result behind it.
  for (const [mode, id] of [
    ["yes", "s2"],
    ["native", "s1"],
    ["hand-batch", "s1"],
  ] as const) {
    const refused = await edit(mode, `pictx tidy ["${id}"]`);
    expect(refused).toMatchObject({ offered: { isError: true }, saved: [] });
  }
});
test("tidy with one item refuses a helper's result, as a group does, also with approval", () => {
  const [, answer] = pair("helper", "Look");
  const helper = {
    ...assistant,
    content: [
      { ...call, id: "helper", arguments: { command: "pictx status" } },
    ],
  };
  const view = readView(
    state([
      user,
      helper,
      required(answer),
      ...pair("other", "Look"),
      stop,
      user,
    ]),
  );
  for (const automatic of [false, true]) {
    const saved = (command: string) => parse(view, command, true, automatic);
    expect(saved('pictx tidy ["id-1"]')).toBeUndefined();
    expect(saved('pictx tidy [["id-1","a fact"]]')).toBeUndefined();
    expect(saved('pictx tidy ["id-1","id-3"]')).toBeUndefined();
    expect(saved('pictx tidy ["id-3"]')).toBeDefined();
    // The single command keeps its own rule.
    expect(!!saved("pictx exclude id-1")).toBe(!automatic);
  }
});
