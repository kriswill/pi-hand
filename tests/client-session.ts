import { checkCopies } from "./client-copy.ts";
import { messageText } from "./fixture.ts";
import { required } from "./required.ts";
// Drive the actual standalone executable and Pi through an isolated PTY.
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { copyFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { fixture, requests } from "./fixture.ts";

import {
  home,
  cwd,
  client,
  terminal,
  waitFor,
  restart,
  paste,
  keys,
  click,
  png,
  launch,
} from "./client-workspace.ts";
terminal.start(
  `echo BEFORE_CLIENT; WAYLAND_DISPLAY=fixture PATH="$HOME:$PATH" ${launch}; echo EXIT=$?; exec bash --norc`,
  106,
  46,
);
await terminal.ready();
assert.equal(requests.length, 0);
keys("/");
await waitFor("1 of ");
keys("Down");
await waitFor("❯ /clone");
keys("Escape");
await waitFor("❯ /clone", true);
keys("st", "Tab");
await waitFor("/status");
keys("C-c", "?");
await waitFor("tool details");
keys("Escape");
await waitFor("tool details", true);
keys("/help", "Enter");
await waitFor("have the model summarize earlier messages");
await waitFor("Fixture question");
keys("/context", "Enter");
await waitFor("No messages yet");
keys("Escape");
await waitFor("No messages yet", true);
await waitFor("Loading session", true);
keys("/context verify", "Enter");
await waitFor("Use /context without arguments.");
assert.equal(requests.length, 0);
keys("/model", "Enter");
await waitFor("Choose model");
await waitFor("❯ localtest/fixture");
keys("fixture", "Tab");
await waitFor("› localtest/fixture");
await waitFor("enter select");
keys("Escape");
await waitFor("Choose model", true);
await waitFor("Model: localtest/fixture", true);
keys("/effort", "Enter");
await waitFor("Reasoning effort");
keys("Tab");
await waitFor("› off");
keys("Escape");
await waitFor("Reasoning effort", true);
keys("/effort", "Enter");
await waitFor("Reasoning effort");
keys("Enter");
await waitFor("Reasoning effort updated.");
keys("/rename Sample", "Enter");
await waitFor("Session renamed.");
keys("/skills", "Enter");
await waitFor("No skill commands");
assert.equal(requests.length, 0);
keys("/question", "Enter");
await waitFor("Synthetic confirmation");
keys("Escape");
await waitFor("Declined fixture");
await waitFor("Loading session", true);
keys("  /question argument", "Enter");
// The extension notification can precede the RPC acknowledgement. Only
// resubmit if Pi explicitly refused and retained this exact draft.
const confirmation = await terminal.until(
  (text) =>
    text.includes("Synthetic confirmation") ||
    (text.includes("Pi is busy preparing the session") &&
      text.includes("› /question argument")),
  "confirmation or retained draft",
);
if (!confirmation.includes("Synthetic confirmation")) {
  await terminal.ready();
  keys("Enter");
  await waitFor("Synthetic confirmation");
}
keys("Tab", "Enter");
await waitFor("Accepted fixture");
await waitFor("Loading session", true);
keys("/surface", "Enter");
await waitFor("Useful hint");
keys("user title", "Enter");
await waitFor("Loading session", true);
const surface = await waitFor("BELOW_WIDGET user title");
assert.match(
  surface,
  /FIRST_WIDGET_LINE\n +SECOND_WIDGET_LINE[\s\S]*Ask anything[\s\S]*BELOW_WIDGET user title[\s\S]*SEPARATE_STATUS/,
);
keys("/surface clear", "Enter");
await waitFor("FIRST_WIDGET_LINE", true);
await waitFor("Loading session", true);
keys("/oops", "Enter");
await waitFor("Fixture extension failed");
await waitFor("Loading session", true);
assert.equal(requests.length, 0);
// Only explicit paste gestures may read the file or the clipboard.
const path = join(cwd, "pixel.png");
keys("look at " + path);
await waitFor("look at " + path, false, true);
keys("C-c");
paste("mixed " + path + " ordinary text");
await waitFor("mixed " + path + " ordinary text", false, true);
keys("C-c");
paste(path);
await waitFor("Ctrl+A attach");
keys("Enter");
await waitFor("Ctrl+A attach");
keys("C-t");
await waitFor("› " + path, false, true);
keys("C-c");
paste(path);
await waitFor("Ctrl+A attach");
keys("Escape");
await waitFor("Ctrl+A attach", true);
keys("C-v");
await waitFor("› [Image #1]");
keys("BSpace");
await waitFor("[Image #1]", true);
keys("draft text", "C-v");
await waitFor("› [Image #2] draft text");
keys("C-_");
await waitFor("[Image #2]", true);
await waitFor("› draft text");
keys("C-c");
assert.equal(requests.length, 0);
keys("/image pixel.png", "Enter");
await waitFor("Attached: pixel.png");
keys("/image missing.png", "Enter");
assert.ok((await waitFor("missing.png")).includes("Attached: pixel.png"));
keys("/detach", "Enter");
await waitFor("Attached: pixel.png", true);
keys("/image pixel.png", "Enter");
await waitFor("Attached: pixel.png");
assert.equal(requests.length, 0);
keys("/update", "Enter");
await waitFor("Update checks disabled.");
keys("/update now", "Enter");
await waitFor("Use /update without arguments.");
assert.equal(requests.length, 0);
keys("/status", "Enter");
const cold = await waitFor("no usage reported");
assert.ok(
  cold.includes("fixture · off · localtest") &&
    cold.includes("Attached: pixel.png"),
);
assert.match(cold, /Runtime +pi-hand [^ ]+ · Bun [^ ]+ · source/);
assert.match(cold, /Frontend +TypeScript source · /);
assert.match(cold, /Credentials +configured/);
assert.equal(cold.match(/› \/status/g)?.length, 1);
assert.match(cold, /› \/status\n +Model +fixture/);
assert.ok(terminal.view.hasColor([255, 149, 0], "›", "› /status"));
assert.ok(terminal.view.hasColor([204, 204, 204], "/status", "› /status"));
assert.ok(!cold.includes("fixture-only"));
assert.equal(requests.length, 0);
keys("/detach", "Enter");
await waitFor("Attached: pixel.png", true);
paste(path);
await waitFor("Ctrl+A attach");
keys("C-a");
await waitFor("› [Image #5]");
fixture.bashCall = {
  description: "Read a sample",
  command: "printf TOOL_OUTPUT; echo",
};
fixture.intro = "I will read a sample.";
fixture.reply =
  "Example:\n```sh\n" +
  "echo hi\n".repeat(14) +
  "echo END_SCRIPT\n```\n\nVisible conclusion.";
keys("show the sample", "Enter");
const done = await waitFor("Worked for");
assert.ok(!done.includes("TOOL_OUTPUT") && !done.includes("END_SCRIPT"));
assert.ok(done.includes("Visible conclusion."));
assert.ok(done.includes("image/png") && done.includes("click to expand"));
// Pi prefers the native clipboard on macOS and Windows. Never touch it in tests.
if (process.platform === "linux") {
  await checkCopies(fixture.reply);
}
assert.equal(requests.length, 2);
const instructions = required(requests[0]).messages.filter(
  (m) => m.role === "system" || m.role === "developer",
);
assert.match(
  JSON.stringify(instructions),
  /pi-hand, a terminal harness built on Pi/,
);
assert.doesNotMatch(
  JSON.stringify(instructions),
  /Development mode:|pi-hand:reload|pi-hand:drive/,
);
const original = JSON.stringify(required(requests[0]).messages);
assert.ok(original.includes(png) && original.includes("show the sample"));
assert.ok(!original.includes("pixel.png") && !original.includes("[Image #"));
assert.match(
  messageText(
    required(required(requests[1]).messages.find((m) => m.role === "tool")),
  ),
  /TOOL_OUTPUT\n\n\n"Read a sample" · Exit code: 0/,
);
assert.doesNotMatch(JSON.stringify(requests), /piHandSeparator/);
keys("/usage", "Enter");
const priced = await waitFor("in 200 (70.0% cached) · out 24 · ~$0.00038");
assert.equal(priced.match(/› \/usage/g)?.length, 1);
assert.match(priced, /› \/usage\n +Model +fixture/);
assert.doesNotMatch(JSON.stringify(requests), /› \/status/);
assert.match(priced, /replies 2 · tool calls 1/);
assert.equal(requests.length, 2);
assert.match(
  messageText(required(required(requests[1]).messages.at(-1))),
  /\[pi-hand: context ~\d+\/100000 tokens\]$/,
);
await click("Read a sample");
const expanded = await waitFor("TOOL_OUTPUT");
assert.match(
  expanded,
  /\$ printf TOOL_OUTPUT; echo +⧉\n +│ +│ TOOL_OUTPUT +⧉\n +│ +│ *\n +│ +╰ OK · Exit code: 0/,
);
assert.ok(terminal.view.hasColor([255, 149, 0], "$", "$ printf TOOL_OUTPUT"));
assert.notDeepEqual(
  terminal.view.tokenColor("$ printf TOOL_OUTPUT", "printf"),
  terminal.view.tokenColor("$ printf TOOL_OUTPUT", "TOOL_OUTPUT"),
);
assert.ok(
  !expanded.includes("END_SCRIPT") && !expanded.includes("[pi-hand: context"),
);
await click("│ TOOL_OUTPUT");
await waitFor("TOOL_OUTPUT", true);
await click("click to expand");
assert.ok(!(await waitFor("END_SCRIPT")).includes("TOOL_OUTPUT"));
// Windows Terminal enhanced keyboard: press, auto-repeat, release.
terminal.write("\u001b[111;5u\u001b[111;5:2u\u001b[111;5:3u");
await waitFor("TOOL_OUTPUT");
keys("C-o");
await waitFor("END_SCRIPT", true);
terminal.resize(56);
await waitFor("Read a sample");
terminal.resize(106);
keys("/hand stats", "Enter");
const stats = (await waitFor("Session branch")).replaceAll(/\s+/g, " ");
assert.ok(
  stats.includes("in 30 · read 70 (70.0%) · write 0 · out 12 · cost ~$0.00019"),
);
assert.match(stats, /Run stop · [\d.]+s wall · prompts 1 · calls 2 .*tools 1/);
assert.ok(
  stats.includes(
    "in 60 · read 140 (70.0%) · write 0 · out 24 · cost ~$0.00038",
  ),
);
await waitFor("Loading session", true);
keys("C-d");
await waitFor("EXIT=0");
const shell = terminal.view.text(true).trim().split("\n");
assert.equal(shell[0], "BEFORE_CLIENT");
assert.equal(
  shell[1],
  `'${client}' --session '${home}/test.jsonl' --hand-feedback --no-mcp`,
);
assert.equal(shell[2], "EXIT=0");
const history = await readFile(join(home, "test.jsonl"), "utf8");
assert.match(history, /show the sample/);
assert.doesNotMatch(history, /\/(status|usage)\b/);
const special = join(home, "a user's report.jsonl");
await copyFile(join(home, "test.jsonl"), special);
restart(`"$CLIENT" --session "$HOME/a user's report.jsonl" --hand-pictx`);
await waitFor("Read a sample");
await waitFor("Loading session", true);
keys("/theme", "Enter");
await waitFor("choose color");
keys("light", "Enter");
const background = () => terminal.view.vt.cellAt({ x: 0, y: 0 })?.style?.bg;
await terminal.until(
  () => isDeepStrictEqual(background(), [250, 250, 250]),
  "light background",
);
keys("/theme", "Enter", "highlight", "Enter");
await waitFor("tangerine");
keys("custom", "Enter");
await waitFor("Enter a color:");
keys("rgb(63, 94, 170)", "Enter");
await terminal.until(
  () => terminal.view.hasColor([63, 94, 170], "›"),
  "custom highlight",
);
assert.doesNotMatch(terminal.screen(), /Theme:/);
keys("/quit", "Enter");
await waitFor("EXIT=0");
const hint = required(terminal.view.text(true).trim().split("\n")[0]);
assert.equal(
  hint,
  `'${client}' --session '${home}/a user'\\''s report.jsonl' --hand-pictx`,
);
restart(hint);
await waitFor("Read a sample");
await waitFor("Loading session", true);
assert.deepEqual(background(), [250, 250, 250]);
assert.ok(terminal.view.hasColor([63, 94, 170], "›"));
keys("/theme", "Enter");
await waitFor("❯ light");
keys("Escape");
await waitFor("❯ light", true);
keys("/theme rgb(999, 0, 0)", "Enter");
await waitFor("Use /theme to choose");
keys("/theme dark", "Enter");
await terminal.until(
  () => isDeepStrictEqual(background(), [23, 23, 23]),
  "dark background",
);
assert.ok(!terminal.view.hasColor([63, 94, 170], "›"));
keys("/theme", "Enter");
await waitFor("choose color");
assert.ok(terminal.view.hasColor([63, 94, 170], "■■"));
keys("Escape");
await waitFor("choose color", true);
keys("/theme system", "Enter");
await terminal.until(() => background() === undefined, "terminal background");
keys("/theme tangerine", "Enter");
await terminal.until(
  () => terminal.view.hasColor([255, 149, 0], "›"),
  "tangerine highlight",
);
assert.doesNotMatch(terminal.screen(), /Theme:/);
assert.equal(requests.length, 2, "resume hint replayed work");
keys("/exit", "Enter");
await waitFor("EXIT=0");
assert.equal(terminal.view.text(true).trim().split("\n")[0], hint);
restart(hint);
await waitFor("Read a sample");
await waitFor("Loading session", true);
await rm(special);
keys("C-d");
assert.doesNotMatch(
  await waitFor("EXIT=0"),
  /--session|resume [0-9a-f]{8}|Ask anything|for shortcuts/,
);
restart(launch);
await waitFor("Read a sample");
assert.equal(requests.length, 2, "resume executed another request");
keys("/hand stats", "Enter");
const resumed = (await waitFor("Run · not observed")).replaceAll(/\s+/g, " ");
assert.ok(resumed.includes("Session branch · prompts 1 · calls 2"));
assert.ok(resumed.includes("out 24 · cost ~$0.00038"));
assert.equal(requests.length, 2);
await waitFor("Loading session", true);
keys("/replace", "Enter");
await waitFor("Read a sample", true);
await waitFor("Loading session", true);
keys("/new", "Enter", "not submitted", "Enter");
await waitFor("not submitted");
await waitFor("Loading session", true);
assert.equal(requests.length, 2);
keys("C-c");
requests.length = 0;
