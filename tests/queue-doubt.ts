// What the client may not touch: prompts that belong to another session, a name
// that someone else owns, and rows of which nobody can tell whose they are.
import assert from "node:assert/strict";
import { join } from "node:path";
import { keys, pause, prompts } from "./queue-lab.ts";
import type { Lab } from "./queue-lab.ts";
import { agent, write } from "./packaged-workspace.ts";
import { applied, exclude, prepare } from "./queue-rule.ts";
import type { Scene } from "./queue-scenes.ts";
import { required } from "./required.ts";

const later = "M-Enter";
const wait = "wait for your next prompt";

// Open the list if the client allows it, then close it again.
async function look(lab: Lab) {
  lab.keys("Up");
  await Bun.sleep(3 * pause);
  const screen = lab.terminal.screen();
  if (/Queue (?:paused|held)/u.test(screen)) {
    await lab.close();
  }
  return screen;
}

// An extension opens a new session by itself, while two prompts wait.
const another = (where: "here" | "in Pi"): Scene => ({
  async run(lab) {
    await lab.begin();
    await lab.queue(later, "FIRST", "SECOND");
    if (where === "here") {
      await lab.review("FIRST", "SECOND");
      lab.keys("C-c");
      await lab.sees("Esc done, waits");
      await lab.close();
      await lab.sees(`[2 queued here] · ${wait}`);
    } else {
      lab.keys("Escape");
      await lab.sees(`[2 queued] · ${wait}`);
    }
    lab.keys("/later", "Enter");
    await Bun.sleep(1000 + 3 * pause);
    // The user may still try to take back what waited in the old one.
    if (where === "in Pi") {
      await look(lab);
      // With none waiting, Up brought the last command back.
      lab.keys(...Array.from("/later", () => keys.del));
    }
    lab.run();
    lab.keys("NEXT", "Enter");
    await lab.turn(2);
    await lab.settled();
    lab.got(["NEXT"]);
    assert.equal(lab.turns.length, 2, "one request each");
    // They are drafts of the session that they were written in.
    lab.keys("/recover parked", "Enter");
    await lab.sees(/›[^\n]* FIRST/u);
    lab.keys("C-c");
  },
});
const starts = (lab: Lab, text: string) =>
  prompts(lab.last.body).filter((prompt) => prompt.text.startsWith(text));
// Every picture that the model got with these prompts, once each. A later
// request replaces older ones with a note.
const pictures = (lab: Lab, text: string) =>
  new Set(
    lab.turns.flatMap(({ body }) =>
      prompts(body)
        .filter((prompt) => prompt.text.startsWith(text))
        .flatMap((prompt) => prompt.pictures),
    ),
  );
