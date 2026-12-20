// Drive the actual standalone executable and Pi through an isolated tmux server.
import assert from "node:assert/strict";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { configure, fixture, pi, requests, server } from "./fixture.ts";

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
  PATH: dirname(pi!) + delimiter + process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  // --demo reloads fixture.ts, which skips node_modules/.bin during host discovery.
  PI_HAND_TEST_BIN: pi!,
  PI_OFFLINE: "1",
  LANG: "C.UTF-8",
  SHELL: Bun.which("bash")!,
};
function tmux(...args: Array<string>) {
  const p = Bun.spawnSync(["tmux", "-S", socket, "-f", "/dev/null", ...args], {
    cwd,
    env,
  });
  if (p.exitCode) {
    throw new Error(p.stderr.toString());
  }
  return p.stdout.toString();
}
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
// A long temporary path (macOS) wraps in the editor: `wrapped` ignores whitespace.
const flat = (text: string) => text.replaceAll(/\s+/g, "");
async function waitFor(text: string, absent = false, wrapped = false) {
  const deadline = Date.now() + 8000;
  let pane = "";
  while (Date.now() < deadline) {
    pane = tmux("capture-pane", "-p");
    if (
      (wrapped ? flat(pane).includes(flat(text)) : pane.includes(text)) !==
      absent
    ) {
      return pane;
    }
    await Bun.sleep(50);
  }
  throw new Error(`Expected ${absent ? "no " : ""}${text}:\n${pane}`);
}
async function click(text: string) {
  const pane = await waitFor(text);
  const row = pane.split("\n").findIndex((line) => line.includes(text)) + 1;
  tmux("send-keys", "-l", `\u001b[<0;10;${row}M\u001b[<0;10;${row}m`);
}
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const launch =
  '"$CLIENT" --hand-feedback --provider localtest --model fixture --no-mcp --session "$HOME/test.jsonl"';
