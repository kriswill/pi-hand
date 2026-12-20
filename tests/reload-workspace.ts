import { terminalDriver } from "./terminal-driver.ts";
import { required } from "./required.ts";
// Exercise real source edits only inside a disposable copy of the checkout.
import assert from "node:assert/strict";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requests } from "./fixture.ts";

const tail = () => required(required(requests.at(-1)).messages.at(-1));

const home = await realpath(await mkdtemp(join(tmpdir(), "hand-reload-")));
const cwd = join(home, "project"),
  agent = join(home, "agent"),
  socket = join(home, "socket");
const copy = join(home, "checkout"),
  modules = join(home, "dev/node_modules");
const launcher = join(modules, ".bin/pi-hand"),
  session = join(home, "my session.jsonl");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: `${home}/.local/bin:${process.env.PATH}`,
  LANG: "C.UTF-8",
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
  SHELL: required(Bun.which("bash")),
  CLIENT: launcher,
};
const {
  tmux: tm,
  screen,
  waitFor: wait,
} = terminalDriver(socket, cwd, env, 10_800);
const submit = (text: string) => tm("send-keys", text, "Enter");
// The old screen can briefly show a prior receipt with no pending notice.
// Count restored receipts, not reconnects, and inspect text and color in one frame.
let generation = 0;
async function restored(after?: string) {
  const tag = `[restart ${++generation}]`;
  let pane = "";
  for (let i = 0; i < 180; i++) {
    const frame = tm("capture-pane", "-pe");
    pane = stripTerminalSequences(frame);
    const receipt = pane.split("\n").find((line) => line.includes(tag));
    if (receipt && !pane.includes("reload pending")) {
      assert.match(
        receipt,
        / ╰─ ♻ Reloaded TypeScript · session restored in \d+\.\ds/,
      );
      assert.match(
        required(frame.split("\n").find((line) => line.includes(tag))),
        /38;2;48;220;125m♻/,
      );
      if (after) {
        const index = pane.lastIndexOf(after);
        assert.ok(index >= 0 && index < pane.indexOf(tag), pane);
      }
      return;
    }
    await Bun.sleep(60);
  }
  throw Error(`Missing fresh reload receipt ${tag}: ${pane}`);
}
export function countRestart() {
  generation++;
}
export {
  tail,
  home,
  cwd,
  agent,
  socket,
  copy,
  modules,
  launcher,
  session,
  env,
  tm,
  screen,
  wait,
  submit,
  restored,
};
