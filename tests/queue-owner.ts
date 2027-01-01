// What a session shows and gets belongs to it, with real Pi in a real terminal.
import assert from "node:assert/strict";
import { pause, prompts } from "./queue-lab.ts";
import type { Lab } from "./queue-lab.ts";
import type { Scene } from "./queue-scenes.ts";

// A Bash call that can be edited: nothing else is in its answer.
// An extension opens another session while the list has a saved edit.
async function changed(lab: Lab, command: string, question?: string) {
  await lab.begin();
  await lab.picture();
  await lab.queue(later, "WAIT", "LATER");
  lab.keys(command, "Enter");
  await Bun.sleep(pause);
  await lab.review("WAIT", "LATER");
  lab.keys("Enter");
  await lab.sees("Editing");
  lab.keys(" do not publish", "Enter");
  await lab.sees("1 edit");
  if (question) {
    await lab.sees(question);
    // A question that took the keyboard from the list waits for F6.
    lab.keys("\u001b[17~", "Enter");
    await lab.gone(question);
  } else {
    lab.keys("Down");
  }
  await lab.sees("Drafts held in memory");
  await lab.gone("1 edit");
  lab.run();
  // The notice of the closed list takes the keyboard until F6.
  lab.keys("\u001b[17~");
  await lab.idle();
  lab.keys("/recover parked", "Enter");
  await lab.sees(/›[^\n]* WAIT do not publish$/mu);
  await lab.sees("picture-1.png");
  lab.keys("C-c");
}
async function called(lab: Lab, command = "echo PRIVATE_OUTPUT") {
  lab.mute = true;
  lab.keys("START", "Enter");
  (await lab.turn(1)).end({ tool: command });
  (await lab.turn(2)).end();
  await lab.sees("END-2");
  await lab.idle();
  lab.keys("NEXT", "Enter");
  (await lab.turn(3)).end({ tokens: 200 });
  await lab.sees("END-3");
  await lab.idle();
}
const later = "M-Enter";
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
      await lab.sees("enter queues a message");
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
      await lab.idle();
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
      await lab.sees(/Working: .* Editable /u);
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
      lab.keys("Tab", "Enter");
      await lab.sees("1 edit");
      lab.keys("Escape");
      await lab.gone("[Commands]");
      await lab.idle();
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
      await lab.idle();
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
  "a prompt queued after the same session opened again is not lost": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "OLD");
      lab.keys("/same", "Enter");
      await Bun.sleep(pause);
      await lab.idle();
      lab.keys("NEW", "Enter");
      await lab.turn(2);
      await lab.sees("REPLY-2");
      lab.keys("SECOND", later);
      await lab.sees("[2 queued]");
      await lab.review("OLD", "SECOND");
      await lab.close();
      await lab.settled();
      for (const text of ["NEW", "OLD", "SECOND"]) {
        const sent = lab.texts(lab.last.body).filter((x) => x === text);
        assert.equal(sent.length, 1, text);
      }
    },
  },
  "an edit saved in the open list survives a session change": {
    run: (lab) => changed(lab, "/later"),
  },
  "a saved edit survives a question before the session change": {
    run: (lab) => changed(lab, "/asks first", "Switch now?"),
  },
  "a saved edit survives a question from the next session": {
    run: (lab) => changed(lab, "/asks", "Welcome?"),
  },
  "an answer in the list after a reload gets one plain sentence": {
    async run(lab) {
      await called(lab);
      lab.block("reload");
      lab.keys("/again", "Enter");
      await Bun.sleep(pause);
      await lab.idle();
      lab.keys("/context", "Enter");
      await lab.sees("[All]");
      lab.keys("Tab");
      await lab.sees("[Commands]");
      lab.keys("g");
      await lab.sees(/Working: .* Editable /u);
      lab.allow("reload");
      await Bun.sleep(3 * pause);
      lab.keys("d");
      await lab.sees("Context closed: Pi changed or reloaded the session.");
      await lab.idle();
      assert.doesNotMatch(lab.terminal.screen(), /stale|Extension error/u);
    },
  },
  "a question of the list closes with one sentence": {
    async run(lab) {
      await called(lab);
      lab.keys("/later", "Enter");
      await Bun.sleep(pause);
      await lab.idle();
      lab.keys("/context", "Enter");
      await lab.sees("[All]");
      lab.keys("Tab");
      await lab.sees("[Commands]");
      lab.keys("g");
      await lab.sees(/Working: .* Editable /u);
      lab.keys("d");
      await lab.sees("[ No ]");
      await lab.sees("Context closed: its session was left.");
      await lab.idle();
      await lab.quiet("the session was left");
      const said = lab.terminal.screen().match(/Context closed|stale/gu);
      assert.deepEqual(said, ["Context closed"]);
    },
  },
  "the total after a reply that failed for good knows each edit once": {
    async run(lab) {
      await called(lab, "printf 'word %.0s' {1..3000}");
      const open = async () => {
        await lab.idle();
        lab.keys("/context", "Enter");
        await lab.sees("[All]");
      };
      await open();
      lab.keys("Tab");
      await lab.sees("[Commands]");
      lab.keys("g");
      await lab.sees(/Working: .* Editable /u);
      lab.keys("d");
      await lab.sees("[ No ]");
      lab.keys("Tab", "Enter");
      await lab.sees(/~201 −3,\d+ [^\n]*1 edit /u);
      lab.keys("Escape");
      await lab.gone("[Commands]");
      await lab.idle();
      lab.keys("GOOD", "Enter");
      (await lab.turn(4)).end({ tokens: 200 });
      await lab.sees("END-4");
      await lab.idle();
      lab.overloaded = true;
      lab.keys("FAILS", "Enter");
      await lab.turn(5);
      await lab.sees(/[Rr]etry/u);
      lab.keys("Escape");
      await open();
      // Pi counts all messages again, and knows no edit.
      await lab.sees(/~4,\d+ −3,\d+ [^\n]*1 edit /u);
      lab.keys("u");
      await lab.sees("[ No ]");
      lab.keys("Tab", "Enter");
      await lab.sees(/~4,\d+ \/ [^\n]*0 edits/u);
      lab.keys("Escape");
      await lab.gone("[All]");
      await lab.idle();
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
      await lab.idle();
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
