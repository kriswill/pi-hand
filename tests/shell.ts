// Drive stock Pi RPC through the real editor. No live provider, shell secrets or real user files.
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configure, fixture, pi, requests, server } from "./fixture.ts";
import { terminalDriver } from "./terminal-driver.ts";
import { required } from "./required.ts";
const home = await realpath(await mkdtemp(join(tmpdir(), "hand-shell-")));
const agent = join(home, "agent");
const { tmux, waitFor } = terminalDriver(join(home, "socket"), home, {
  HOME: home,
  PI_CODING_AGENT_DIR: agent,
  PI_HAND_TEST_BIN: required(pi),
  PI_OFFLINE: "1",
  SHELL: required(Bun.which("bash")),
  PATH: process.env.PATH,
  LANG: "C.UTF-8",
  CLIENT: process.env.TEST_LAUNCHER ?? join(import.meta.dir, "..", "pi-hand"),
});
const launch =
  '"$CLIENT" --no-mcp --provider localtest --model fixture --session "$HOME/session.jsonl"; echo CLIENT_STOPPED; exec bash --norc';
function enter(text: string) {
  tmux("send-keys", "-l", text);
  tmux("send-keys", "Enter");
}
try {
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(home, "public.txt"), "VISIBLE_MARKER\n");
  await writeFile(join(home, "local.txt"), "PRIVATE_MARKER\n");
  fixture.reply = "LOOPBACK_ANSWER";
  tmux("new-session", "-d", "-x", "106", "-y", "46", launch);
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  tmux("send-keys", "-l", "!");
  const shared = await waitFor(
    "! shell · the model sees the output · !! keeps it private",
  );
  assert.match(shared, /fixture · off.*! shell.*context/);
  tmux("send-keys", "-l", "!");
  await waitFor("!! shell · not sent to the model");
  tmux("send-keys", "BSpace");
  await waitFor("! shell · the model sees the output");
  tmux("send-keys", "BSpace");
  await waitFor("? for shortcuts");
  assert.equal(requests.length, 0);
  enter("!!sleep 20");
  await waitFor("Running Bash");
  tmux("send-keys", "/");
  await waitFor("1 of ");
  tmux("send-keys", "Escape");
  await waitFor("Running Bash");
  tmux("send-keys", "BSpace");
  tmux("send-keys", "-l", "DRAFT_STAYS");
  tmux("send-keys", "Escape");
  await waitFor("Cancelled");
  await waitFor("DRAFT_STAYS");
  tmux("send-keys", "C-c");
  enter("!bash: exit 7");
  await waitFor("Exit 7");
  enter("!sh: printf '%s_%s' PUBLIC SHELL");
  await waitFor("PUBLIC_SHELL");
  enter("!!sh: printf '%s_%s' PRIVATE SHELL");
  await waitFor("PRIVATE_SHELL");
  enter("!cat public.txt");
  await waitFor("VISIBLE_MARKER");
  enter("!!cat local.txt");
  await waitFor("PRIVATE_MARKER");
  if (Bun.which("zsh")) {
    enter(`!!zsh: a=(ONE TWO); printf '%s_%s' ZSH $a[2]`);
    await waitFor("ZSH_TWO");
  }
  if (Bun.which("nu")) {
    enter('!!nushell: [nu working] | str join "_"');
    await waitFor("nu_working");
  }
  assert.equal(requests.length, 0);
  enter("report");
  await waitFor("LOOPBACK_ANSWER");
  const wire = JSON.stringify(requests);
  assert.match(wire, /cat public\.txt/);
  assert.match(wire, /VISIBLE_MARKER/);
  assert.match(wire, /PUBLIC_SHELL/);
  assert.doesNotMatch(
    wire,
    /local\.txt|PRIVATE_MARKER|PRIVATE SHELL|PRIVATE_SHELL|ZSH_TWO|nu_working/,
  );
  enter("/exit");
  await waitFor("CLIENT_STOPPED");
  const saved = await readFile(join(home, "session.jsonl"), "utf8");
  assert.match(saved, /PRIVATE_MARKER/);
  assert.match(saved, /"excludeFromContext":true/);
  tmux("respawn-pane", "-k", launch);
  await waitFor("PRIVATE_MARKER");
  await waitFor("VISIBLE_MARKER");
  fixture.reply = "SECOND_ANSWER";
  enter("after resume");
  await waitFor("SECOND_ANSWER");
  await waitFor("after resume");
  enter("/exit");
  await waitFor("CLIENT_STOPPED");
  assert.ok(requests.length >= 2);
  assert.doesNotMatch(
    JSON.stringify(requests),
    /local\.txt|PRIVATE_MARKER|PRIVATE SHELL|PRIVATE_SHELL|ZSH_TWO|nu_working/,
  );
  console.log(
    "Operator Bash: normal and excluded commands, request privacy and local replay passed.",
  );
} finally {
  await server.stop(true);
  try {
    tmux("kill-server");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
