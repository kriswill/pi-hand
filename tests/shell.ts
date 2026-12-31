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
const terminal = terminalDriver(home, {
  HOME: home,
  PI_CODING_AGENT_DIR: agent,
  PI_HAND_TEST_BIN: required(pi),
  PI_OFFLINE: "1",
  SHELL: required(Bun.which("bash")),
  PATH: process.env.PATH,
  LANG: "C.UTF-8",
  CLIENT: process.env.TEST_LAUNCHER ?? join(import.meta.dir, "..", "pi-hand"),
});
const { waitFor } = terminal;
const launch =
  '"$CLIENT" --no-mcp --provider localtest --model fixture --session "$HOME/session.jsonl"; echo CLIENT_STOPPED; exec bash --norc';
function enter(text: string) {
  terminal.write(text);
  terminal.keys("Enter");
}
try {
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(home, "public.txt"), "VISIBLE_MARKER\n");
  await writeFile(join(home, "local.txt"), "PRIVATE_MARKER\n");
  fixture.reply = "LOOPBACK_ANSWER";
  terminal.start(launch);
  await terminal.ready();
  terminal.write("!");
  const shared = await waitFor(
    "! shell · shared with your next message · !! runs without sharing",
  );
  assert.match(shared, /fixture · off.*! shell.*context/);
  terminal.write("!");
  await waitFor("!! shell · not sent to the model");
  terminal.keys("BSpace");
  await waitFor("! shell · shared with your next message");
  terminal.keys("BSpace");
  const normal = await waitFor("? for shortcuts");
  assert.match(normal, /› +Ask anything/);
  assert.doesNotMatch(normal, /! shell/);
  assert.equal(requests.length, 0);
  enter("!!sleep 20");
  await waitFor("Running Bash");
  terminal.keys("/");
  await waitFor("1 of ");
  terminal.keys("Escape");
  await waitFor("Running Bash");
  terminal.keys("BSpace");
  terminal.write("DRAFT_STAYS");
  terminal.keys("Escape");
  await waitFor("Cancelled");
  await waitFor("DRAFT_STAYS");
  terminal.keys("C-c");
  enter("!bash: exit 7");
  const notice = "The model will see this output with your next message";
  const failed = await waitFor(notice);
  assert.match(failed, /├─ ! bash: exit 7 +⧉\s+│ +exit 7/);
  assert.equal(requests.length, 0);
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
  enter("NEXT_USER_MESSAGE");
  await waitFor("LOOPBACK_ANSWER");
  const wire = JSON.stringify(required(requests[0]).messages);
  assert.match(wire, /Command exited with code 7/);
  assert.match(wire, /NEXT_USER_MESSAGE/);
  assert.ok(!wire.includes(notice));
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
  terminal.start(launch);
  const replay = await waitFor("PRIVATE_MARKER");
  assert.ok(!replay.includes(notice));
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
    terminal.close();
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
