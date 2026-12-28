// Forks on real Pi: what is on the screen, in the files and in the next request.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agent } from "./packaged-workspace.ts";
import type { Lab } from "./queue-lab.ts";
import type { Scene } from "./queue-scenes.ts";
import { required } from "./required.ts";

const sessions = join(agent, "sessions");
// Each saved session by the end of its ID.
function files() {
  return new Map(
    readdirSync(sessions).flatMap((dir) =>
      readdirSync(join(sessions, dir)).map((name): [string, string] => [
        name.slice(-14, -6),
        readFileSync(join(sessions, dir, name), "utf8"),
      ]),
    ),
  );
}
const file = (id: string) => required(files().get(id));

async function ask(lab: Lab, text: string) {
  const n = lab.turns.length + 1;
  await lab.idle();
  lab.keys(text, "Enter");
  (await lab.turn(n)).end();
  await lab.sees(`END-${n}`);
  await lab.gone(/(?:Thinking|Writing|Running)…/u);
  await lab.idle();
}
async function rename(lab: Lab, name: string) {
  lab.keys(`/rename ${name}`, "Enter");
  await lab.sees("Session renamed.");
  await lab.idle();
}
// The two IDs of the newest receipt.
async function receipt(lab: Lab, from: string, to: string) {
  const mark = new RegExp(
    `Forked from ([0-9a-f]{8}) · ${from}\\n │  Now in {6}([0-9a-f]{8}) · ${to}$`,
    "mu",
  );
  const [, original, fork] = required(mark.exec(await lab.sees(mark)));
  await lab.idle();
  return [required(original), required(fork)] as const;
}
async function clone(lab: Lab, from: string, to: string) {
  lab.keys("/clone", "Enter");
  return receipt(lab, from, to);
}
async function resume(lab: Lab, filter: string, mark: RegExp) {
  lab.keys("/resume", "Enter");
  await lab.sees("Resume · type to filter");
  lab.keys(filter);
  await lab.sees(new RegExp(` ❯ ${filter}`, "u"));
  lab.keys("Enter");
  await lab.sees(mark);
  await lab.idle();
}

