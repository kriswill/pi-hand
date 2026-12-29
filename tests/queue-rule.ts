// While prompts wait, the model may not change its own context. That holds
// wherever they wait: in Pi, in the open list or after a Stop.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pause } from "./queue-lab.ts";
import { agent } from "./packaged-workspace.ts";
import type { Lab } from "./queue-lab.ts";
import type { Scene } from "./queue-scenes.ts";
import { required } from "./required.ts";

const later = "M-Enter";
const refused = "No proposal: invalid, unavailable or protected.";
export const applied =
  "Applied at this step: exclude (1 Bash pair, automatic).";
const question = "pi-hand:waiting";
const evidence = "EVIDENCE_ONE";
const text = (value: unknown) => JSON.stringify(value);

// A finished run with one command, then a second run that knows its ID.
export async function prepare(lab: Lab) {
  lab.mute = true;
  lab.keys("START", "Enter");
  (await lab.turn(1)).end({ tool: `printf ${evidence}` });
  const second = await lab.turn(2);
  lab.mute = false;
  second.end();
  await lab.sees("END-2");
  lab.mute = true;
  lab.keys("EDIT", "Enter");
  (await lab.turn(3)).end({ tool: "pictx list" });
  const { body } = await lab.turn(4);
  const list = String(body.messages.at(-1)?.content);
  const [id] = required(/^[\da-f]{8}\b/mu.exec(list));
  return id;
}
// What the model is told, and whether the next request still has the evidence.
export async function exclude(lab: Lab, id: string) {
  const n = lab.turns.length;
  lab.last.end({ tool: `pictx exclude ${id}` });
  const { body } = await lab.turn(n + 1);
  const tools = body.messages.filter(({ role }) => role === "tool");
  return { answer: text(tools.at(-1)), kept: text(tools).includes(evidence) };
}
export async function isRefused(lab: Lab, id: string) {
  const { answer, kept } = await exclude(lab, id);
  assert.ok(answer.includes(refused), answer);
  assert.ok(kept, "the evidence is still sent");
}
// Nothing that Pi saves or sends may show what the client told its extension.
function untraced(lab: Lab) {
  const saved = readdirSync(join(agent, "sessions"), { recursive: true })
    .map(String)
    .filter((name) => name.endsWith(".jsonl"));
  assert.ok(saved.length, "Pi saved the session");
  for (const name of saved) {
    const session = readFileSync(join(agent, "sessions", name), "utf8");
    assert.ok(!session.includes(question), name);
  }
  lab.never(question);
}
export const ruled: Record<string, Scene> = {
  "the model cannot edit its context while prompts go back": {
    async run(lab) {
      const id = await prepare(lab);
      await lab.queue(later, "FIRST", "SECOND");
      await lab.review("FIRST", "SECOND");
      // FIRST is on its way: Pi has read it but does not accept it yet.
      lab.block("input");
      await lab.close();
      await Bun.sleep(pause);
      await isRefused(lab, id);
      lab.allow("input");
      await Bun.sleep(pause);
      // Pi has both again.
      await isRefused(lab, id);
      lab.mute = false;
      await lab.settled();
      lab.got(["START", "EDIT", "FIRST", "SECOND"]);
      untraced(lab);
    },
  },
  "after a Stop the context stays as it is while prompts wait here": {
    async run(lab) {
      const id = await prepare(lab);
      await lab.queue(later, "FIRST", "SECOND");
      await lab.review("FIRST", "SECOND");
      lab.keys("C-c");
      await lab.sees("Esc done, waits for your next prompt");
      await lab.close();
      await lab.sees("[2 queued here] · wait for your next prompt");
      lab.keys(`/hand context exclude ${id}`, "Enter");
      await lab.sees("Prompts are waiting. Send or remove them");
      await lab.sees("[2 queued here]");
      untraced(lab);
      lab.mute = false;
      lab.run();
      lab.keys("NEXT", "Enter");
      await lab.settled();
      lab.got(["START", "EDIT", "NEXT", "FIRST", "SECOND"]);
      // Nothing waits, so the same command now asks for approval.
      lab.keys(`/hand context exclude ${id}`, "Enter");
      await lab.sees("Omit ‹");
      lab.keys("Escape");
      await lab.sees("Context change cancelled");
    },
  },
  "the model cannot edit its context while the list is open": {
    async run(lab) {
      const id = await prepare(lab);
      await lab.queue(later, "FIRST", "SECOND");
      // As before the list existed.
      await isRefused(lab, id);
      await lab.review("FIRST", "SECOND");
      await isRefused(lab, id);
      await lab.sees("Queue paused");
      lab.mute = false;
      await lab.close();
      await lab.settled();
      lab.got(["START", "EDIT", "FIRST", "SECOND"]);
    },
  },
  "the model can edit its context again once nothing waits": {
    async run(lab) {
      const id = await prepare(lab);
      await lab.queue(later, "FIRST", "SECOND");
      await lab.review("FIRST", "SECOND");
      lab.keys("\u001b[3~", "\u001b[3~");
      await lab.sees("No prompts left");
      await lab.close();
      await lab.quiet("the run goes on");
      const { answer, kept } = await exclude(lab, id);
      assert.ok(answer.includes(applied), answer);
      assert.ok(!kept, "the evidence is gone");
      lab.mute = false;
      await lab.settled();
    },
  },
};
