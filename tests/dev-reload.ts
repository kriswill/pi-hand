import { messageText } from "./fixture.ts";
import { required } from "./required.ts";
// Exercise real source edits only inside a disposable copy of the checkout.
import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { continuation } from "../tui/dev-handoff.ts";
import { configure, fixture, requests, server } from "./fixture.ts";

import {
  countRestart,
  tail,
  home,
  cwd,
  agent,
  copy,
  session,
  terminal,
  screen,
  wait,
  submit,
  restored,
} from "./reload-workspace.ts";
try {
  const { header, id, cmd } = await import("./reload-start.ts");
  // A checkpoint is process-local. No restart until the operator discards it.
  submit("/checkpoint sample.txt");
  await wait("Checkpoint saved");
  submit("/reload");
  await wait("Manual reload");
  await Bun.sleep(700);
  assert.ok(screen().includes("reload pending · resolve checkpoint"));
  submit("/discard");
  await restored();
  // An edit while a request is live must never abort or resend the request.
  fixture.bashCall = undefined;
  fixture.reply = "FINISHED AFTER EDIT";
  let release!: () => void;
  fixture.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  submit("wait for edit");
  for (let i = 0; i < 100 && requests.length < 4; i++) {
    await Bun.sleep(30);
  }
  assert.equal(requests.length, 4);
  const thinking = / › wait for edit\n ┆\n ● Thinking…/;
  assert.match(await wait("● Thinking…"), thinking);
  terminal.resize(72, 14);
  // A resized screen can briefly show Thinking without the requested transcript.
  await terminal.until(
    (text) => !text.includes("original user message") && thinking.test(text),
    "narrow transcript: wait for edit → rail → Thinking",
  );
  terminal.write("\u001b[<64;5;3M");
  await wait("┆", true);
  assert.equal((await wait("● Thinking…")).split("● Thinking…").length, 2);
  terminal.write("\u001b[<65;5;3M");
  assert.match(await wait("┆"), thinking);
  terminal.resize(115, 40);
  const status = join(copy, "tui/status.ts");
  await writeFile(status, (await readFile(status, "utf8")) + "\n");
  await wait("Source changed");
  await Bun.sleep(650);
  assert.deepEqual(
    screen()
      .split("\n")
      .filter((line) => line.includes("Source changed")),
    ["─".repeat(69) + " Source changed · reload pending until idle ──"],
  );
  release();
  await restored();
  assert.ok(screen().includes("FINISHED AFTER EDIT"));
  assert.equal(requests.length, 4);
  assert.equal(await header(), id);
  // A marked assistant reply can continue exactly once after a source edit.
  // Make the follow-up request another reload with the same marker to test
  // loop prevention, not just successful launch.
  const note =
    "Handoff after reload: CHANGE APPLIED. Outstanding: verify the restored session ID. Keep the session saved.";
  fixture.reply = note;
  fixture.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  submit("finish after the edit");
  for (let i = 0; i < 100 && requests.length < 5; i++) {
    await Bun.sleep(30);
  }
  assert.equal(requests.length, 5);
  await writeFile(status, (await readFile(status, "utf8")) + "\n");
  await wait("Source changed");
  release();
  await wait("CHANGE APPLIED");
  fixture.bashCall = {
    description: "Restart again",
    command: "pi-hand:reload",
  };
  fixture.repeat = 6;
  await wait("↻ [Self-prompt]");
  countRestart(); // The continuation already completed the first restart.
  assert.ok(terminal.view.hasColor([98, 205, 227], "↻ [Self-prompt]"));
  await wait("Model requested reload");
  await restored();
  assert.equal(
    (await wait("↻ [Self-prompt]")).split("[Self-prompt]").length - 1,
    1,
  );
  assert.equal(requests.length, 7);
  const resumed = required(requests[5]).messages;
  for (const messages of [required(requests[4]).messages, resumed]) {
    const prompt = messageText(required(messages[0]));
    assert.match(
      prompt,
      /Handoff after reload:.*completed work and constraints/,
    );
    assert.match(
      prompt,
      /outstanding tasks with observable acceptance criteria/,
    );
    assert.match(
      prompt,
      /Separate prior verification from checks required after restart/,
    );
  }
  const followup = JSON.stringify(resumed.at(-1)?.content);
  assert.match(
    followup,
    /Verify the restart first.*each outstanding task.*acceptance criteria/,
  );
  assert.match(followup, /directly verified.*verification gaps.*blockers/);
  assert.equal(resumed.at(-1)?.role, "user");
  assert.deepEqual(resumed.at(-1)?.content, [
    { type: "text", text: continuation },
  ]);
  assert.equal(resumed.at(-2)?.role, "assistant");
  assert.equal(resumed.at(-2)?.content, note);
  assert.equal(
    JSON.stringify(resumed).split("finish after the edit").length - 1,
    1,
  );
  assert.equal(await header(), id);
  fixture.bashCall = undefined;
  fixture.hold = undefined;
  // A human /reload during a marked reply must remain a plain restart.
  fixture.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  submit("do not continue after manual restart");
  for (let i = 0; i < 100 && requests.length < 8; i++) {
    await Bun.sleep(30);
  }
  assert.equal(requests.length, 8);
  submit("/reload");
  await wait("Manual reload");
  release();
  await restored();
  assert.equal(requests.length, 8);
  assert.equal(
    (await wait("↻ [Self-prompt]")).split("[Self-prompt]").length - 1,
    1,
  );
  fixture.hold = undefined;
  // An acknowledged queue entry must reach the model before the old RPC
  // process exits, then survive as history (not as a replayed submission).
  for (const key of ["Enter", "M-Enter"]) {
    const marker = `REVIEW COMPLETE synthetic ${key} report`;
    const assertOnce = (text: string) =>
      assert.equal(
        text.split(marker).length - 1,
        1,
        `Expected one ${key} report`,
      );
    const start: number = requests.length;
    fixture.reply = `Finished ${key} probe`;
    fixture.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    submit(`hold ${key} probe`);
    for (let i = 0; i < 100 && requests.length === start; i++) {
      await Bun.sleep(30);
    }
    assert.equal(requests.length, start + 1);
    await writeFile(status, (await readFile(status, "utf8")) + "\n");
    await wait("Source changed");
    terminal.keys(marker, key);
    await wait("1 queued");
    await Bun.sleep(650);
    assert.ok(screen().includes("reload pending"));
    fixture.hold = undefined;
    release();
    await restored(marker);
    assert.equal(await header(), id);
    assert.equal(requests.length, start + 2);
    assertOnce(JSON.stringify(required(requests.at(-1)).messages));
    assertOnce(await readFile(session, "utf8"));
    fixture.reply = `Restored ${key} probe`;
    submit(`check ${key} history`);
    await wait(fixture.reply);
    assert.equal(requests.length, start + 3);
    assertOnce(JSON.stringify(required(requests.at(-1)).messages));
  }
  const late = "REVIEW COMPLETE during shutdown";
  const beforeLate: number = requests.length;
  await writeFile(join(cwd, "delay-close"), "");
  submit("/reload");
  const closing = Bun.file(join(cwd, "closing-now"));
  for (let i = 0; i < 100 && !(await closing.exists()); i++) {
    await Bun.sleep(30);
  }
  assert.ok(await closing.exists());
  terminal.keys("discard this", "C-c");
  terminal.write(`\u001b[200~${late}\u001b[201~`);
  terminal.keys("Enter", "C-d");
  await wait("Holding unsent draft");
  await writeFile(join(cwd, "release-close"), "");
  await wait("Unsent draft");
  await wait("clear draft");
  assert.ok(screen().includes(late));
  assert.ok(!screen().includes("discard this"));
  assert.equal(requests.length, beforeLate);
  assert.ok(!(await readFile(session, "utf8")).includes(late));
  fixture.reply = "Late draft delivered";
  terminal.keys("Enter");
  await restored(late);
  assert.equal(requests.length, beforeLate + 1);
  assert.equal(
    JSON.stringify(required(requests.at(-1)).messages).split(late).length,
    2,
  );
  // A paste before startup sync supersedes an armed handoff. Even a complete
  // command and Enter must stay in the editor rather than run unattended.
  const preStart: number = requests.length;
  fixture.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  fixture.reply = "Handoff after reload: startup race";
  submit("start handoff test");
  for (let i = 0; i < 100 && requests.length === preStart; i++) {
    await Bun.sleep(30);
  }
  assert.equal(requests.length, preStart + 1);
  await writeFile(join(cwd, "delay-start"), "");
  await writeFile(status, (await readFile(status, "utf8")) + "\n");
  await wait("Source changed");
  fixture.hold = undefined;
  release();
  const starting = Bun.file(join(cwd, "starting-now"));
  for (let i = 0; i < 150 && !(await starting.exists()); i++) {
    await Bun.sleep(30);
  }
  assert.ok(await starting.exists());
  terminal.keys("clear this", "C-c", "/quit", "Enter", "C-d");
  await wait("Holding unsent draft");
  await writeFile(join(cwd, "release-start"), "");
  await restored("startup race");
  await wait("Dev handoff cancelled by incoming text");
  assert.ok((await wait("Unsent draft")).includes("/quit"));
  assert.equal(requests.length, preStart + 1);
  terminal.keys("C-c");
  await wait("/quit", true);
  await Bun.sleep(350);
  assert.equal(requests.length, preStart + 1);
  const log = await readFile(session, "utf8");
  await writeFile(session, log.replace(id, "different-session"));
  submit("/reload");
  await wait("saved session missing or changed");
  await writeFile(session, log);
  submit("/quit");
  await wait("EXIT=0");
  terminal.start(
    `${cmd.replace('--session "$HOME/my session.jsonl"', "--no-session --no-tools")}; echo EXIT=$?; exec bash --norc`,
  );
  await terminal.ready();
  submit("/reload");
  await wait("Unsupported command");
  fixture.reply = "TRANSIENT";
  submit("no dev hook");
  await wait("TRANSIENT");
  assert.doesNotMatch(
    JSON.stringify(required(requests.at(-1)).messages[0]),
    /pi-hand:reload|Development mode/,
  );
  submit("/quit");
  await wait("EXIT=0");
  // Saved dev sessions still support /reload with Bash disabled, but the
  // model must not see the restart command or gain access to any tools.
  terminal.start(`${cmd} --no-tools; echo EXIT=$?; exec bash --norc`);
  await terminal.ready();
  fixture.reply = "RESTRICTED";
  submit("no tools");
  await wait("RESTRICTED");
  await wait("Worked for");
  const restricted = required(requests.at(-1));
  assert.match(JSON.stringify(restricted.messages[0]), /Development mode/);
  assert.doesNotMatch(JSON.stringify(restricted.messages[0]), /pi-hand:reload/);
  assert.equal(restricted.tools?.length ?? 0, 0);
  // A pull with new pins must not end a session that is open.
  const manifest = join(copy, "package.json");
  const pins = await readFile(manifest, "utf8");
  await writeFile(
    manifest,
    pins.replace(/"typebox": "\d[^"]*"/u, '"typebox": "99.0.0"'),
  );
  assert.notEqual(await readFile(manifest, "utf8"), pins);
  submit("/reload");
  await wait("Manual reload");
  await restored();
  await writeFile(manifest, pins);
  submit("/hand");
  await wait("pi-hand on · tools: none");
  submit("/quit");
  await wait("EXIT=0");
  await configure(agent, true, 100_000, true);
  terminal.start(
    `${cmd.replace("my session", "telemetry")} --hand-telemetry --no-tools; echo EXIT=$?; exec bash --norc`,
  );
  await terminal.ready();
  const marker = "[pi-hand: turn ";
  assert.ok(!JSON.stringify(requests).includes(marker));
  const count = requests.length;
  submit("/hand telemetry off");
  await wait("telemetry off");
  fixture.reply = "INITIAL OFF";
  submit("measure off");
  await wait("INITIAL OFF");
  await wait("Worked for");
  assert.ok(!JSON.stringify(requests.at(-1)).includes(marker));
  submit("/hand telemetry on");
  await wait("telemetry per call");
  fixture.reply = "BEFORE RELOAD";
  submit("measure before");
  await wait("BEFORE RELOAD");
  assert.equal(requests.length, count + 2);

  assert.equal(tail().role, "system");
  assert.match(messageText(tail()), /elapsed \d+s \| run \d+s\]$/);
  const turn = Number(required(messageText(tail()).match(/turn (\d+)/))[1]);
  await wait("Worked for");
  // A temporary off must not erase the original launch setting.
  submit("/hand telemetry off");
  await wait("telemetry off (until session change or reload)");
  submit("/reload");
  await wait("Manual reload");
  await restored();
  submit("/hand");
  await wait("pi-hand on · tools: none");
  await wait("telemetry per call");
  fixture.reply = "AFTER RELOAD";
  submit("measure after");
  await wait("AFTER RELOAD");
  assert.ok(messageText(tail()).startsWith(`${marker}${turn + 1} |`));
  assert.ok(
    !JSON.stringify(required(requests.at(-1)).messages.slice(0, -1)).includes(
      marker,
    ),
  );
  submit("/hand telemetry off");
  await wait("telemetry off");
  fixture.reply = "NO TELEMETRY";
  submit("measure off");
  await wait("NO TELEMETRY");
  assert.equal(requests.length, count + 4);
  assert.ok(!JSON.stringify(requests.at(-1)).includes(marker));
  assert.ok(
    !(await readFile(join(home, "telemetry.jsonl"), "utf8")).includes(marker),
  );
  submit("/quit");
  await wait("EXIT=0");
  terminal.start(
    `bun start --hand-telemetry --no-mcp --no-extensions --provider localtest --model fixture; echo EXIT=$?; exec bash --norc`,
  );
  await terminal.ready();
  fixture.reply = "SHORT RESUME ANSWER";
  submit("short resume test");
  await wait("Worked for");
  assert.ok(messageText(tail()).startsWith(marker));
  const before = requests.length;
  submit("/quit");
  await wait("EXIT=0");
  const hint = required(terminal.view.text(true).trim().split("\n")[0]);
  assert.match(
    hint,
    /^bun start resume [0-9a-f]{8} --hand-telemetry --no-mcp --no-extensions$/,
  );
  terminal.start(`${hint}; echo EXIT=$?; exec bash --norc`);
  await wait("SHORT RESUME ANSWER");
  await wait("Loading session", true);
  assert.equal(requests.length, before);
  submit("/hand telemetry");
  await wait("telemetry per call");
  submit("/quit");
  await wait("EXIT=0");
  terminal.start(
    `${hint.replace(" --hand-", " --no-hand-")} --hand-read-only --hand-confirm-edits; echo EXIT=$?; exec bash --norc`,
  );
  await wait("SHORT RESUME ANSWER");
  await wait("Loading session", true);
  submit("/reload");
  await wait("Manual reload");
  await restored();
  submit("/hand telemetry");
  await wait("telemetry off");
  fixture.reply = "OPT OUT SURVIVED";
  submit("measure after opt-out reload");
  await wait("OPT OUT SURVIVED");
  // Pi keeps earlier system messages in history. Check the latest instruction.
  const currentPrompt = required(requests.at(-1)).messages.findLast(
    (m) => m.role === "system",
  );
  assert.match(JSON.stringify(currentPrompt), /Read-only metadata/);
  assert.doesNotMatch(JSON.stringify(currentPrompt), /Choose obsolete/);
  assert.equal(requests.length, before + 1);
  assert.ok(!JSON.stringify(requests.at(-1)).includes(marker));
  submit("/quit");
  await wait("EXIT=0");
  assert.equal(
    terminal.view.text(true).trim().split("\n")[0],
    `${hint.replace(" --hand-", " --no-hand-")} --hand-read-only --hand-confirm-edits`,
  );
  await rm(join(agent, "models.json"));
  terminal.start(
    "bun start --no-extensions --no-tools; echo EXIT=$?; exec bash --norc",
  );
  await wait("No model selected");
  submit("/reload");
  await wait("♻️ Reloaded TypeScript in ");
  submit("/login");
  await wait("Anthropic Claude Pro/Max");
  terminal.keys("Escape");
  await wait("Anthropic Claude Pro/Max", true);
  submit("/quit");
  await wait("EXIT=0");
  console.log(
    "Dev reload: manual, source edit, deferred draft, queued steering and follow-up, and model restart without replay passed.",
  );
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
