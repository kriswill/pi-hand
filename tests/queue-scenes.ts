// What a user does with waiting prompts, and what must then reach the model.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { keys, pause } from "./queue-lab.ts";
import type { Lab, Setup } from "./queue-lab.ts";

export type Scene = Setup & { run: (lab: Lab) => Promise<void> };
const later = "M-Enter";
// The fixture can simulate WSL on Linux, but the real app ignores WSL
// environment variables on macOS.
const smallFollowUp = process.platform === "darwin" ? later : keys.ctrlQ;
const wait = "wait for your next prompt";

// Cancel B out of A, B and C. The reply ends with the list open.
async function cancelMiddle(lab: Lab, key: string) {
  await lab.begin();
  await lab.queue(key, "A", "B", "C");
  await lab.review("A", "B", "C");
  lab.keys("Down");
  await lab.sees(/› ⠿ #\d \w+ {2}B/u);
  lab.keys(keys.del);
  await lab.gone(/⠿ #\d \w+ {2}B/u);
  lab.last.end();
  await lab.sees("agent finished");
  await lab.quiet("the list is open");
  await lab.close();
  await lab.settled();
  lab.got(["START", "A", "C"]);
  lab.never('"B"');
}

export const cancelling: Record<string, Scene> = {
  "follow-ups": { run: (lab) => cancelMiddle(lab, later) },
  steering: { run: (lab) => cancelMiddle(lab, "Enter") },
  "before the first token": {
    async run(lab) {
      lab.silent = true;
      await cancelMiddle(lab, later);
    },
  },
  "taken in the gap": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "GAP", "A", "B");
      lab.block("gap");
      lab.last.end();
      await lab.sees("END-1");
      await Bun.sleep(pause);
      lab.keys("Up");
      await lab.sees("Waiting for Pi to finish this step");
      await lab.quiet("Pi is still in the gap");
      lab.allow("gap");
      await lab.sees("Queue paused");
      assert.doesNotMatch(lab.terminal.screen(), /⠿ #\d \w+ {2}GAP/u);
      lab.keys(keys.del);
      await lab.gone(/⠿ #\d \w+ {2}A/u);
      await lab.close();
      await lab.settled();
      lab.got(["START", "GAP", "B"]);
    },
  },
  "taken before a slow extension lets the run start": {
    async run(lab) {
      await lab.begin();
      lab.block("ending");
      lab.block("starting");
      lab.last.end();
      await lab.sees("END-1");
      await Bun.sleep(pause);
      // Pi's loop is over, so these wait for the next run.
      await lab.queue(later, "A", "B", "C");
      lab.allow("ending");
      await Bun.sleep(pause);
      lab.keys("Up");
      await Bun.sleep(pause);
      lab.allow("starting");
      await lab.sees("Queue paused");
      // Cancel all that the list offers. None of it may reach the model.
      const { listed } = lab;
      lab.keys(...listed.map(() => keys.del));
      await lab.sees("No prompts left");
      await lab.close();
      await lab.settled();
      for (const text of listed) {
        lab.never(`"${text}"`);
      }
      assert.deepEqual(listed, ["B", "C"]);
      lab.got(["START", "A"]);
    },
  },
  "already handed off": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "A");
      lab.block("gap");
      lab.last.end();
      await lab.sees("END-1");
      await Bun.sleep(pause);
      lab.keys("Up");
      await lab.sees("Waiting for Pi");
      lab.allow("gap");
      await lab.sees("Nothing left to review · already sent");
      lab.keys("Up", "Up");
      await lab.sees("Write to the model");
      await lab.settled();
      lab.got(["START", "A"]);
    },
  },
};

