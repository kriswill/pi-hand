import { terminalDriver } from "./terminal-driver.ts";
import { required } from "./required.ts";
// Drive the actual standalone executable and Pi through an isolated tmux server.
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { pi, requests } from "./fixture.ts";

const present = () =>
  required(requests.at(-1)).messages.filter(
    (m) => m.role === "tool" && /^(ALPHA|BETA)/.test(m.content),
  ).length;

const home = await realpath(await mkdtemp(join(tmpdir(), "hand-client-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
const socket = join(home, "tmux");
const client =
  process.env.TEST_LAUNCHER ?? join(import.meta.dir, "..", "pi-hand");
const env = {
  CLIENT: client,
  HOME: home,
  TMPDIR: home,
  PATH: dirname(required(pi)) + delimiter + process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  // --demo reloads fixture.ts, which skips node_modules/.bin during host discovery.
  PI_HAND_TEST_BIN: required(pi),
  PI_OFFLINE: "1",
  LANG: "C.UTF-8",
  SHELL: required(Bun.which("bash")),
};
const { tmux, waitFor, flat } = terminalDriver(socket, cwd, env);
function restart(command: string) {
  tmux(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${command}; echo EXIT=$?; exec bash --norc`,
  );
}
function paste(text: string) {
  tmux("set-buffer", "--", text);
  tmux("paste-buffer", "-p", "-d");
}
const keys = (...args: Array<string>) => tmux("send-keys", ...args);
async function click(text: string) {
  const pane = await waitFor(text);
  const row = pane.split("\n").findIndex((line) => line.includes(text)) + 1;
  tmux("send-keys", "-l", `\u001b[<0;10;${row}M\u001b[<0;10;${row}m`);
}
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const launch =
  '"$CLIENT" --hand-feedback --provider localtest --model fixture --no-mcp --session "$HOME/test.jsonl"';
export {
  present,
  home,
  cwd,
  agent,
  socket,
  client,
  env,
  tmux,
  waitFor,
  flat,
  restart,
  paste,
  keys,
  click,
  png,
  launch,
};
