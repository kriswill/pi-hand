// An extension command opens another session and starts a run there, while Pi
// reads the client's get_state late.
import assert from "node:assert/strict";
import { pause } from "./queue-lab.ts";
import type { Lab } from "./queue-lab.ts";
import type { Scene } from "./queue-scenes.ts";

const later = "M-Enter";
const heldCommand = "Rejected command held in memory";
const count = (lab: Lab, text: string) =>
  lab.terminal.screen().split(text).length - 1;

export const switching: Record<string, Scene> = {
  "a rejected command stays findable after the history has loaded": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "A");
      lab.block("answer");
      lab.block("state");
      lab.keys("/jump refused", "Enter");
      await lab.turn(2);
      await Bun.sleep(pause);
      lab.allow("state");
      // The client has verified the new session once it holds the old drafts.
      await lab.sees("Drafts held in memory");
      lab.allow("answer");
      await lab.sees(heldCommand);
      lab.last.end();
      await lab.sees("END-2");
      await lab.sees(heldCommand);
      await lab.quiet("nothing held is sent");
      assert.equal(count(lab, heldCommand), 1);
      lab.keys("/recover parked", "Enter");
      await lab.sees(/›[^\n]* \/jump refused$/mu);
      lab.keys(...Array.from("/jump refused", () => "BSpace"));
      await lab.gone(/›[^\n]* \/jump refused$/mu);
      lab.keys("/recover parked", "Enter");
      await lab.sees(/›[^\n]* A$/mu);
      lab.keys("Enter");
      await lab.turn(3);
      await lab.settled();
      lab.got(["IN NEW", "A"]);
    },
  },
};
