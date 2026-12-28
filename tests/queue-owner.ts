// What a session shows and gets belongs to it, with real Pi in a real terminal.
import assert from "node:assert/strict";
import { pause, prompts } from "./queue-lab.ts";
import type { Lab } from "./queue-lab.ts";
import type { Scene } from "./queue-scenes.ts";

// A Bash call that can be edited: nothing else is in its answer.
async function called(lab: Lab) {
  lab.mute = true;
  lab.keys("START", "Enter");
  (await lab.turn(1)).end({ tool: "echo PRIVATE_OUTPUT" });
  (await lab.turn(2)).end();
  await lab.sees("END-2");
  lab.keys("NEXT", "Enter");
  (await lab.turn(3)).end({ tokens: 200 });
  await lab.sees("END-3");
}
const wide = "👍🏽".repeat(20) + "HIDDEN" + "漢".repeat(414);

export const owning: Record<string, Scene> = {
  "a prompt typed while the history loads stays in its session": {
    async run(lab) {
      await lab.begin();
      lab.block("state");
      lab.keys("/jump", "Enter");
      await lab.turn(2);
      await Bun.sleep(pause);
      lab.allow("state");
      await lab.sees("enter queues a message");
      lab.block("timer");
      lab.keys("/soon", "Enter");
      await Bun.sleep(pause);
      lab.block("state");
      lab.last.end();
      await lab.sees("END-2");
      await lab.sees("Loading earlier messages…");
      lab.keys("FOR_SECOND_ONLY", "Enter");
      await lab.sees(/›[^\n]* FOR_SECOND_ONLY$/mu);
      lab.allow("timer");
      await lab.made("arrived");
      await Bun.sleep(pause);
      lab.allow("state");
      await lab.turn(3);
      await lab.gone(/›[^\n]* FOR_SECOND_ONLY$/mu);
      // Undo does not bring back what is held for the other session.
      lab.keys("C-_");
      await lab.settled();
      lab.got(["IN NEW"]);
      lab.never("FOR_SECOND_ONLY");
      assert.doesNotMatch(lab.terminal.screen(), /› FOR_SECOND_ONLY/u);
      lab.keys("/recover parked", "Enter");
      await lab.sees(/›[^\n]* FOR_SECOND_ONLY$/mu);
      lab.keys(...Array.from("FOR_SECOND_ONLY", () => "BSpace"));
    },
  },
  "the question shows every character that the next request gets": {
    size: [80, 24],
    async run(lab) {
      await called(lab);
      lab.keys("/context", "Enter");
      await lab.sees("[All]");
      lab.keys("Tab");
      await lab.sees("[Commands]");
      lab.keys("g");
      await lab.sees("Editable");
      lab.keys("e");
      await lab.sees("Enter reviews");
      lab.terminal.paste(wide);
      await lab.sees("漢");
      lab.keys("Enter");
      const shown = await lab.sees("[ No ]");
      const seen = shown
        .replaceAll(/[│\s⟦⟧]/gu, "")
        .replaceAll(/⟨U\+([0-9A-F]+)⟩/gu, (_, hex: string) =>
          String.fromCodePoint(Number.parseInt(hex, 16)),
        );
      assert.ok(seen.includes(wide), shown);
      lab.keys("l", "Enter");
      await lab.sees("1 edit");
      lab.keys("Escape");
      await lab.gone("[Commands]");
      lab.keys("CHECK", "Enter");
      const { body } = await lab.turn(4);
      assert.ok(JSON.stringify(body).includes(wide));
      await lab.settled();
    },
  },
  "a working preview is gone as soon as Pi opens another session": {
    async run(lab) {
      await called(lab);
      lab.block("timer");
      lab.keys("/soon", "Enter");
      await Bun.sleep(pause);
      lab.keys("/context", "Enter");
      await lab.sees("[All]");
      lab.keys("H");
      await lab.sees("Retained");
      // The response that followed the call.
      lab.keys("\u001b[D");
      await lab.sees("Enter Preview");
      lab.keys("Enter");
      await lab.sees("Working now");
      await lab.sees("PRIVATE_OUTPUT");
      lab.block("state");
      lab.allow("timer");
      await lab.made("arrived");
      // The client cannot verify the new session yet.
      await lab.gone("PRIVATE_OUTPUT");
      await lab.gone("Working now");
      lab.allow("state");
      await lab.sees("History closed: the session or its settings changed.");
      await lab.settled();
      lab.got(["IN NEW"]);
    },
  },
  "a click on the context meter keeps the draft and its picture": {
    async run(lab) {
      await called(lab);
      const picture = await lab.picture();
      lab.keys("DRAFT");
      await lab.sees(/›[^\n]* DRAFT$/mu);
      const rows = lab.terminal.screen().split("\n");
      const y = rows.findLastIndex((row) => /context /u.test(row)) + 1;
      const x = (rows[y - 1] ?? "").lastIndexOf("context ") + 2;
      lab.terminal.write(`\u001b[<0;${x};${y}M\u001b[<0;${x};${y}m`);
      await lab.sees("[All]");
      lab.keys("Escape");
      await lab.gone("[All]");
      await lab.sees(/›[^\n]* DRAFT$/mu);
      await lab.sees("picture-1.png");
      lab.keys("Enter");
      const { body } = await lab.turn(4);
      assert.deepEqual(prompts(body).at(-1), {
        text: "DRAFT",
        pictures: [picture],
      });
      await lab.settled();
    },
  },
};
