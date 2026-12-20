import { messageText } from "./fixture.ts";
import { replayCall } from "./replay-call.ts";
import { required } from "./required.ts";
import type { RequestBody } from "./fixture.ts";
import type { rpcTurn } from "./pictx-rpc.ts";
import assert from "node:assert/strict";
type Turn = Awaited<ReturnType<typeof rpcTurn>>;
export const helper = (command: string) => ({
  command,
  description: "Review history",
});
export function projectionFor(
  passive: Turn,
  logs: Array<{ command: string; description: string }>,
  direct: Turn,
  actual: Turn,
  pages: number,
) {
  const original = passive.first.messages;
  const pairs = logs.map((log) => {
    const i = original.findIndex((m) =>
      JSON.stringify(m).includes(log.command),
    );
    assert.ok(
      i > 0 &&
        required(original[i]).role === "assistant" &&
        required(original[i + 1]).role === "tool",
    );
    return original.slice(i, i + 2);
  });
  const projection = (count: number) =>
    original.filter((m) => !pairs.slice(0, count).flat().includes(m));
  for (const [turn, discovery] of [
    [direct, 0],
    [actual, pages],
  ] as const) {
    assert.equal(turn.calls.length, discovery + 3);
    for (const [i, body] of turn.calls.entries()) {
      const expected = projection(Math.max(0, i - discovery));
      assert.deepEqual(
        body.messages.slice(0, body.messages.length - 2 * i),
        expected,
      );
    }
    assert.ok(
      turn.last.messages.some(
        (m) => m.role === "tool" && m.content.startsWith("decision:"),
      ),
    );
  }
  return { projection, original };
}

export type Projection = (count: number) => RequestBody["messages"];
export function replayFor(
  actual: Turn,
  plan: Array<string>,
  pages: number,
  targets: Array<string>,
  projection: Projection,
) {
  // Rebuild calls with the fixture’s wire IDs. Use identical IDs across forks.
  // Only the immediate result reports application. The prior tool result
  // reverts to its original, pre-approval text on the next request.
  const receipt = messageText(required(actual.last.messages.at(-3)));
  assert.match(receipt, /not an approval/);
  assert.equal(
    actual.output,
    "Applied: exclude (1 Bash pair, confirmed). History preserved.",
  );
  const first = required(required(actual.calls[1]).messages.at(-1));
  assert.ok("tool_call_id" in first && typeof first.tool_call_id === "string");
  const firstId = Number(first.tool_call_id.split("_").at(-1));
  function replay(
    list: ReadonlyArray<string>,
    commands: ReadonlyArray<string>,
    batch = false,
  ) {
    const bodies: Array<unknown> = [actual.first];
    const tail: Array<unknown> = [];
    const edits = batch
      ? [`pictx exclude ${targets.join(" ")}`]
      : plan.slice(pages);
    for (const [i, cmd] of [...commands, ...edits].entries()) {
      const id = `call_fixture_${firstId + i}`;
      const call = replayCall(id, helper(cmd));
      const result = {
        role: "tool",
        content: list[i] ?? receipt,
        tool_call_id: id,
      };
      tail.push(call, result);
      const removed =
        i < list.length ? 0 : batch ? targets.length : i + 1 - list.length;
      const content =
        list[i] ??
        (batch
          ? "Applied: exclude (2 Bash pairs, confirmed). History preserved."
          : actual.output);
      bodies.push({
        ...actual.first,
        messages: [
          ...projection(removed),
          ...tail.slice(0, -1),
          { ...result, content },
        ],
      });
    }
    return bodies;
  }
  return replay;
}
