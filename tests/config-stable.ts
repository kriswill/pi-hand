// One session through every passing state that pauses or ends an edit. The
// system prompt must stay the same, and each command must still be refused.
import assert from "node:assert/strict";
import { session } from "./config-rpc.ts";
import { messageText } from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { required } from "./required.ts";
import type { Files } from "../src/config/source.ts";

const system = (r: RequestBody) =>
  messageText(required(r.messages.find((m) => m.role === "system")));
// The answers of one prompt's calls, without those of earlier prompts.
function answers(calls: Array<RequestBody>, count: number) {
  const last = required(calls.at(-1));
  return last.messages
    .filter((m) => m.role === "tool")
    .map(messageText)
    .slice(-count);
}
const fill =
  'f=$(echo "$TMPDIR"/pi-hand-context-*/working.json); sed \'s/"summary":null/"summary":"Depth 37"/\' "$f" > "$TMPDIR/filled" && cat "$TMPDIR/filled" > "$f"';

type Send = Parameters<Parameters<typeof session>[1]>[0];
type Turn = NonNullable<Parameters<Send>[1]>;
// Runs named prompts and keeps the system prompt of each request.
function recorder(send: Send) {
  const prompts: Array<[string, string]> = [];
  async function scene(name: string, calls: Array<string>, turn: Turn = {}) {
    const run = await send("Check the quay.", { ...turn, calls });
    const queued = turn.during ? 1 : 0;
    assert.equal(run.calls.length, calls.length + 1 + queued, name);
    prompts.push(
      ...run.calls.map((r, i): [string, string] => [
        `${name} ${i + 1}`,
        system(r),
      ]),
    );
    return { ...run, answers: answers(run.calls, calls.length) };
  }
  return { prompts, scene };
}
type Scene = ReturnType<typeof recorder>["scene"];

async function queuedScenes(scene: Scene, during: () => void) {
  // The first call sleeps, so that Pi has queued the message before the next
  // request.
  const queued = await scene("queued", ["sleep 1; echo 37", "pictx"], {
    during,
  });
  assert.match(required(queued.answers[1]), /Edits are unavailable/u);
  const list = await scene("listed", ["pictx"]);
  const id = required(
    /pictx inspect ([\w-]+)/u.exec(required(list.answers[0]))?.[1],
  );
  const edit = `pictx exclude ${id}`;
  const waiting = await scene(
    "edit while queued",
    ["sleep 1; echo two", edit],
    { during, approve: [true] },
  );
  assert.match(required(waiting.answers[1]), /^No proposal: /u);
  assert.equal(waiting.dialogs.length, 0);
  return edit;
}
async function declinedScenes(scene: Scene, edit: string) {
  const declined = await scene("edit declined", [edit, edit], {
    approve: [false, true],
  });
  assert.match(required(declined.answers[1]), /^Context edit declined/u);
  assert.equal(declined.dialogs.length, 1);
  const refused = await scene(
    "export declined",
    ["pictx export", "pictx export"],
    { approve: [false, true] },
  );
  assert.match(required(refused.answers[0]), /^Export not approved/u);
  assert.match(required(refused.answers[1]), /^Export declined this run/u);
  assert.equal(refused.dialogs.length, 1);
}
async function appliedScenes(scene: Scene) {
  const applied = await scene(
    "export applied",
    ["pictx export", "echo three", fill, "pictx apply"],
    { approve: [true, true] },
  );
  assert.equal(applied.dialogs.length, 2);
  // Only the approved apply changed anything.
  const after = await scene("afterwards", ["pictx status"]);
  assert.match(required(after.answers[0]), / · 1 edited\./u);
}
export async function stablePrompt(pin: Files, label: string) {
  await session(pin, async (send, _path, { rpc }) => {
    const { prompts, scene } = recorder(send);
    await scene("ordinary", []);
    // Unlike a steering message, a follow-up waits until the run ends.
    const edit = await queuedScenes(scene, () => {
      rpc.send({
        type: "prompt",
        message: "Later.",
        streamingBehavior: "followUp",
      });
    });
    await declinedScenes(scene, edit);
    await appliedScenes(scene);
    const first = prompts[0]?.[1];
    const changed = prompts.flatMap(([name, text]) =>
      text === first ? [] : [name],
    );
    assert.deepEqual([prompts.length, changed], [24, []], label);
    console.log(`STABLE ${label} ${prompts.length} requests`);
  });
}
