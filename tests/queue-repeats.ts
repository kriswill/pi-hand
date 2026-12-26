// A prompt with the same text as one that waits: Pi's own list loses sight of
// the waiting one. And one sent while another is still on its way to Pi.
import assert from "node:assert/strict";
import { pause } from "./queue-lab.ts";
import type { Lab } from "./queue-lab.ts";
import type { Scene } from "./queue-scenes.ts";

const later = "M-Enter";
const wait = "wait for your next prompt";

// Queue under START, stop, then send a prompt with the same text as the first.
async function repeat(lab: Lab, ...waiting: Array<string>) {
  await lab.queue(later, ...waiting);
  lab.keys("Escape");
  await lab.sees(`[${waiting.length} queued] · ${wait}`);
  lab.keys("same", "Enter");
  await lab.turn(2);
  await lab.sees("REPLY-2");
  await lab.sees(`[${waiting.length} queued] ↑ review`);
}
export const repeating: Record<string, Scene> = {
  "a steered prompt repeats a follow-up that Pi has taken": {
    async run(lab) {
      await lab.begin();
      const one = await lab.picture();
      await lab.queue(later, "SAME", "TAIL");
      // Pi has taken SAME but not announced it.
      lab.block("gap");
      lab.last.end();
      await lab.sees("END-1");
      await Bun.sleep(pause);
      const two = await lab.picture();
      lab.keys("SAME", "Enter");
      await lab.sees("[3 queued]");
      lab.allow("gap");
      await lab.sees("REPLY-2");
      await lab.sees("[2 queued]");
      await lab.review("SAME", "TAIL");
      await lab.close();
      await lab.settled();
      lab.pictured([
        ["START", []],
        ["SAME", [one]],
        ["SAME", [two]],
        ["TAIL", []],
      ]);
    },
  },
  "two resized pictures cannot be told apart": {
    async run(lab) {
      await lab.begin();
      await lab.picture(3000);
      await lab.queue(later, "SAME", "TAIL");
      lab.block("gap");
      lab.last.end();
      await lab.sees("END-1");
      await Bun.sleep(pause);
      await lab.picture(3000);
      lab.keys("SAME", "Enter");
      await lab.sees("[3 queued]");
      lab.allow("gap");
      await lab.sees("REPLY-2");
      await lab.sees("[2 queued]");
      lab.keys("Up");
      await lab.sees("One of two equal prompts was sent");
      assert.ok(!lab.terminal.screen().includes("Queue unchanged"));
      await lab.sees(/›[^\n]* SAME/u);
      await lab.settled();
      const got = lab.texts(lab.last.body).map((text) => text.slice(0, 4));
      assert.deepEqual(got, ["STAR", "SAME", "TAIL"]);
      // Leave the drafts behind.
      lab.keys("C-c");
    },
  },
  "the next prompt repeats a waiting one with a picture": {
    async run(lab) {
      await lab.begin();
      const picture = await lab.picture();
      await repeat(lab, "same", "B");
      await lab.review("same", "B");
      await lab.close();
      await lab.settled();
      lab.pictured([
        ["START", []],
        ["same", []],
        ["same", [picture]],
        ["B", []],
      ]);
    },
  },
  "a command sent while a prompt goes back leaves it its picture": {
    async run(lab) {
      await lab.begin();
      const picture = await lab.picture();
      await lab.queue(later, "look", "B");
      await lab.review("look", "B");
      // Pi has read "look" but does not accept it yet.
      lab.block("input");
      await lab.close();
      await Bun.sleep(pause);
      lab.keys("/nothing", "Enter");
      await Bun.sleep(pause);
      lab.allow("input");
      await Bun.sleep(pause);
      await lab.sees("[2 queued] ↑ review");
      await lab.review("look", "B");
      await lab.close();
      await lab.settled();
      lab.pictured([
        ["START", []],
        ["look", [picture]],
        ["B", []],
      ]);
    },
  },
  "a waiting prompt that the next one repeats can be cancelled": {
    async run(lab) {
      await lab.begin();
      await repeat(lab, "same");
      // The only one returns to the composer, unsent.
      lab.keys("Up");
      await lab.sees("Unsent");
      lab.keys(...Array.from("same", () => "BSpace"));
      await lab.sees("Write to the model");
      await lab.settled();
      lab.got(["START", "same"]);
    },
  },
};