export const editing: Record<string, Scene> = {
  "reorder, undo a cancel and edit": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "A", "B", "C");
      await lab.review("A", "B", "C");
      lab.keys("Down", "Down", keys.altUp, keys.altUp);
      await lab.sees(/C[^]*⠿[^\n]*A[^]*⠿[^\n]*B/u);
      lab.keys("Down", keys.del);
      await lab.gone(/⠿ #\d \w+ {2}A/u);
      lab.keys(keys.ctrlZ);
      await lab.sees(/⠿ #\d \w+ {2}A/u);
      lab.keys("Down", "Down", "Enter");
      await lab.sees("Editing");
      lab.keys(" edited", "Enter");
      await lab.sees(/⠿ #\d \w+ {2}B edited/u);
      await lab.close();
      await lab.settled();
      lab.got(["START", "C", "A", "B edited"]);
    },
  },
  "reorder by dragging": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "first", "second", "third");
      await lab.review("first", "second", "third");
      lab.drag("third", "first");
      await lab.sees(/⠿[^\n]*third[^]*⠿[^\n]*first[^]*⠿[^\n]*second/u);
      await lab.close();
      await lab.settled();
      lab.got(["START", "third", "first", "second"]);
    },
  },
  "one prompt comes back intact": {
    async run(lab) {
      await lab.begin();
      const pictures = [await lab.picture(), await lab.picture()];
      lab.keys("line one", "\n", "\n", "line three  ", later);
      await lab.sees("[1 queued]");
      lab.keys("Up");
      await lab.sees("line three");
      await lab.sees("picture-2.png");
      await lab.gone("queued]");
      lab.last.end();
      await lab.sees("END-1");
      await lab.quiet("the prompt is back in the composer");
      lab.keys(later);
      await lab.turn(2);
      await lab.settled();
      lab.pictured([
        ["START", []],
        ["line one\n\nline three  ", pictures],
      ]);
    },
  },
  "pictures survive a cancelled neighbour and a new order": {
    async run(lab) {
      await lab.begin();
      const one = await lab.picture();
      await lab.queue(later, "one", "none");
      const three = await lab.picture();
      const four = await lab.picture();
      await lab.queue(later, "both");
      await lab.review("one", "none", "both");
      lab.keys("Down", keys.del);
      await lab.gone(/⠿ #\d [^\n]*none/u);
      lab.keys(keys.altUp);
      await lab.sees(/⠿[^\n]*both[^]*⠿[^\n]*one/u);
      await lab.close();
      await lab.settled();
      lab.pictured([
        ["START", []],
        ["both", [three, four]],
        ["one", [one]],
      ]);
    },
  },
  "template, equal prompts and an extension's prompt": {
    async run(lab) {
      await lab.begin();
      const one = await lab.picture();
      await lab.queue(later, "same");
      const two = await lab.picture();
      await lab.queue(later, "same", "/review now");
      lab.keys("/elsewhere", "Enter");
      await lab.sees("[4 queued]");
      await lab.review("same", "/review now", "From elsewhere");
      await lab.sees("(extension)");
      // The second "same" first.
      lab.keys("Down", keys.altUp);
      await lab.sees(/#2 [^\n]*same[^]*#1 [^\n]*same/u);
      await lab.close();
      await lab.settled();
      lab.pictured([
        ["START", []],
        ["same", [two]],
        ["same", [one]],
        ["Read every changed file. now", []],
        ["From elsewhere", []],
      ]);
    },
  },
};

// Every request's prompts, with a tool call under way as they are queued.
async function duringTool(lab: Lab, open: boolean) {
  const first = lab.turns.length;
  const base = first ? ["START", "STEER", "LATER"] : [];
  lab.keys("START", "Enter");
  const turn = await lab.turn(first + 1);
  const go = `go-${first}`;
  turn.end({ tool: `while [ ! -e ${go} ]; do sleep 0.05; done` });
  await lab.sees("Running…");
  await lab.queue(later, "LATER");
  await lab.queue("Enter", "STEER");
  if (open) {
    await lab.review("STEER", "LATER");
    await lab.close();
    await lab.sees("[2 queued] ↑ review");
  }
  await lab.quiet("the tool is running");
  writeFileSync(join(lab.dir, go), "");
  const steered = await lab.turn(first + 2);
  await lab.sees("[1 queued]");
  await lab.quiet("a follow-up waits for the end");
  steered.end();
  (await lab.turn(first + 3)).end();
  await lab.sees("Ask anything");
  const got = lab.turns.slice(first).map(({ body }) => lab.texts(body));
  assert.deepEqual(got, [
    [...base, "START"],
    [...base, "START", "STEER"],
    [...base, "START", "STEER", "LATER"],
  ]);
  return got.map((texts) => texts.slice(base.length));
}

export const running: Record<string, Scene> = {
  "steering and follow-ups keep their moment": {
    async run(lab) {
      const untouched = await duringTool(lab, false);
      assert.deepEqual(await duringTool(lab, true), untouched);
    },
  },
  "Stop with the list open": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "A", "B");
      await lab.review("A", "B");
      await lab.sees("Esc done, resumes");
      lab.keys("C-c");
      await lab.sees("Esc done, waits for your next prompt");
      await lab.close();
      await lab.sees(`[2 queued here] · ${wait}`);
      await lab.quiet("after Stop");
      lab.run();
      lab.keys("NEXT", "Enter");
      await lab.settled();
      lab.got(["START", "NEXT", "A", "B"]);
    },
  },
  "Stop, then open the list": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "A", "B", "C");
      lab.keys("Escape");
      await lab.sees(`[3 queued] · ${wait}`);
      await lab.quiet("after Stop");
      await lab.review("A", "B", "C");
      await lab.sees("Esc done, waits for your next prompt");
      lab.keys("Down", keys.del);
      await lab.gone(/⠿ #\d \w+ {2}B/u);
      await lab.close();
      await lab.sees(`[2 queued here] · ${wait}`);
      await lab.quiet("the list was opened while Pi was idle");
      lab.run();
      lab.keys("NEXT", "Enter");
      await lab.settled();
      lab.got(["START", "NEXT", "A", "C"]);
    },
  },
};