export const forking: Record<string, Scene> = {
  "/clone copies the whole conversation": {
    async run(lab) {
      lab.keys("/clone", "Enter");
      await lab.sees("Nothing to fork yet. Send a message first.");
      await ask(lab, "ONE");
      await rename(lab, "Valve B");
      lab.block("refuse");
      lab.keys("/clone", "Enter");
      await lab.sees("Fork cancelled.");
      await lab.idle();
      lab.allow("refuse");
      const [original, fork] = await clone(lab, "Valve B", "Valve B · fork 1");
      const before = file(original);
      await ask(lab, "TWO");
      lab.got(["ONE", "TWO"]);
      assert.equal(file(original), before);
      assert.match(file(fork), /TWO/u);
      lab.keys("/status", "Enter");
      await lab.sees(
        new RegExp(`ID +${fork}\\n Fork of +${original} · Valve B$`, "mu"),
      );
    },
  },
  "/fork before an earlier prompt": {
    async run(lab) {
      await ask(lab, "ONE");
      await lab.picture();
      await ask(lab, "TWO");
      await ask(lab, "THREE");
      await rename(lab, "Valve B");
      lab.keys("/fork", "Enter");
      await lab.sees(
        / ❯ Copy whole conversation *\n {3}Before: THREE *\n {3}Before: TWO *\n {3}Before: ONE/u,
      );
      lab.keys("Down", "Down", "Enter");
      const [original] = await receiptWithNotes(lab);
      const before = file(original);
      await lab.sees(/^› TWO$/mu);
      await lab.quiet("the prompt is not sent");
      lab.keys(" AGAIN", "Enter");
      const turn = await lab.turn(4);
      turn.end();
      await lab.sees("END-4");
      lab.got(["ONE", "TWO AGAIN"]);
      assert.doesNotMatch(JSON.stringify(turn.body), /THREE|image_url/u);
      assert.equal(file(original), before);
    },
  },
  "/fork before the first prompt": {
    async run(lab) {
      await ask(lab, "ONE");
      lab.keys("/fork", "Enter");
      await lab.sees("Before: ONE");
      lab.keys("Down", "Enter");
      await lab.sees("Stopped before this prompt.");
      await lab.sees("Not saved until you send a message.");
      await lab.idle();
      const saved = files().size;
      lab.keys(" MORE", "Enter");
      (await lab.turn(2)).end();
      await lab.sees("END-2");
      lab.got(["ONE MORE"]);
      assert.equal(files().size, saved + 1);
    },
  },
  "/status in a fork that is not saved yet": {
    async run(lab) {
      await ask(lab, "ONE");
      await rename(lab, "Valve B");
      lab.keys("/fork", "Enter");
      await lab.sees("Before: ONE");
      lab.keys("Down", "Enter");
      const [original, fork] = await receipt(
        lab,
        "Valve B",
        "Valve B · fork 1",
      );
      const row = new RegExp(
        `ID +${fork}\\n Fork of +${original} · Valve B$`,
        "mu",
      );
      lab.keys("C-c");
      await lab.sees("Ask anything");
      assert.equal(files().has(fork), false);
      lab.keys("/status", "Enter");
      await lab.sees(row);
      // It belongs to this session only, and the next one has no file either.
      lab.keys("/new", "Enter");
      await lab.gone("Fork of");
      await lab.idle();
      lab.keys("/status", "Enter");
      await lab.sees(/^ ID +[0-9a-f]{8}$/mu);
      assert.doesNotMatch(lab.terminal.screen(), /Fork of/u);
    },
  },
  "an original with a file name of its own keeps its ID": {
    async run(lab) {
      await ask(lab, "ONE");
      const [dir = ""] = readdirSync(sessions);
      const [name = ""] = readdirSync(join(sessions, dir));
      const id = "01a2bb0c-d00f-7354-8ea8-1a5f1f578503";
      writeFileSync(
        join(sessions, dir, "other.jsonl"),
        readFileSync(join(sessions, dir, name), "utf8").replace(
          /"id":"[^"]+"/u,
          `"id":"${id}"`,
        ),
      );
      await resume(lab, "1f578503", /Now in 1f578503/u);
      await rename(lab, "Custom");
      const [, fork] = await clone(lab, "Custom", "Custom · fork 1");
      lab.keys("/status", "Enter");
      await lab.sees(
        new RegExp(`ID +${fork}\\n Fork of +1f578503 · Custom$`, "mu"),
      );
    },
  },
  "a returned prompt that looks like a command is sent, not run": {
    async run(lab) {
      await ask(lab, "ONE");
      await ask(lab, "/bang Hello");
      lab.got(["ONE", "!echo Hello"]);
      lab.keys("/fork", "Enter");
      await lab.sees("Before: !echo Hello");
      lab.keys("Down", "Enter");
      await lab.sees(
        "It starts with !, so > keeps it from running as a command.",
      );
      await lab.sees(/^› > !echo Hello$/mu);
      await lab.idle();
      lab.keys("Enter");
      (await lab.turn(3)).end();
      await lab.sees("END-3");
      lab.got(["ONE", "> !echo Hello"]);
    },
  },
  "a skill prompt comes back as it was typed": {
    async run(lab) {
      await ask(lab, "ONE");
      await ask(lab, "/skill:audit check row 5");
      lab.keys("/fork", "Enter");
      await lab.sees("Before: /skill:audit check row 5");
      lab.keys("Down", "Enter");
      await lab.sees(/^› \/skill:audit check row 5$/mu);
      await lab.idle();
      lab.keys(" and 9", "Enter");
      (await lab.turn(3)).end();
      await lab.sees("END-3");
      const [, prompt] = lab.texts(lab.last.body);
      assert.match(
        required(prompt),
        /Read the whole log\.[^]*check row 5 and 9$/u,
      );
    },
  },
  "a message typed right after Enter in /resume waits for that session": {
    async run(lab) {
      await ask(lab, "ONE");
      await rename(lab, "Valve B");
      const [original, fork] = await clone(lab, "Valve B", "Valve B · fork 1");
      await ask(lab, "TWO");
      const next = async (id: string, text: string, before: Array<string>) => {
        const turns = lab.turns.length;
        lab.keys("/resume", "Enter");
        await lab.sees("Resume · type to filter");
        lab.keys(id);
        await lab.sees(` ❯ ${id}`);
        lab.terminal.write(`\r${text}\r`);
        await lab.sees(`Now in ${id}`);
        await lab.sees(new RegExp(`^› ${text}$`, "mu"));
        await lab.idle();
        await lab.quiet("typed before the session was open");
        lab.keys("Enter");
        (await lab.turn(turns + 1)).end();
        await lab.sees(`END-${turns + 1}`);
        await lab.idle();
        lab.got([...before, text]);
      };
      await next(original, "MAIN", ["ONE"]);
      await next(fork, "DEEP", ["ONE", "TWO"]);
      await next(original, "AGAIN", ["ONE", "MAIN"]);
    },
  },
  "a filter typed before /resume has its list is never sent": {
    async run(lab) {
      lab.terminal.write("/resume\rGreen\r");
      await lab.sees("No other saved sessions in this project.");
      await lab.sees(/^› Green$/mu);
      await lab.quiet("there is no list to filter");
      lab.keys("Enter", "Escape");
      await lab.gone("No other saved sessions");
      await ask(lab, "ONE");
      await rename(lab, "Green");
      const [original, fork] = await clone(lab, "Green", "Green · fork 1");
      await ask(lab, "TWO");
      for (const id of [original, fork]) {
        const turns = lab.turns.length;
        lab.terminal.write(`/resume\r${id}\r`);
        await lab.sees(` ❯ ${id}`);
        await lab.quiet("it is a filter");
        assert.equal(lab.turns.length, turns);
        lab.keys("Enter");
        await lab.sees(`Now in ${id}`);
        await lab.idle();
      }
      await ask(lab, "THREE");
      lab.got(["ONE", "TWO", "THREE"]);
    },
  },
  "a fork of a fork, and /resume to each": {
    async run(lab) {
      await ask(lab, "ONE");
      await rename(lab, "Valve B");
      const [original, first] = await clone(lab, "Valve B", "Valve B · fork 1");
      await ask(lab, "TWO");
      const [parent, second] = await clone(
        lab,
        "Valve B · fork 1",
        "Valve B · fork 2",
      );
      assert.equal(parent, first);
      lab.keys("/resume", "Enter");
      await lab.sees(
        new RegExp(
          [
            ` {3}${original}  Valve B .*`,
            ` ❯ ${first}  └ Valve B · fork 1 .* · fork of ${original}`,
            ` {3}${second}  └ Valve B · fork 2 .* · fork of ${first} · current`,
            ` Fork of ${original} · Valve B`,
            " Latest prompt: TWO",
          ].join(String.raw` *\n`),
          "u",
        ),
      );
      lab.keys("Down");
      await lab.sees("No new prompts since the fork");
      lab.keys("Enter");
      await lab.gone("Resume · type to filter");
      await resume(
        lab,
        original,
        new RegExp(`Now in ${original} · Valve B$`, "mu"),
      );
      await ask(lab, "MAIN");
      lab.got(["ONE", "MAIN"]);
      const now = `Now in ${second} · Valve B · fork 2 · fork of ${first}`;
      await resume(lab, second, new RegExp(`${now}$`, "mu"));
      await ask(lab, "DEEP");
      lab.got(["ONE", "TWO", "DEEP"]);
      assert.doesNotMatch(file(original), /TWO|DEEP/u);
    },
  },
  "the model may retitle a fork only where it named the original": {
    async run(lab) {
      const propose = async (text: string, title: string) => {
        const n = lab.turns.length + 1;
        await lab.idle();
        lab.keys(text, "Enter");
        (await lab.turn(n)).end({ tool: "true", title });
        (await lab.turn(n + 1)).end();
        await lab.sees(`END-${n + 1}`);
        await lab.gone(/(?:Thinking|Writing|Running)…/u);
        await lab.idle();
      };
      await propose("ONE", "Model name");
      const [, first] = await clone(lab, "Model name", "Model name · fork 1");
      await propose("TWO", "Better name");
      await clone(lab, "Better name", "Better name · fork 1");
      assert.match(file(first), /Better name/u);
      await rename(lab, "Mine");
      const [, last] = await clone(lab, "Mine", "Mine · fork 1");
      await propose("THREE", "Not wanted");
      await clone(lab, "Mine · fork 1", "Mine · fork 2");
      assert.doesNotMatch(file(last), /"name":"Not wanted"/u);
    },
  },
};
async function receiptWithNotes(lab: Lab) {
  const ids = await receipt(lab, "Valve B", "Valve B · fork 1");
  await lab.sees(
    "Stopped before this prompt. Its text is back in the editor, pictures are not.",
  );
  return ids;
}
