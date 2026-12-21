import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { configure, fixture, requests, server } from "./fixture.ts";
import {
  agent,
  home,
  cwd,
  launch,
  terminal,
  keys,
  waitFor,
  click,
  restart,
} from "./client-workspace.ts";
import { required } from "./required.ts";
try {
  await mkdir(cwd);
  await mkdir(agent, { recursive: true });
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  restart(`${launch} --no-extensions`);
  await terminal.ready();
  fixture.sequence = [
    { text: "Pick a layout", choices: ["Stacked", "Split"] },
    { text: "What else?" },
    { text: "Skip this question?" },
  ].map((prompt) => ({
    command: `pi-hand:ask ${JSON.stringify(prompt)}`,
    description: "Clarify layout",
  }));
  fixture.parallelCall = {
    command: 'pi-hand:ask {"text":"Parallel question?"}',
    description: "Parallel clarification",
  };
  fixture.repeat = 3;
  fixture.reply = "Done asking";
  keys("design a layout", "Enter", "DRAFT_STAYS_HERE");
  const question = await waitFor("Pick a layout");
  assert.match(
    question,
    /Model question[\s\S]*› 1. Stacked[\s\S]*Enter sends to model[\s\S]*fixture · off[\s\S]*context/,
  );
  assert.doesNotMatch(question, /DRAFT_STAYS_HERE/);
  await click("2. Split");
  await waitFor("› 2. Split");
  keys("Enter");
  await waitFor("What else?");
  keys("Keep my colors", "Enter");
  await waitFor("Skip this question?");
  keys("DO_NOT_SEND", "Escape");
  const done = await waitFor("Done asking");
  assert.match(done, /├─ Pick a layout\n │ {2}You: Split/);
  assert.match(done, /├─ What else\?\n │ {2}You: Keep my colors/);
  assert.doesNotMatch(done, /Ran 3 shell commands/);
  await waitFor("DRAFT_STAYS_HERE");
  const instructions = JSON.stringify(required(requests[0]).messages[0]);
  assert.match(instructions, /pi-hand:ask/);
  assert.doesNotMatch(instructions, /pi-hand:drive|pi-hand:reload/);
  assert.match(
    JSON.stringify(required(requests[1]).messages.slice(-2)),
    /Question not shown/,
  );
  for (const [i, expected] of [
    "User answer: Split",
    "User answer: Keep my colors",
    "Question skipped.",
  ].entries()) {
    assert.ok(
      JSON.stringify(required(requests[i + 1]).messages.slice(-2)).includes(
        expected,
      ),
      expected,
    );
  }
  assert.doesNotMatch(JSON.stringify(requests), /DO_NOT_SEND|DRAFT_STAYS_HERE/);
  keys("C-c", "C-d");
  await waitFor("EXIT=0");
  console.log(
    "Standalone questions: choice, free text, skip and draft preservation passed.",
  );
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