try {
  await mkdir(cwd);
  await mkdir(join(agent, "extensions"), { recursive: true });
  await configure(agent, true);
  // A checkout and an older catalog copy both register the public --hand flag.
  const checkout = join(agent, "extensions", "checkout.ts");
  const legacy = join(agent, "extensions", "legacy.ts");
  const oldProfile = `export default function(pi) {
    pi.registerFlag('hand', { type: 'boolean', default: false });
  }`;
  await writeFile(legacy, oldProfile);
  await writeFile(
    checkout,
    `export { default } from ${JSON.stringify(join(import.meta.dir, "../src/index.ts"))};`,
  );
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({ defaultProvider: "localtest", defaultModel: "fixture" }),
  );
  await mkdir(join(agent, "prompts"));
  await writeFile(
    join(agent, "prompts", "context.md"),
    "SYNTHETIC TEMPLATE $ARGUMENTS",
  );
  fixture.usage = true;
  await writeFile(join(cwd, "pixel.png"), Buffer.from(png, "base64"));
  await writeFile(
    join(home, "wl-paste"),
    `#!/usr/bin/env bash
[[ "$*" == '--no-newline --type image/png' ]] || exit 1
cat pixel.png`,
    { mode: 0o700 },
  );
  await writeFile(
    join(agent, "extensions", "test.ts"),
    `export default function(pi) {
    pi.on('before_agent_start', event => {
      if (event.prompt === 'force test') event.systemPromptOptions.forceSystemPrompt = 'FIXED';
    });
    pi.registerCommand('surface', {description:'Fixture UI', handler:async (args,ctx) => {
      if (args === 'clear') {
        ctx.ui.setWidget('above', undefined); ctx.ui.setWidget('below', undefined);
        ctx.ui.setStatus('above',undefined); return;
      }
      const text = await ctx.ui.input('Type a title', 'Useful hint');
      ctx.ui.setStatus('above', 'SEPARATE_STATUS');
      ctx.ui.setWidget('above', ['FIRST_WIDGET_LINE', 'SECOND_WIDGET_LINE']);
      ctx.ui.setWidget('below', ['BELOW_WIDGET ' + text], {placement:'belowEditor'});
    }});
    pi.registerCommand('oops', { description: 'Throw', handler: async () => {
      throw new Error('Fixture extension failed');
    }});
    pi.registerCommand('replace', { description: 'Switch', handler: async (_, ctx) => {
      await ctx.newSession();
    }});
    pi.on('session_before_switch', async () => { await new Promise(r => setTimeout(r, 250)); });
    pi.registerCommand('question', { description: 'Fixture question', handler: async (_, ctx) => {
      const confirmed = await ctx.ui.confirm('Synthetic confirmation', 'Continue?');
      ctx.ui.notify(confirmed ? 'Accepted fixture' : 'Declined fixture');
    }});
  }`,
  );
  tmux(
    "new-session",
    "-d",
    "-x",
    "106",
    "-y",
    "46",
    `echo BEFORE_CLIENT; WAYLAND_DISPLAY=fixture PATH="$HOME:$PATH" ${launch}; echo EXIT=$?; exec bash --norc`,
  );
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  assert.equal(requests.length, 0);
  keys("/");
  await waitFor("1 of ");
  keys("Down");
  await waitFor("❯ /context");
  keys("Escape");
  await waitFor("❯ /context", true);
  keys("st", "Tab");
  await waitFor("/status");
  keys("C-c", "?");
  await waitFor("tool details");
  keys("Escape");
  await waitFor("tool details", true);
  keys("/help", "Enter");
  await waitFor("Conversation");
  await waitFor("Fixture question");
  keys("/context", "Enter");
  await waitFor("Working context");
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
  await waitFor("Synthetic confirmation");
  keys("yes", "Enter");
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
  assert.match(
    tmux("capture-pane", "-e", "-p"),
    /38;2;255;149;0m›[^\n]*38;2;204;204;204m\/status/,
  );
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
    command: "printf TOOL_OUTPUT",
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
  assert.equal(requests.length, 2);
  const instructions = requests[0]!.messages.filter(
    (m) => m.role === "system" || m.role === "developer",
  );
  assert.match(
    JSON.stringify(instructions),
    /pi-hand, a terminal harness built on Pi/,
  );
  assert.doesNotMatch(
    JSON.stringify(instructions),
    /Development mode:|pi-hand:reload/,
  );
  const original = JSON.stringify(requests[0]!.messages);
  assert.ok(original.includes(png) && original.includes("show the sample"));
  assert.ok(!original.includes("pixel.png") && !original.includes("[Image #"));
  assert.match(
    requests[1]!.messages.find((m) => m.role === "tool")!.content,
    /TOOL_OUTPUT/,
  );
  keys("/usage", "Enter");
  const priced = await waitFor("in 200 (70.0% cached) · out 24 · ~$0.00038");
  assert.equal(priced.match(/› \/usage/g)?.length, 1);
  assert.match(priced, /› \/usage\n +Model +fixture/);
  assert.doesNotMatch(JSON.stringify(requests), /› \/status/);
  assert.match(priced, /model calls 2 · tool calls 1/);
  assert.equal(requests.length, 2);
  assert.match(
    requests[1]!.messages.at(-1)!.content,
    /\[pi-hand: context ~\d+\/100000 tokens\]$/,
  );
  await click("Read a sample");
  const expanded = await waitFor("TOOL_OUTPUT");
  assert.ok(
    !expanded.includes("END_SCRIPT") && !expanded.includes("[pi-hand: context"),
  );
  await click("Read a sample");
  await waitFor("TOOL_OUTPUT", true);
  await click("click to expand");
  assert.ok(!(await waitFor("END_SCRIPT")).includes("TOOL_OUTPUT"));
  // Windows Terminal enhanced keyboard: press, auto-repeat, release.
  keys("-l", "\u001b[111;5u\u001b[111;5:2u\u001b[111;5:3u");
  await waitFor("TOOL_OUTPUT");
  keys("C-o");
  await waitFor("END_SCRIPT", true);
  tmux("resize-window", "-x", "56");
  await waitFor("Read a sample");
  tmux("resize-window", "-x", "106");
  keys("/hand stats", "Enter");
  const stats = (await waitFor("Session branch")).replaceAll(/\s+/g, " ");
  assert.ok(
    stats.includes(
      "in 30 · read 70 (70.0%) · write 0 · out 12 · cost ~$0.00019",
    ),
  );
  assert.match(
    stats,
    /Run stop · [\d.]+s wall · prompts 1 · calls 2 .*tools 1/,
  );
  assert.ok(
    stats.includes(
      "in 60 · read 140 (70.0%) · write 0 · out 24 · cost ~$0.00038",
    ),
  );
  await waitFor("Loading session", true);
  keys("C-d");
  await waitFor("EXIT=0");
  const shell = tmux("capture-pane", "-pJ").trim().split("\n");
  assert.equal(shell[0], "BEFORE_CLIENT");
  assert.equal(shell[1], `'${client}' --session '${home}/test.jsonl'`);
  assert.equal(shell[2], "EXIT=0");
  const history = await readFile(join(home, "test.jsonl"), "utf8");
  assert.match(history, /show the sample/);
  assert.doesNotMatch(history, /\/(status|usage)\b/);
  const special = join(home, "a user's report.jsonl");
  await copyFile(join(home, "test.jsonl"), special);
  restart(`"$CLIENT" --session "$HOME/a user's report.jsonl" --hand-pictx`);
  await waitFor("Read a sample");
  await waitFor("Loading session", true);
  keys("/quit", "Enter");
  await waitFor("EXIT=0");
  const hint = tmux("capture-pane", "-pJ").trim().split("\n")[0]!;
  assert.equal(
    hint,
    `'${client}' --session '${home}/a user'\\''s report.jsonl' --hand-pictx`,
  );
  restart(hint);
  await waitFor("Read a sample");
  await waitFor("Loading session", true);
  assert.equal(requests.length, 2, "resume hint replayed work");
  keys("/exit", "Enter");
  await waitFor("EXIT=0");
  assert.equal(tmux("capture-pane", "-pJ").trim().split("\n")[0], hint);
  restart(hint);
  await waitFor("Read a sample");
  await waitFor("Loading session", true);
  await rm(special);
  keys("C-d");
  assert.doesNotMatch(
    await waitFor("EXIT=0"),
    /--session|--resume|Ask anything|for shortcuts/,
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
  fixture.bashCall = {
    command: "sleep 5",
    description: "Wait to be interrupted",
  };
  keys("abort this", "Enter");
  assert.match(
    await waitFor("● Running…"),
    / ├─ Wait to be interrupted\n ┆\n ● Running…/,
  );
  // eslint-disable-next-line no-control-regex -- Match literal terminal SGR sequences, not plain text.
  const sgr = /\u001b\[[0-9;]+m/g;
  const colors = () =>
    tmux("capture-pane", "-pe")
      .split("\n")
      .find((line) => line.includes("●"))
      ?.match(sgr)
      ?.join("");
  const initial = colors();
  assert.ok(initial, "activity should have terminal colors");
  await Bun.sleep(350);
  assert.ok(colors() && colors() !== initial, "activity colors should advance");
  keys("/status", "Enter");
  await waitFor("model calls 1 · tool calls 1");
  assert.equal(requests.length, 1);
  keys("Escape");
  assert.ok(!(await waitFor("Interrupted after")).includes("┆"));
  assert.equal(colors(), undefined);
  await Bun.sleep(250);
  const settled = tmux("capture-pane", "-pe");
  await Bun.sleep(300);
  assert.equal(
    tmux("capture-pane", "-pe"),
    settled,
    "settled viewport should stay still",
  );
  keys("C-d");
  await waitFor("EXIT=0");
  const switched = tmux("capture-pane", "-pJ");
  assert.ok(
    / --resume [a-f0-9]{8}\b/.test(switched) &&
      !switched.includes("test.jsonl"),
  );
  restart(launch.replace("test.jsonl", "never-saved.jsonl"));
  await waitFor("fixture · off");
  await waitFor("Loading session", true);
  keys("/exit", "Enter");
  assert.doesNotMatch(
    await waitFor("EXIT=0"),
    /--session|--resume|Ask anything|for shortcuts/,
  );
  requests.length = 0;
  restart(launch.replace("test.jsonl", "first.jsonl"));
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  keys("interrupt first turn", "Enter");
  await waitFor("Running…");
  keys("C-d");
  await waitFor("EXIT=0");
  const interruptedHint = tmux("capture-pane", "-pJ").trim().split("\n")[0]!;
  assert.equal(interruptedHint, `'${client}' --session '${home}/first.jsonl'`);
  assert.equal(requests.length, 1);
  restart(interruptedHint);
  await waitFor("interrupt first turn");
  await waitFor("Loading session", true);
  keys("/exit", "Enter");
  await waitFor("EXIT=0");
  assert.equal(requests.length, 1, "interrupted session replayed");
  await configure(agent, true, 100_000, true);
  for (const follow of [false, true]) {
    requests.length = 0;
    fixture.reply = "All done";
    fixture.bashCall = {
      command: "sleep 1",
      description: "Testing queued messages",
    };
    restart(follow ? launch + " --hand-telemetry" : launch);
    await waitFor("fixture · off");
    await waitFor("Starting Pi", true);
    keys("start a task", "Enter");
    await waitFor("Running…");
    const queued = follow ? "my follow up" : "my steering";
    keys(queued, follow ? "M-Enter" : "Enter");
    await waitFor("1 queued");
    await waitFor("Worked for");
    assert.ok(JSON.stringify(requests.at(-1)?.messages).includes(queued));
    for (const request of requests) {
      assert.doesNotMatch(JSON.stringify(request.tools), /sessionTitle/);
    }
    assert.ok(
      requests.every((body) =>
        body.messages.at(-1)?.content.startsWith("[pi-hand: turn "),
      ),
    );
    assert.ok(
      !(await readFile(join(home, "test.jsonl"), "utf8")).includes(
        "[pi-hand: turn ",
      ),
    );
    assert.ok(
      !JSON.stringify(requests.at(-1)?.messages).includes("[pi-hand: context"),
    );
    keys("C-d");
    await waitFor("EXIT=0");
  }
  requests.length = 0;
  fixture.bashCall = undefined;
  restart(launch + " --no-hand-telemetry");
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  fixture.reply = "Counters disabled";
  keys("check launch opt-out", "Enter");
  await waitFor("Counters disabled");
  await waitFor("Worked for");
  assert.equal(requests.length, 1);
  assert.ok(!JSON.stringify(requests).includes("[pi-hand: turn "));
  keys("C-d");
  await waitFor("EXIT=0");
  requests.length = 0;
  restart(launch + " --tools read");
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  fixture.reply = "forced reply";
  keys("force test", "Enter");
  await waitFor("forced reply");
  await waitFor("Worked for");
  keys("/hand", "Enter");
  await waitFor("telemetry unavailable");
  assert.equal(requests.length, 1);
  assert.equal(requests.at(-1)!.messages[0]?.content, "FIXED");
  assert.ok(!JSON.stringify(requests).includes("[pi-hand: turn "));
  fixture.reply = "normal reply";
  keys("normal test", "Enter");
  await waitFor("normal reply");
  keys("/hand", "Enter");
  await waitFor("telemetry per call");
  assert.equal(requests.length, 2);
  assert.ok(
    requests.at(-1)!.messages.at(-1)!.content.startsWith("[pi-hand: turn "),
  );
  keys("C-d");
  await waitFor("EXIT=0");
  requests.length = 0;
  fixture.reply = "All done";
  await configure(agent, true);
  restart(launch + " --tools read");
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  keys("no tools task", "Enter");
  await waitFor("Worked for");
  assert.equal(requests[0]?.tools?.length ?? 0, 0);
  keys("C-d");
  await waitFor("EXIT=0");
  requests.length = 0;
  fixture.intro = undefined;
  fixture.bashCall = {
    command: "printf ORIGINAL_MARK",
    description: "Report marker",
  };
  restart(launch.replace('--session "$HOME/test.jsonl"', "--no-session"));
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  keys("first task", "Enter");
  await waitFor("Worked for");
  assert.doesNotMatch(JSON.stringify(requests[0]?.tools), /sessionTitle/);
  fixture.reply = "Second task finished";
  keys("second task", "Enter");
  await waitFor("Second task finished");
  keys("/hand context", "Enter");
  const inventory = await waitFor("1 eligible");
  const pair = inventory.match(/(\w+) +assistant +Bash pair/)?.[1];
  assert.ok(pair);
  await waitFor("Loading session", true);
  keys("/hand context exclude " + pair, "Enter");
  await waitFor("Type yes to confirm");
  keys("yes", "Enter");
  await waitFor("Context saved: exclude");
  await waitFor("Loading session", true);
  assert.equal(requests.length, 3);
  fixture.reply = "Third task finished";
  keys("third task", "Enter");
  await waitFor("Third task finished");
  assert.ok(
    !JSON.stringify(requests.at(-1)?.messages).includes("ORIGINAL_MARK"),
  );
  keys("C-o");
  await waitFor("ORIGINAL_MARK");
  keys("C-d");
  assert.doesNotMatch(
    await waitFor("EXIT=0"),
    /--session|--resume|Ask anything|for shortcuts/,
  );
  requests.length = 0;
  fixture.bashCall = {
    command: "printf ORIGINAL_MARK; printf %012000d 0",
    description: "Report marker",
  };
  fixture.reply = "Ready for review";
  restart(
    launch.replace(
      '--session "$HOME/test.jsonl"',
      "--no-session --hand-pictx --hand-proposals --hand-strategy instructed",
    ),
  );
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  keys("sample", "Enter");
  await waitFor("Ready for review");
  assert.match(JSON.stringify(requests[0]?.messages[0]), /At task boundaries/);
  fixture.reply = "Target available";
  keys("more", "Enter");
  await waitFor("Target available");
  keys("/hand context", "Enter");
  const target = (await waitFor("1 eligible")).match(
    /(\w+) +assistant +Bash pair/,
  )?.[1];
  assert.ok(target);
  await waitFor("Loading session", true);
  const summary = "BEGIN_MARK " + "x".repeat(480) + " END_MARK";
  assert.equal(summary.length, 500);
  fixture.bashCall = {
    command: `pictx summarize ${target} ${summary}`,
    description: "Suggest shorter output",
  };
  const resize = (width: number, height: number) =>
    tmux("resize-window", "-x", String(width), "-y", String(height));
  resize(60, 14);
  fixture.reply = "Cancellation checked";
  fixture.repeat = requests.length + 1;
  keys("suggest", "Enter");
  await waitFor("Resize");
  const beforeApproval = requests.length;
  keys("yes", "Enter");
  await Bun.sleep(150);
  const clippedPane = await waitFor("Resize");
  assert.ok(!clippedPane.includes("Type yes to confirm"));
  assert.equal(requests.length, beforeApproval);
  keys("Escape");
  const cancelled = await waitFor("Cancellation checked");
  assert.match(cancelled, /Context edit declined/);
  assert.doesNotMatch(
    cancelled,
    /editing its own context|edited its own context/,
  );
  assert.ok(
    requests
      .at(-1)!
      .messages.some(
        (m) => m.role === "tool" && m.content.includes("ORIGINAL_MARK"),
      ),
  );
  fixture.reply = "Approval checked";
  fixture.repeat = requests.length + 1;
  keys("suggest again", "Enter");
  await waitFor("Resize");
  resize(80, 24);
  const review = await waitFor("BEGIN_MARK");
  assert.match(review, /Type yes\s+to confirm/);
  assert.match(review, /summary \w+ \+ \w+\?/);
  for (const text of [
    "Model proposal: summary",
    target,
    "Replace output with model summary",
    "BEGIN_MARK",
    "END_MARK",
  ]) {
    assert.ok(review.includes(text), `Missing ${text} in ${review}`);
  }
  resize(60, 14);
  await waitFor("Resize");
  keys("yes");
  resize(80, 24);
  await waitFor("BEGIN_MARK");
  await waitFor("Esc to cancel");
  keys("yes", "Enter");
  await waitFor("Approval checked");
  const moving = "The model is editing its own context";
  const frame = await waitFor(moving);
  assert.ok(frame.includes("context ━"));
  resize(32, 20);
  await waitFor("Editing context");
  resize(106, 46);
  const landed = await waitFor("The model edited its own context");
  assert.match(landed, /message tokens/);
  await Bun.sleep(3700);
  const settledEdit = await waitFor("The model edited its own context");
  assert.equal(settledEdit.split("The model edited its own context").length, 2);
  assert.doesNotMatch(settledEdit, /editing its own context/);
  assert.equal(settledEdit.match(/context [━─]+/g)?.length, 1, settledEdit);
  await Bun.sleep(200);
  assert.equal(tmux("capture-pane", "-p"), settledEdit);
  fixture.bashCall = undefined;
  assert.ok(
    requests
      .at(-1)!
      .messages.some(
        (m) => m.content === "[Model summary of Bash output] " + summary,
      ),
  );
  resize(106, 46);
  keys("C-d");
  await waitFor("EXIT=0");
  // A previous checkpoint must not disable the live automatic-edit meter.
  const compacted = join(home, "compacted.jsonl");
  const checkpointLaunch = launch.replace("test.jsonl", "compacted.jsonl");
  restart(checkpointLaunch);
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  fixture.reply = "Checkpoint seed complete";
  keys("before checkpoint", "Enter");
  await waitFor("Checkpoint seed complete");
  keys("C-d");
  await waitFor("EXIT=0");
  SessionManager.open(compacted, home, cwd).appendCompaction(
    "CHECKPOINT_MARK",
    null,
    80_000,
  );
  requests.length = 0;
  fixture.repeat = undefined;
  restart(checkpointLaunch);
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  fixture.bashCall = {
    command: "printf OLD_LOG; printf %012000d 0",
    description: "Read stale log",
  };
  fixture.reply = "Post-checkpoint log seeded";
  keys("seed", "Enter");
  await waitFor("Post-checkpoint log seeded");
  fixture.reply = "Next task started";
  keys("continue", "Enter");
  await waitFor("Next task started");
  keys("/hand context", "Enter");
  const id = (await waitFor("1 eligible")).match(
    /(\w+) +assistant +Bash pair/,
  )?.[1];
  assert.ok(id);
  assert.match(JSON.stringify(requests.at(-1)!.messages), /OLD_LOG/);
  fixture.bashCall = {
    command: `pictx exclude ${id}`,
    description: "Retire stale log",
  };
  fixture.repeat = requests.length + 1;
  fixture.reply = "Automatic cleanup done";
  keys("clean up", "Enter");
  const automatic = await waitFor(moving);
  assert.match(automatic, /context ━/);
  await waitFor("Automatic cleanup done");
  const wire = JSON.stringify(requests.at(-1)!.messages);
  assert.match(wire, /CHECKPOINT_MARK/);
  assert.match(wire, /Applied: exclude .*automatic/);
  assert.doesNotMatch(wire, /OLD_LOG|pi-hand:edit-v1|editing its own context/);
  assert.match(
    await waitFor("The model edited its own context"),
    /message tokens/,
  );
  fixture.repeat = undefined;
  fixture.bashCall = undefined;
  keys("C-d");
  await waitFor("EXIT=0");
  // A batch is one fully visible input, never an approval via ordinary yes/digest text.
  requests.length = 0;
  const savedBatch = launch.replace("test.jsonl", "batch.jsonl");
  restart(savedBatch + " --hand-pictx --hand-proposals --hand-batch");
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  fixture.sequence = ["ALPHA", "BETA"].map((name) => ({
    command: `printf ${name}`,
    description: `Read ${name}`,
  }));
  fixture.repeat = 2;
  fixture.reply = "Batch seeded";
  keys("build", "Enter");
  await waitFor("Batch seeded");
  fixture.sequence = undefined;
  fixture.reply = "Batch now eligible";
  keys("next", "Enter");
  await waitFor("Batch now eligible");
  keys("/hand context", "Enter");
  const list = await waitFor("2 eligible");
  const ids = [...list.matchAll(/(\w+) +assistant +Bash pair/g)].map(
    (m) => m[1]!,
  );
  assert.equal(ids.length, 2);
  await waitFor("Loading session", true);
  fixture.bashCall = {
    command: "pictx exclude " + ids.join(" "),
    description: "Review as a group",
  };
  const present = () =>
    requests
      .at(-1)!
      .messages.filter(
        (m) => m.role === "tool" && /^(ALPHA|BETA)/.test(m.content),
      ).length;
  for (const choice of ["Escape", "yes:forged", "yes"]) {
    fixture.reply = `Batch handled ${choice}!`;
    fixture.repeat = requests.length + 1;
    resize(36, 9);
    keys("group", "Enter");
    await waitFor("Resize");
    const before = requests.length;
    keys("yes", "Enter");
    await Bun.sleep(150);
    assert.equal(requests.length, before);
    if (choice === "Escape") {
      keys("Escape");
      resize(106, 46);
    } else {
      resize(106, 46);
      const preview = await waitFor("Omit ALL 2");
      for (const value of [
        ...ids,
        "Read ALPHA",
        "Read BETA",
        "original output bytes",
        "Type yes to confirm",
      ]) {
        assert.ok(preview.includes(value));
      }
      keys(choice, "Enter");
    }
    await waitFor(fixture.reply);
    assert.equal(present(), choice === "yes" ? 0 : 2);
  }
  keys("C-d");
  await waitFor("EXIT=0");
  restart(savedBatch + " --hand-read-only");
  await waitFor("Batch handled yes!");
  await waitFor("Loading session", true);
  keys(`/hand context restore ${ids[0]}`, "Enter");
  await waitFor("Restore ALL 2");
  keys("yes", "Enter");
  await waitFor("Context saved: batch restore");
  await waitFor("Loading session", true);
  fixture.reply = "Whole batch restored";
  keys("verify", "Enter");
  await waitFor("Whole batch restored");
  assert.equal(present(), 2);
  keys("C-d");
  await waitFor("EXIT=0");
  fixture.repeat = undefined;
  fixture.bashCall = undefined;
  requests.length = 0;
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({ compaction: { enabled: false } }),
  );
  await configure(agent, true, 100_000, true);
  restart(launch.replace("test.jsonl", "pressure.jsonl"));
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  // Keep each side of a tool result open. Neither /status nor settlement
  // should be necessary for the bar to reflect the same usage Pi sees.
  fixture.nextInput = 87_000;
  fixture.bashCall = {
    command:
      "while [ ! -e release-tool ]; do sleep 0.05; done; printf '%024000d' 1",
    timeout: 15,
    description: "Wait for context sample",
  };
  fixture.reply = "Live sample complete";
  keys("sample during work", "Enter");
  const beforeResult = await waitFor(" 87%");
  assert.match(beforeResult, /Running…/);
  assert.doesNotMatch(beforeResult, /The context is/);
  assert.equal(requests.length, 1);
  let release!: () => void;
  fixture.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await writeFile(join(cwd, "release-tool"), "");
    const afterResult = await waitFor(" 93%");
    assert.doesNotMatch(afterResult, /Worked for|The context is/);
    for (let i = 0; i < 100 && requests.length < 2; i++) {
      await Bun.sleep(20);
    }
    assert.equal(requests.length, 2);
    const telemetry = requests[1]!.messages.at(-1)!.content;
    const tokens = /context ~(\d+)\/100000 /.exec(telemetry);
    assert.ok(tokens, telemetry);
    assert.ok(
      afterResult.includes(` ${Math.round(Number(tokens[1]) / 1000)}%`),
    );
  } finally {
    fixture.hold = undefined;
    release();
  }
  await waitFor("Live sample complete");
  await waitFor("Worked for");
  await waitFor(" 0%");
  fixture.bashCall = undefined;
  requests.length = 0;
  const alert = "The context is 86% full.";
  for (const [i, level] of [86_000, 89_000, 72_000, 86_000].entries()) {
    fixture.nextInput = level;
    fixture.reply = `pressure reply ${i}`;
    keys(`step ${i}`, "Enter");
    await waitFor(fixture.reply);
    await waitFor(" " + Math.round(level / 1000) + "%");
    const panel = await waitFor(alert);
    assert.match(
      panel,
      /Worked for [^\n]+\n\s*\n +The context is 86% full\. Use \/context/,
    );
    assert.equal(
      panel.match(/The context is/g)?.length,
      i === 3 ? 2 : 1,
      panel,
    );
    assert.equal(requests.length, i + 1);
  }
  assert.match(tmux("capture-pane", "-pe"), /242;184;75m.*The context is/);
  assert.ok(!JSON.stringify(requests).includes(alert));
  keys("C-d");
  await waitFor("EXIT=0");
  assert.ok(
    !(await readFile(join(home, "pressure.jsonl"), "utf8")).includes(alert),
  );
  requests.length = 0;
  await configure(agent, true);
  fixture.reply = "Clipboard received";
  restart(
    'WAYLAND_DISPLAY=fixture PATH="$HOME:$PATH" ' +
      launch.replace('--session "$HOME/test.jsonl"', "--no-session"),
  );
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  keys("caption", "C-v");
  await waitFor("› [Image #1] caption");
  assert.equal(requests.length, 0);
  keys("Enter");
  await waitFor(fixture.reply);
  assert.equal(requests.length, 1);
  const transmitted = JSON.stringify(requests[0]!.messages.at(-1));
  assert.ok(transmitted.includes(png) && transmitted.includes("caption"));
  assert.doesNotMatch(transmitted, /Image #|pixel\.png/);
  keys("C-d");
  await waitFor("EXIT=0");
  requests.length = 0;
  await mkdir(join(agent, "skills", "fixture"), { recursive: true });
  await writeFile(
    join(agent, "skills", "fixture", "SKILL.md"),
    `---
name: fixture
description: Exercise the terminal
---
Only for fixture: SKILL_BODY_7913`,
  );
  fixture.reply = "Skill received";
  fixture.bashCall = {
    description: "deliberately long ".repeat(15),
    command: "printf " + "xyz".repeat(200) + "TAIL_ARGS",
  };
  restart(launch.replace("test.jsonl", "presentation.jsonl"));
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  keys("/skill:fixture test instructions", "Enter");
  const folded = await waitFor("Worked for");
  assert.match(folded, /› \/skill:fixture test instructions/);
  assert.match(
    folded,
    /Validation failed for tool [^\n]*bash[\s\S]*description:[^\n]*160[\s\S]*\$ printf/,
  );
  assert.doesNotMatch(folded, /SKILL_BODY_7913|TAIL_ARGS/);
  assert.equal(requests.length, 2);
  assert.match(JSON.stringify(requests[0]!.messages), /SKILL_BODY_7913/);
  assert.match(
    JSON.stringify(requests[1]!.messages.at(-1)),
    /Received arguments.*TAIL_ARGS/,
  );
  await click("click for skill instructions");
  await waitFor("SKILL_BODY_7913");
  await click("click for full output");
  await waitFor("TAIL_ARGS");
  keys("C-d");
  await waitFor("EXIT=0");
  restart(launch.replace("test.jsonl", "presentation.jsonl"));
  const restoredSkill = await waitFor("click for skill instructions");
  assert.doesNotMatch(restoredSkill, /SKILL_BODY_7913|TAIL_ARGS/);
  keys("C-d");
  await waitFor("EXIT=0");
  assert.equal(requests.length, 2);
  fixture.bashCall = undefined;
  // Preview is a local read; staging and selecting pictures is independent.
  requests.length = 0;
  const chart = await readFile(join(import.meta.dir, "assets", "checks.png"));
  const tinyGif = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
  await writeFile(join(cwd, "local chart.png"), chart);
  await writeFile(join(cwd, "third.gif"), Buffer.from(tinyGif, "base64"));
  fixture.reply = "![sample chart](local%20chart.png)";
  restart(launch.replace("test.jsonl", "artifacts.jsonl"));
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  keys("show a chart link", "Enter");
  const link = await waitFor("Worked for");
  assert.doesNotMatch(link, /408x116/);
  keys("/image pixel.png", "Enter");
  await waitFor("Attached: pixel.png");
  keys("/preview", "Enter");
  await waitFor("Local preview only");
  keys("Enter");
  await waitFor("Ctrl+P preview");
  keys("C-a", "Enter");
  await waitFor("Ctrl+P preview");
  keys("C-p");
  const preview = await waitFor("408x116");
  assert.ok(preview.includes("Attached: pixel.png"));
  assert.equal(requests.length, 1);
  fixture.reply = "Preview check done";
  keys("single attachment", "Enter");
  await waitFor(fixture.reply);
  const user = JSON.stringify(requests[1]!.messages.at(-1));
  assert.ok(user.includes(png) && !user.includes(chart.toString("base64")));
  keys("/preview local chart.png", "Enter");
  await waitFor("Ctrl+P preview");
  keys("Escape");
  await waitFor("Ctrl+P preview", true);
  for (const [i, path] of [
    "local chart.png",
    "pixel.png",
    "third.gif",
  ].entries()) {
    keys("/image " + path, "Enter");
    await waitFor(
      i === 2 ? "#2 #3 #4 Attached: third.gif" : `[Image #${i + 2}]`,
    );
  }
  keys("/detach 3", "Enter");
  await waitFor("› [Image #2] [Image #4]");
  fixture.reply = "Multiple images received";
  keys("only two please", "Enter");
  await waitFor(fixture.reply);
  assert.equal(requests.length, 3);
  const wireImages = JSON.stringify(requests[2]!.messages.at(-1));
  assert.ok(
    wireImages.includes(chart.toString("base64")) &&
      wireImages.indexOf(tinyGif) >
        wireImages.indexOf(chart.toString("base64")),
  );
  assert.ok(
    !wireImages.includes(png) &&
      !wireImages.includes("Image #") &&
      !wireImages.includes("local chart.png"),
  );
  assert.equal(wireImages.match(/image_url":"data:|data:image\//g)?.length, 2);
  keys("C-d");
  await waitFor("EXIT=0");
  const saved = await readFile(join(home, "artifacts.jsonl"), "utf8");
  assert.doesNotMatch(saved, /Local preview only|\/preview local|\/detach 3/);
  // Catch a dropped override even on developer machines with another Pi installed.
  assert.equal(
    tmux("show-environment", "-g", "PI_HAND_TEST_BIN").trimEnd(),
    `PI_HAND_TEST_BIN=${pi}`,
  );
  // If both public copies predate the guard, isolation requires consent.
  await writeFile(checkout, oldProfile);
  const beforeRetry = requests.length;
  for (const answer of ["Enter", "C-c", "C-d", "yes"]) {
    restart(
      '"$CLIENT" --no-session --no-tools --provider localtest --model fixture',
    );
    const conflict = await waitFor("Type yes to retry");
    assert.match(flat(conflict), /legacy\.ts/);
    assert.match(flat(conflict), /checkout\.ts/);
    if (answer !== "yes") {
      keys(answer);
      await waitFor("EXIT=1");
      continue;
    }
    keys("yes", "Enter");
    await waitFor("fixture · off");
    await waitFor("Starting Pi", true);
    keys("/hand", "Enter");
    await waitFor("pi-hand on · tools: none");
    await waitFor("Other extensions disabled");
    keys("C-d");
    await waitFor("EXIT=0");
  }
  assert.equal(requests.length, beforeRetry);
  await rm(checkout);
  await rm(legacy);
  restart('"$CLIENT" --demo');
  const demo = await waitFor("FAIL 32 columns");
  assert.ok(demo.includes("408x116") || demo.includes("▀"));
  const lift = await waitFor(moving);
  assert.match(lift, /context ━/);
  assert.match(
    await waitFor("Demo · Trace kept in history."),
    /editing its own context/,
  );
  assert.doesNotMatch(lift, /Type yes|Your call|Model proposal:|\(confirmed\)/);
  const drop = await waitFor("The model edited its own context");
  const measured = drop.match(/~(\d+) → ~(\d+) message tokens/);
  assert.ok(measured && Number(measured[1]) - Number(measured[2]) > 2000, drop);
  await waitFor("300 measurements out of view");
  await waitFor("Compacting…");
  await waitFor("Context compacted");
  const comparison = await waitFor("summary kept the 40-column breakpoint");
  const second = comparison.split("verify all three widths?").at(-1)!;
  assert.ok(second.includes("640x168") || second.includes("▀"));
  await waitFor("demo replay");
  const report = await waitFor("? for shortcuts");
  assert.match(report, /summary kept the 40-column breakpoint/);
  assert.match(report, /32 +│ Compact │ ✅ Pass/);
  assert.equal(report.match(/✅ Pass/g)?.length, 3);
  keys("/status", "Enter");
  const panel = await waitFor("model calls 9 · tool calls 6");
  assert.match(panel, /0 MCP registered at start/);
  resize(40, 26);
  keys("demo", "Enter");
  await waitFor("Original footer width trace");
  await waitFor("Locate the old trace");
  await waitFor(moving);
  keys("Escape");
  const stopped = await waitFor("Interrupted after");
  assert.doesNotMatch(stopped, /Compacting…|The summary kept/);
  resize(106, 46);
  keys("C-d");
  assert.doesNotMatch(
    await waitFor("EXIT=0"),
    /--session|--resume|Ask anything|for shortcuts/,
  );
  // A mismatched first get_state must stop before the resumed session is usable.
  const resumeKey = switched.match(/ --resume ([a-f0-9]{8})\b/)![1];
  await writeFile(
    join(home, "pi"),
    `#!/usr/bin/env bun
for await (const line of console) {
  const c = JSON.parse(line);
  if (c.type === "get_state") console.log(JSON.stringify({type:"response",id:c.id,command:c.type,success:true,data:{sessionId:"wrong-session"}}));
}`,
    { mode: 0o700 },
  );
  restart(`PATH="$HOME:$PATH" "$CLIENT" --resume ${resumeKey}`);
  await waitFor("Resume stopped: Pi opened a different session.");
  await waitFor("EXIT=1");
  // Synthetic RPC-only paths: deliberately rejected preflight and a stalled shutdown.
  await writeFile(
    join(home, "pi"),
    `#!/usr/bin/env bun
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
let branch = 'old view';
let stateReads = 0;
for await (const line of console) {
  if (!line.trim()) continue;
  const c = JSON.parse(line);
  const send = o => console.log(JSON.stringify(o));
  if (c.type === 'prompt' && c.message.startsWith('/branch')) {
    branch = c.message === '/branch fail' ? 'fail' : 'new view';
    send({type:'response', command:c.type, id:c.id, success:true, data:{disposition:'handled'}});
  } else if (c.type === 'get_messages' && branch === 'fail') {
    send({type:'response', command:c.type, id:c.id, success:false, error:'History unavailable'});
  } else if (c.type === 'prompt' && branch === 'fail') {
    send({type:'extension_error', event:'test', error:'UNEXPECTED_SUBMISSION'});
  } else if (c.type === 'prompt') {
    setTimeout(() => send({type:'response', command:c.type, id:c.id, success:false, error:'Rejected fixture'}), 400);
  } else {
    const data = {sessionId:'one', model:{id:'probe',input:['image']}, commands:[{name:'branch',source:'extension'}], messages:[{role:'user',content:branch}], thinkingLevel:'off'};
    if (c.type === 'get_state' && ++stateReads === 2) data.model = {id:'updated',provider:'test'};
    if (c.type === 'get_session_stats') Object.assign(data, {tokens:{input:1,cacheRead:0,cacheWrite:0,output:1}, assistantMessages:1,toolCalls:0});
    send({type:'response', command:c.type, id:c.id, success:true, data});
    if (c.type === 'get_commands') {
      send({type:'thinking_level_changed',level:'high'});
      send({type:'auto_retry_end',success:false,finalError:'Retries failed'});
      send({type:'compaction_end',errorMessage:'Compaction failed'});
    }
  }
}`,
    { mode: 0o700 },
  );
  restart('WAYLAND_DISPLAY=fixture PATH="$HOME:$PATH" "$CLIENT"');
  await waitFor("probe · high");
  await waitFor("Retries failed");
  await waitFor("Compaction failed");
  await waitFor("old view");
  keys("/status", "Enter");
  await waitFor("updated · off · test");
  keys("/branch change", "Enter");
  assert.ok(!(await waitFor("new view")).includes("old view"));
  await waitFor("Loading session", true);
  keys("C-v");
  await waitFor("Attached: clipboard");
  keys("/image third.gif", "Enter");
  await waitFor("› [Image #1] [Image #2]");
  keys("recover this draft", "Enter", "newer text");
  const rejection = await waitFor("Rejected fixture");
  assert.ok(rejection.includes("newer text"));
  keys("C-c", "/recover", "Enter");
  await waitFor("restored image");
  await waitFor("› [Image #1] [Image #2] recover this draft");
  keys("C-c", "/branch fail", "Enter");
  await waitFor("History unavailable");
  keys("blocked text", "Enter");
  const blocked = await waitFor("Press Enter again when ready");
  assert.ok(
    !blocked.includes("UNEXPECTED_SUBMISSION") &&
      blocked.includes("blocked text"),
  );
  keys("C-c", "C-d");
  await waitFor("forced exit");
  await waitFor("EXIT=1");
  console.log(
    "RPC client: dialogs, images, clicks, resume, abort, queueing, disabled tools and demo passed.",
  );
} finally {
  try {
    tmux("kill-server");
  } catch {
    /* not started */
  }
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
