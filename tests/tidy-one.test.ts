// pictx tidy with a single item is the single edit in another spelling.
import { expect, test } from "bun:test";
import { kind } from "../src/context/projection.ts";
import { batchFixture } from "./batch-fixture.ts";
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
  // A result that the single edit refuses is refused here too.
  for (const mode of ["yes", "native", "hand-batch"]) {
    const refused = await edit(mode, 'pictx tidy ["s2"]');
    expect(refused).toMatchObject({ offered: { isError: true }, saved: [] });
  }
});