const full = 95_000;
export const holding: Record<string, Scene> = {
  "compaction when the list closes": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "A", "B");
      await lab.review("A", "B");
      lab.last.end({ tokens: full });
      const summary = await lab.turn(2);
      assert.ok(summary.summary, "Pi asks for a summary");
      await lab.close();
      await lab.sees("[2 queued here] · held · Pi is compacting");
      await lab.quiet("Pi is compacting");
      summary.end();
      (await lab.turn(3)).end();
      (await lab.turn(4)).end();
      await lab.settled();
      lab.after(2, ["A", "B"]);
    },
  },
  "compaction when the list opens": {
    async run(lab) {
      await lab.begin();
      lab.last.end({ tokens: full });
      const summary = await lab.turn(2);
      assert.ok(summary.summary, "Pi asks for a summary");
      await lab.queue(later, "A", "B", "C");
      await lab.review("A", "B", "C");
      lab.keys("Down", keys.del);
      await lab.gone(/⠿ #\d \w+ {2}B/u);
      summary.end();
      await lab.quiet("the list is open");
      await lab.close();
      await lab.settled();
      lab.after(2, ["A", "C"]);
      lab.never('"B"');
    },
  },
  "Pi refuses, and prompts typed meanwhile": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "A", "B");
      await lab.review("A", "B");
      lab.last.end();
      await lab.sees("agent finished");
      lab.block("locked");
      await Bun.sleep(pause);
      await lab.close();
      await lab.sees(/\[2 queued here\] · held · No API key/u);
      await lab.quiet("Pi refused");
      lab.allow("locked");
      await Bun.sleep(pause);
      // In one burst, while A is on its way.
      lab.keys("C", later, "D", later);
      await lab.turn(2);
      await lab.settled();
      lab.got(["START", "A", "B", "C", "D"]);
    },
  },
  "a refused list opened again while Pi is idle": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "A", "B");
      await lab.review("A", "B");
      lab.last.end();
      await lab.sees("agent finished");
      lab.block("locked");
      await Bun.sleep(pause);
      await lab.close();
      await lab.sees(/held · No API key/u);
      lab.allow("locked");
      await Bun.sleep(pause);
      await lab.review("A", "B");
      await lab.sees("Esc done, waits for your next prompt");
      await lab.close();
      await lab.sees(`[2 queued here] · ${wait}`);
      await lab.quiet("the list was opened while Pi was idle");
      lab.run();
      lab.keys("NEXT", "Enter");
      await lab.settled();
      lab.got(["START", "NEXT", "A", "B"]);
    },
  },
  "a draft typed while waiting for Pi": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "GAP", "A", "B");
      lab.block("gap");
      lab.last.end();
      await lab.sees("END-1");
      await Bun.sleep(pause);
      lab.keys("Up");
      await lab.sees("Waiting for Pi");
      const picture = await lab.picture();
      lab.keys("first ");
      await lab.sees(/›[^\n]* first/u);
      lab.allow("gap");
      await lab.sees("Queue unchanged · open it again when ready");
      lab.keys("half");
      await lab.sees(/›[^\n]* first half/u);
      await lab.settled();
      lab.got(["START", "GAP", "A", "B"]);
      lab.keys("Enter");
      await lab.until(() => lab.turns.length === 5, "the draft");
      lab.pictured([
        ["START", []],
        ["GAP", []],
        ["A", []],
        ["B", []],
        ["first half", [picture]],
      ]);
    },
  },
  "/new, /fork, /resume and /quit keep held prompts": {
    async run(lab) {
      await lab.begin();
      await lab.queue(later, "A", "B");
      await lab.review("A", "B");
      lab.keys("C-c");
      await lab.close();
      await lab.sees(`[2 queued here] · ${wait}`);
      const refused = "Before switching: resolve queued here first.";
      for (const [command, note] of [
        ["/new", refused],
        ["/fork", `${refused} · ×2`],
        ["/resume", "resolve queued here first"],
      ] as const) {
        lab.keys(command, "Enter");
        await lab.sees(note);
      }
      lab.keys("/quit", "Enter");
      await lab.sees("remove or withdraw waiting prompts first");
      await lab.sees("[2 queued here]");
      await lab.quiet("nothing was sent");
      lab.run();
      lab.keys("NEXT", "Enter");
      await lab.settled();
      lab.got(["START", "NEXT", "A", "B"]);
    },
  },
  "an extension replaces the session": {
    async run(lab) {
      await lab.begin();
      const picture = await lab.picture();
      await lab.queue(later, "A", "B");
      await lab.review("A", "B");
      lab.keys("C-c");
      await lab.close();
      await lab.sees(wait);
      lab.run();
      lab.keys("/leave", "Enter");
      await lab.sees("Drafts held in memory");
      await lab.gone("queued here]");
      await lab.quiet("held prompts belong to the old session");
      lab.keys("/recover parked", "Enter");
      await lab.sees(/›[^\n]* A$/mu);
      lab.keys("Enter");
      await lab.turn(2);
      await lab.sees("END-2");
      lab.pictured([["A", [picture]]], 1);
      lab.keys("/recover parked", "Enter");
      await lab.sees(/›[^\n]* B$/mu);
      lab.keys("Enter");
      await lab.turn(3);
      await lab.settled();
      lab.got(["A", "B"]);
    },
  },
  "follow-up keys in a small terminal": {
    size: [56, 14],
    env: { WSL_DISTRO_NAME: "test" },
    async run(lab) {
      await lab.begin();
      await lab.queue(smallFollowUp, "SOLO");
      lab.keys("Up");
      await lab.sees("› SOLO");
      // WSL's undo floor stops at the prompt that came back. macOS has
      // ordinary undo history. Ctrl+Z is not undo on either platform.
      if (smallFollowUp === keys.ctrlQ) {
        lab.keys("C-_", "C-_");
      }
      lab.keys(keys.ctrlZ);
      await lab.sees("› SOLO");
      lab.keys(smallFollowUp);
      await lab.sees("[1 queued]");
      await lab.queue(smallFollowUp, "A", "B");
      await lab.review("SOLO", "A", "B");
      lab.keys("Down", keys.del);
      await lab.gone(/⠿ #\d \w+ {2}A/u);
      await lab.close();
      await lab.settled();
      lab.got(["START", "SOLO", "B"]);
    },
  },
};