// One SAME is announced while an equal one steers. Pi resizes every picture.
async function equals(lab: Lab, first: number) {
  await lab.begin();
  for (let n = 0; n < first; n++) {
    await lab.picture(3000);
    await lab.queue(later, "SAME");
  }
  lab.block("gap");
  lab.last.end();
  await lab.sees("END-1");
  await Bun.sleep(pause);
  await lab.picture(3000);
  await lab.queue("Enter", "SAME", "TAIL");
  lab.allow("gap");
  await lab.sees("REPLY-2");
  await Bun.sleep(pause);
  const screen = await look(lab);
  await lab.settled();
  assert.equal(starts(lab, "SAME").length, first + 1);
  assert.equal(starts(lab, "TAIL").length, 1);
  assert.equal(pictures(lab, "SAME").size, first + 1, "each picture once");
  assert.ok(screen.includes("Queue unchanged · two equal prompts wait"));
}
// Pi takes two follow-ups at once, before it announces a third prompt that
// steers. Every picture must arrive once, with its own text.
async function mixed(
  lab: Lab,
  second: string,
  steer: (first: string) => Promise<string>,
) {
  await lab.begin();
  const small = await lab.picture();
  await lab.queue(later, "SAME");
  await lab.picture(3000);
  // As a paste, for the blank line.
  lab.terminal.write(`\u001b[200~${second}\u001b[201~`);
  await Bun.sleep(pause);
  lab.keys(later);
  await lab.sees("[2 queued]");
  lab.block("gap");
  lab.last.end();
  await lab.sees("END-1");
  await Bun.sleep(pause);
  const steered = await steer(small);
  await lab.queue("Enter", "SAME", "TAIL");
  lab.allow("gap");
  await lab.sees("REPLY-2");
  await Bun.sleep(pause);
  const screen = await look(lab);
  await lab.settled();
  // Requests repeat what went before, and drop its pictures.
  const sent = lab.turns.flatMap(({ body }, i) => {
    const before = i ? prompts(required(lab.turns[i - 1]).body).length : 0;
    return prompts(body)
      .slice(before)
      .flatMap(({ text, pictures: got }) =>
        got.map((picture) =>
          JSON.stringify([
            text.replace(/\n\n\[Image: .*$/su, ""),
            picture === small || picture === steered ? picture : "wide",
          ]),
        ),
      );
  });
  assert.deepEqual(
    sent.toSorted(),
    [
      ["SAME", small],
      ["SAME", steered],
      [second, "wide"],
    ]
      .map((shot) => JSON.stringify(shot))
      .toSorted(),
  );
  assert.equal(starts(lab, "TAIL").length, 1);
  return screen;
}
const note =
  "[Image: original 3000x8, displayed at 2000x5. Multiply coordinates by 1.50 to map to original image.]";
export const doubting: Record<string, Scene> = {
  "a prompt that contains Pi's note about another's picture": {
    async run(lab) {
      await lab.begin();
      await lab.picture(3000);
      await lab.queue(later, "SAME");
      const small = await lab.picture();
      lab.terminal.write(`\u001b[200~SAME\n\n${note}\u001b[201~`);
      await Bun.sleep(pause);
      lab.keys(later);
      await lab.sees("[2 queued]");
      await lab.queue(later, "TAIL");
      lab.last.end();
      await lab.sees("REPLY-2");
      await Bun.sleep(pause);
      assert.match(await look(lab), /Queue paused/u);
      await lab.settled();
      const sent = lab.turns.map(({ body }) => required(prompts(body).at(-1)));
      assert.deepEqual(
        sent.map(({ text }) => text),
        ["START", `SAME\n\n${note}`, `SAME\n\n${note}`, "TAIL"],
      );
      assert.equal(sent[1]?.pictures.length, 1);
      assert.notDeepEqual(sent[1]?.pictures, [small]);
      assert.deepEqual(sent[2]?.pictures, [small]);
    },
  },
  "equal prompts without pictures beside one with a picture": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "SAME");
      const small = await lab.picture();
      await lab.queue(later, "SAME");
      await lab.queue("Enter", "SAME");
      lab.last.end();
      await lab.sees("REPLY-2");
      await Bun.sleep(pause);
      assert.match(await look(lab), /Queue paused/u);
      await lab.settled();
      lab.pictured([
        ["START", []],
        ["SAME", []],
        ["SAME", []],
        ["SAME", [small]],
      ]);
    },
  },
  "a session with an unusual ID, and a dialog with our title": {
    async run(lab) {
      lab.keys("/imported", "Enter");
      await Bun.sleep(2 * pause);
      lab.keys("/mine", "Enter");
      await lab.sees("pi-hand:waiting");
      lab.keys("Kim", "Enter");
      await lab.sees("Got Kim");
      await lab.begin();
      await lab.queue(later, "FIRST", "SECOND");
      await lab.review("FIRST", "SECOND");
      await lab.close();
      await lab.settled();
      lab.got(["START", "FIRST", "SECOND"]);
    },
  },
  "doubtful prompts after the same session opens again": {
    async run(lab) {
      await lab.begin();
      lab.block("twist");
      await lab.picture();
      lab.keys("look", later);
      await lab.sees("[2 queued]");
      lab.allow("twist");
      lab.keys("Escape");
      await lab.sees(`[2 queued] · ${wait}`);
      lab.keys("/same", "Enter");
      await Bun.sleep(2 * pause);
      lab.keys("Up");
      await lab.sees("a picture may belong to either of two prompts");
      lab.keys("/new", "Enter");
      await lab.sees("Drafts held in memory");
      lab.keys("/recover parked", "Enter");
      await lab.sees(/›[^\n]*look/u);
      await lab.sees("picture-1.png");
      lab.keys("C-c");
    },
  },
  "one picture in both lanes beside a resized one": {
    settings: { followUpMode: "all" },
    async run(lab) {
      const screen = await mixed(lab, "SAME", async (first) => {
        lab.keys("/image picture-1.png", "Enter");
        await lab.sees("picture-1.png");
        return first;
      });
      assert.ok(screen.includes("Queue unchanged · two equal prompts wait"));
    },
  },
  "a prompt whose first lines are another prompt": {
    settings: { followUpMode: "all" },
    async run(lab) {
      const screen = await mixed(lab, "SAME\n\nMORE", () => lab.picture());
      // Nothing is in doubt here.
      assert.match(screen, /Queue paused/u);
    },
  },
  "different prompts with pictures of every size still open": {
    async run(lab) {
      await lab.begin();
      const one = await lab.picture();
      await lab.queue(later, "ONE");
      await lab.picture(3000);
      await lab.queue(later, "TWO");
      const three = await lab.picture();
      await lab.queue(later, "THREE");
      await lab.review("ONE", "TWO", "THREE");
      await lab.close();
      await lab.settled();
      const sent = lab.turns.map(({ body }) => required(prompts(body).at(-1)));
      assert.deepEqual(
        sent.map(({ text }) => text.split("\n")[0]),
        ["START", "ONE", "TWO", "THREE"],
      );
      assert.deepEqual(
        [sent[1]?.pictures, sent[2]?.pictures.length, sent[3]?.pictures],
        [[one], 1, [three]],
      );
    },
  },
  "a rewritten prompt comes back from the session it was left in": {
    async run(lab) {
      await lab.begin();
      lab.block("twist");
      await lab.picture();
      lab.keys("look", later);
      await lab.sees("[2 queued]");
      lab.allow("twist");
      lab.last.end();
      // Pi sends the hook's "look". The user's waits as LOOKED.
      await lab.turn(2);
      await lab.sees("[1 queued]");
      lab.keys("/leave", "Enter");
      await lab.sees("Drafts held in memory");
      lab.keys("/recover parked", "Enter");
      await lab.sees(/›[^\n]*look/u);
      await lab.sees("Pi may already have accepted");
      await lab.sees("picture-1.png");
      lab.keys("C-c");
    },
  },
  "doubtful prompts after a Stop, and then /new": {
    async run(lab) {
      await lab.begin();
      lab.block("twist");
      await lab.picture();
      lab.keys("look", later);
      await lab.sees("[2 queued]");
      lab.allow("twist");
      lab.keys("Escape");
      await lab.sees(`[2 queued] · ${wait}`);
      lab.keys("Up");
      await lab.sees(/two prompts · sent after your next prompt$/mu);
      lab.keys("/new", "Enter");
      await lab.sees("Drafts held in memory");
      lab.keys("/recover parked", "Enter");
      await lab.sees(/›[^\n]*look/u);
      lab.keys("C-c");
    },
  },
  "a session that an extension opens gets no prompt held here": another("here"),
  "a session that an extension opens gets no prompt left in Pi":
    another("in Pi"),
  "a second extension takes the name of the client's command": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "FIRST", "SECOND");
      lab.keys("Escape");
      await lab.sees(`[2 queued] · ${wait}`);
      lab.block("reload");
      lab.keys("/again", "Enter");
      await Bun.sleep(pause);
      write(
        join(agent, "extensions/clash.ts"),
        `export default (pi) => pi.registerCommand("standalone-hand", {
          description: "Clash", handler: async () => {},
        });`,
      );
      lab.allow("reload");
      await Bun.sleep(3 * pause);
      await look(lab);
      await lab.quiet("nothing was sent");
      lab.run();
      lab.keys("NEXT", "Enter");
      await lab.turn(2);
      await lab.settled();
      lab.never("standalone-hand");
      lab.got(["START", "NEXT", "FIRST", "SECOND"]);
    },
  },
  "nobody can type a hold": {
    async run(lab) {
      const id = await prepare(lab);
      const token = "00000000-0000-4000-8000-000000000001";
      lab.keys(`/hand hold ${token}`, "Enter");
      await Bun.sleep(pause);
      const { answer } = await exclude(lab, id);
      assert.ok(answer.includes(applied), answer);
      lab.mute = false;
      await lab.settled();
    },
  },
  "a hook queues the text of a prompt with a picture": {
    async run(lab) {
      await lab.begin();
      lab.block("twist");
      const picture = await lab.picture();
      lab.keys("look", later);
      await lab.sees("[2 queued]");
      lab.allow("twist");
      await lab.queue(later, "TAIL");
      lab.last.end();
      await lab.turn(2);
      await lab.sees("REPLY-2");
      const screen = await look(lab);
      await lab.settled();
      const sent = lab.turns.map(({ body }) => required(prompts(body).at(-1)));
      assert.deepEqual(
        sent.map(({ text, pictures: got }) => [text, got]),
        [
          ["START", []],
          ["look", []],
          ["LOOKED", [picture]],
          ["TAIL", []],
        ],
      );
      assert.ok(screen.includes("Queue unchanged · a picture may belong"));
    },
  },
  "two equal prompts with resized pictures": { run: (lab) => equals(lab, 1) },
  "three equal prompts, if Pi sends all follow-ups at once": {
    settings: { followUpMode: "all" },
    run: (lab) => equals(lab, 2),
  },
};
