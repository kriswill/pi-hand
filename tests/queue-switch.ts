// An extension command opens another session and starts a run there, while Pi
// reads the client's get_state late.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pause, prompts } from "./queue-lab.ts";
import type { Lab } from "./queue-lab.ts";
import type { Scene } from "./queue-scenes.ts";

const later = "M-Enter";
const heldCommand = "Rejected command held in memory";
const count = (lab: Lab, text: string) =>
  lab.terminal.screen().split(text).length - 1;

export const switching: Record<string, Scene> = {
  "the context list closes when another session opens": {
    async run(lab) {
      await lab.begin();
      lab.last.end();
      await lab.sees("END-1");
      lab.keys("/later", "Enter");
      await Bun.sleep(pause);
      await lab.idle();
      lab.keys("/context", "Enter");
      await lab.sees("[All]");
      await lab.sees("Context closed: its session was left.");
      assert.doesNotMatch(lab.terminal.screen(), /\[All\]/u);
      await lab.idle();
      lab.keys("AFTER", "Enter");
      await lab.sees("REPLY-2");
      lab.last.end();
      await lab.settled();
      lab.got(["AFTER"]);
    },
  },
  "a prompt sent before the client knew the session keeps its picture": {
    async run(lab) {
      await lab.begin();
      // Pi would wait for its own output before it stops a run.
      lab.last.end();
      await lab.sees("END-1");
      const picture = await lab.picture();
      lab.block("timer");
      lab.keys("/soon", "Enter");
      // Answered, and the client has read the session again.
      await Bun.sleep(pause);
      await lab.idle();
      lab.block("lag");
      lab.block("output");
      lab.allow("timer");
      await lab.made("arrived");
      // Pi is in the new session, and the client cannot know it.
      lab.keys("MINE", later);
      await Bun.sleep(pause);
      lab.allow("output");
      await lab.sees("[1 queued]");
      await lab.sees("↑ review");
      lab.allow("lag");
      lab.keys("Up");
      await lab.sees(/›[^\n]* MINE$/mu);
      await lab.sees("picture-1.png");
      lab.keys(later);
      await lab.sees("[1 queued]");
      await lab.settled();
      lab.got(["IN NEW", "MINE"]);
      assert.deepEqual(prompts(lab.last.body).at(-1)?.pictures, [picture]);
    },
  },
  "prompts go into a busy session before its history has loaded": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "OLD");
      const hold = join(lab.dir, "hold");
      writeFileSync(hold, "");
      lab.block("answer");
      lab.block("state");
      lab.keys("/jump", "Enter");
      // The call is on screen before the client knows the session, so it goes.
      (await lab.turn(2)).end({
        tool: "while [ -e hold ]; do sleep 0.05; done; echo TOOL-OUTPUT",
      });
      await Bun.sleep(pause);
      lab.allow("state");
      await lab.sees("Drafts held in memory");
      await lab.sees("Command pending");
      lab.keys("EARLY", "Enter");
      await lab.sees(/›[^\n]* EARLY$/mu);
      await lab.quiet("the command is unanswered");
      lab.allow("answer");
      await lab.sees("enter queues a message");
      await lab.sees("Earlier messages load when the run ends");
      lab.keys("Enter");
      await lab.sees("[1 queued]");
      await lab.queue(later, "AFTER");
      await lab.review("EARLY", "AFTER");
      await lab.close();
      await lab.sees("[2 queued]");
      rmSync(hold);
      await lab.sees("Result of an earlier call");
      await lab.turn(3);
      assert.equal(count(lab, "Unmatched"), 0);
      lab.keys("DRAFT");
      await lab.settled();
      await lab.gone("Earlier messages load");
      await lab.sees(/›[^\n]* DRAFT$/mu);
      await lab.sees("Hold the run");
      assert.equal(count(lab, "earlier call"), 0);
      assert.equal(count(lab, "Unmatched"), 0);
      assert.equal(count(lab, "› EARLY"), 1);
      assert.equal(count(lab, "› AFTER"), 1);
      lab.got(["IN NEW", "EARLY", "AFTER"]);
      lab.never('OLD"');
      lab.keys(...Array.from("DRAFT", () => "BSpace"));
      await lab.idle();
      lab.keys("/recover parked", "Enter");
      await lab.sees(/›[^\n]* OLD$/mu);
      lab.keys(...Array.from("OLD", () => "BSpace"));
    },
  },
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
      await lab.idle();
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
