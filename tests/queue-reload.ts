// A reload starts the bundled extension afresh in the same session, while the
// client still holds prompts. The rules of queue-rule.ts must not notice.
import { pause } from "./queue-lab.ts";
import type { Lab } from "./queue-lab.ts";
import { isRefused, prepare } from "./queue-rule.ts";
import type { Scene } from "./queue-scenes.ts";
import { required } from "./required.ts";

const later = "M-Enter";
const wait = "wait for your next prompt";

// During a run one prompt is on its way back and Pi has none, so only the hold
// can count it.
async function check(lab: Lab, id: string, ...rest: Array<string>) {
  await lab.turn(5);
  await Bun.sleep(pause);
  await isRefused(lab, id);
  lab.allow("input");
  lab.mute = false;
  // The run may end before Pi accepts the last one, which then starts another.
  // For a moment nothing waits and nothing runs.
  lab.run();
  const last = required(rest.at(-1));
  await lab.until(() => lab.texts(lab.last.body).includes(last), last);
  await lab.settled();
  lab.got(["START", "EDIT", ...rest]);
}
// The list is open and the reply has ended. A reload waits for its gate.
async function finished(lab: Lab) {
  const id = await prepare(lab);
  lab.block("reload");
  lab.keys("/again", "Enter");
  await Bun.sleep(pause);
  await lab.queue(later, "FIRST", "SECOND");
  await lab.review("FIRST", "SECOND");
  lab.last.end();
  await lab.sees("agent finished");
  return id;
}
async function reload(lab: Lab) {
  lab.allow("reload");
  await Bun.sleep(3 * pause);
}
const stopped = (command: string): Scene => ({
  async run(lab) {
    const id = await prepare(lab);
    await lab.queue(later, "FIRST", "SECOND");
    await lab.review("FIRST", "SECOND");
    lab.keys("C-c");
    await lab.sees("Esc done, waits for your next prompt");
    await lab.close();
    await lab.sees(`[2 queued here] · ${wait}`);
    lab.keys(command, "Enter");
    await Bun.sleep(3 * pause);
    await lab.sees(`[2 queued here] · ${wait}`);
    lab.block("input", "FIRST");
    lab.keys("NEXT", "Enter");
    await check(lab, id, "NEXT", "FIRST", "SECOND");
  },
});
export const reloading: Record<string, Scene> = {
  "a reload with the list open": {
    async run(lab) {
      const id = await finished(lab);
      await reload(lab);
      await lab.sees("Queue paused");
      lab.block("input", "SECOND");
      await lab.close();
      await check(lab, id, "FIRST", "SECOND");
    },
  },
  "a reload while prompts wait here after a Stop": stopped("/again"),
  "the same session opened again after a Stop": stopped("/same"),
  "a reload while a prompt is on its way back": {
    async run(lab) {
      const id = await finished(lab);
      lab.block("input", "FIRST");
      await lab.close();
      await Bun.sleep(pause);
      await reload(lab);
      lab.block("input", "SECOND");
      await check(lab, id, "FIRST", "SECOND");
    },
  },
  "a list asked for during a reload": {
    async run(lab) {
      const id = await prepare(lab);
      await lab.queue(later, "FIRST", "SECOND");
      lab.keys("Escape");
      await lab.sees(`[2 queued] · ${wait}`);
      lab.block("closing");
      lab.keys("/again", "Enter");
      await Bun.sleep(pause);
      // The old instance no longer answers, and the new one is not there yet.
      lab.keys("Up");
      await lab.sees("pi-hand could not pause context changes");
      await lab.sees("[2 queued]");
      lab.allow("closing");
      await Bun.sleep(2 * pause);
      lab.keys("Down");
      await lab.review("FIRST", "SECOND");
      await lab.close();
      lab.block("input", "FIRST");
      lab.keys("NEXT", "Enter");
      await check(lab, id, "NEXT", "FIRST", "SECOND");
    },
  },
};
