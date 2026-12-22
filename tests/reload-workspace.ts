import { terminalDriver } from "./terminal-driver.ts";
import { required } from "./required.ts";
// Exercise real source edits only inside a disposable copy of the checkout.
import assert from "node:assert/strict";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requests } from "./fixture.ts";

const tail = () => required(required(requests.at(-1)).messages.at(-1));

const home = await realpath(await mkdtemp(join(tmpdir(), "hand-reload-")));
const cwd = join(home, "project"),
  agent = join(home, "agent");
const session = join(home, "my session.jsonl");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  LANG: "C.UTF-8",
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
  SHELL: required(Bun.which("bash")),
};
const terminal = terminalDriver(cwd, env, 10_800);
const { screen, waitFor: wait } = terminal;
const submit = (text: string) => terminal.keys(text, "Enter");
// The old screen can briefly show a prior receipt with no pending notice.
// Count restored receipts, not reconnects, and inspect text and color in one frame.
let generation = 0;
async function restored(after?: string) {
  const tag = `[restart ${++generation}]`;
  const pane = await terminal.until(
    (text) => text.includes(tag) && !text.includes("reload pending"),
    tag,
  );
  const receipt = required(pane.split("\n").find((line) => line.includes(tag)));
  assert.match(receipt, / ╰─ ♻️ Session restored in \d+\.\ds/);
  assert.ok(terminal.view.hasColor([48, 220, 125], "♻️", tag));
  if (after) {
    const index = pane.lastIndexOf(after);
    assert.ok(index >= 0 && index < pane.indexOf(tag), pane);
  }
}
export function countRestart() {
  generation++;
}
export {
  tail,
  home,
  cwd,
  agent,
  cwd as copy,
  session,
  env,
  terminal,
  screen,
  wait,
  submit,
  restored,
};
