import { terminalDriver } from "./terminal-driver.ts";
import { objectJSON, field } from "../src/values.ts";
import { required } from "./required.ts";
// Real Pi in an isolated PTY. No existing tmux server, home or account is used.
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

const home = await realpath(await mkdtemp(join(tmpdir(), "hand-tui-")));
const agent = join(home, "agent");
const cwd = join(home, "project");
const root = join(import.meta.dir, "..");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
  COLORTERM: "truecolor",
  LANG: "C.UTF-8",
  SHELL: required(Bun.which("bash")),
};
const terminal = terminalDriver(cwd, env, 6000);
const { keys, screen, waitFor } = terminal;
function footerUsage(text: string) {
  const match = text
    .trimEnd()
    .split("\n")
    .at(-1)
    ?.match(/context .*?(\d+%)/);
  assert.ok(match, "missing footer usage");
  return `context ${match[1]}`;
}
async function launch(name: string, ...args: Array<string>) {
  requests.length = 0;
  const session = join(home, name + ".jsonl");
  terminal.start(
    [
      required(pi),
      "--no-extensions",
      "--no-mcp",
      "--provider",
      "localtest",
      "--model",
      "fixture",
      "--session",
      session,
      ...args,
    ],
    100,
    40,
  );
  await waitFor("fixture");
  // Pi draws its screen before it takes prompts, and lists extensions after that.
  if (args.includes("-e")) {
    await waitFor("[Extensions]");
  }
  return session;
}
// Plain Pi lists nothing. It puts an early prompt back and says so, so send it
// again. One deadline covers it all, from the first Enter to the answer.
async function answered(prompt: string, mark: string) {
  keys(prompt, "Enter");
  const answer = waitFor(mark);
  const again = setInterval(() => {
    if (
      requests.length === 0 &&
      screen().includes("Startup is still in progress")
    ) {
      keys("Enter");
    }
  }, 100);
  try {
    return await answer;
  } finally {
    clearInterval(again);
  }
}
function once(text: string, marker: string) {
  assert.equal(
    text.split(marker).length,
    2,
    `${marker} should appear once:\n${text}`,
  );
}

// Compare what Pi sent and retained, not transient IDs or timestamps.
async function snapshot(path: string) {
  assert.equal(requests.length, 2);
  const entries = (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => objectJSON(line));
  const messages = entries
    .filter((e) => e.type === "message")
    .map(({ message: m }) => ({
      role: field(m, "role"),
      content: field(m, "content"),
      isError: field(m, "isError"),
    }));
  assert.deepEqual(
    messages.map((m) => m.role),
    ["system", "user", "assistant", "toolResult", "assistant"],
  );
  const wire = requests.map(({ tools, messages }) => ({ tools, messages }));
  const json = JSON.stringify({ messages, wire }).replaceAll(
    /Exit code: 0 · [\d.]+s/g,
    "Exit code: 0",
  );
  assert.doesNotMatch(json, /Worked for|UI auto|╭─ pi-hand/);
  return objectJSON(json);
}

try {
  await mkdir(agent);
  await mkdir(cwd);
  await configure(agent);
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({ retry: { baseDelayMs: 100 } }),
  );
  fixture.bashCall = {
    description: "Show sample output",
    command: "printf SAMPLE_RESULT",
  };
  const session = await launch("active", "-e", root, "--hand");
  keys("/hand", "Enter");
  await waitFor("UI auto → pi-hand");
  keys("test task", "Enter");
  const collapsed = await waitFor("Worked for");
  assert.ok(
    terminal.view.hasColor([88, 88, 88], "├─"),
    "missing subdued timeline color",
  );
  assert.ok(
    terminal.view.hasColor([48, 220, 125], "✓"),
    "missing green success mark",
  );
  once(collapsed, "├─ Show sample output");
  assert.ok(!collapsed.includes("SAMPLE_RESULT"));
  once(collapsed, "› test task");
  once(collapsed, "├─ OK");
  once(collapsed, "Ask anything");
  const active = await snapshot(session);
  keys("C-o");
  const expanded = await waitFor("printf SAMPLE_RESULT");
  once(expanded, "Exit code: 0");
  once(collapsed, "Worked for");
  terminal.resize(36);
  await waitFor(footerUsage(expanded));
  terminal.resize(100);
  await waitFor("context ─");
  keys("C-o");
  await writeFile(
    join(agent, "keybindings.json"),
    JSON.stringify({ "app.tools.expand": ["ctrl+g"] }),
  );
  keys("/reload", "Enter");
  const reload = await waitFor("Reloaded");
  once(reload, "pi-hand  v");
  once(reload, "ctrl+g details");
  requests.length = 0;
  fixture.bashCall = {
    description: "Test failure",
    command: "for i in {1..10}; do echo item-$i; done; exit 7",
  };
  keys("exercise error", "Enter");
  const error = await waitFor("Exit code: 7");
  once(error, "├─ Test failure");
  once(error, "item-10");
  once(error, "earlier lines (ctrl+g)");
  await waitFor("Worked for");
  requests.length = 0;
  fixture.bashCall = {
    description: "Wait for interruption",
    command: "sleep 6",
  };
  keys("exercise abort", "Enter");
  await waitFor("Wait for interruption");
  const live = await waitFor(/Running… +[1-9]\d*s/);
  once(live, "Write to the model");
  once(live, "enter queues a message");
  once(live, "escape to interrupt");
  keys("Escape");
  const interrupted = await waitFor("Interrupted after");
  once(interrupted, "Interrupted after");
  once(interrupted, "Ask anything");
  assert.ok(!interrupted.includes("queues a message"));
  assert.ok(
    interrupted.lastIndexOf("Interrupted after") >
      interrupted.lastIndexOf("Worked for"),
  );
  terminal.close();

  fixture.bashCall = {
    description: "Show sample output",
    command: "printf SAMPLE_RESULT",
  };
  const off = await launch("off", "-e", root, "--hand", "--hand-ui", "off");
  keys("/hand", "Enter");
  await waitFor("UI off → off");
  keys("test task", "Enter");
  const plain = await waitFor(" OK");
  assert.ok(!plain.includes("pi-hand  v"));
  keys("/hand stats", "Enter");
  const totals = await waitFor("Session branch");
  assert.ok(totals.includes("tokens unknown · cost unknown"));
  assert.deepEqual(await snapshot(off), active);
  terminal.close();

  await launch("automatic", "-e", root, "--hand");
  fixture.bashCall = {
    command: "printf RETIRED_LOG",
    description: "Print log",
  };
  keys("seed", "Enter");
  await waitFor("Worked for");
  fixture.reply = "New task";
  keys("continue", "Enter");
  await waitFor("New task");
  keys("/hand context", "Enter");
  const automaticId = (await waitFor("1 eligible")).match(
    /(\w+) +assistant +Bash pair/,
  )?.[1];
  assert.ok(automaticId);
  assert.match(
    JSON.stringify(required(requests.at(-1)).messages),
    /RETIRED_LOG/,
  );
  fixture.bashCall = {
    command: `pictx exclude ${automaticId}`,
    description: "Retire log",
  };
  fixture.repeat = requests.length + 1;
  fixture.reply = "Cleanup complete";
  keys("clean up", "Enter");
  await waitFor("Cleanup complete"); // No operator input after submission.
  const edited = JSON.stringify(required(requests.at(-1)).messages);
  assert.doesNotMatch(edited, /RETIRED_LOG/);
  assert.match(edited, /Applied at this step: exclude .*automatic/);
  fixture.repeat = undefined;
  fixture.reply = undefined;
  terminal.close();

  await launch(
    "proposals",
    "-e",
    root,
    "--hand",
    "--hand-pictx",
    "--hand-proposals",
  );
  fixture.bashCall = {
    command: "printf PROPOSAL_RESULT",
    description: "Print sample output",
  };
  keys("first", "Enter");
  await waitFor("Worked for");
  fixture.reply = "Task complete";
  keys("second", "Enter");
  await waitFor("Task complete");
  keys("/hand context", "Enter");
  const pair = (await waitFor("1 eligible")).match(
    /(\w+) +assistant +Bash pair/,
  )?.[1];
  assert.ok(pair);
  fixture.bashCall = {
    command: `pictx exclude ${pair}`,
    description: "Propose exclusion",
  };
  for (const [answer, label] of [
    ["Enter", "Blank declined"],
    ["Escape", "Escape declined"],
    ["yes", "Approval checked"],
  ] as const) {
    fixture.repeat = requests.length + 1;
    fixture.reply = label;
    keys("third", "Enter");
    await waitFor("Type yes to confirm");
    if (answer === "yes") {
      keys("yes", "Enter");
    } else {
      keys(answer);
    }
    await waitFor(label);
    assert.equal(
      JSON.stringify(required(requests.at(-1)).messages).includes(
        "PROPOSAL_RESULT",
      ),
      answer !== "yes",
    );
  }
  fixture.repeat = undefined;
  fixture.reply = undefined;
  terminal.close();

  const stock = await launch("stock", "--tools", "bash");
  const stockScreen = screen();
  assert.ok(!stockScreen.includes("pi-hand  v"));
  fixture.bashCall = { command: "printf STOCK_OUTPUT" };
  await answered("test task", " OK");
  assert.ok((await readFile(stock, "utf8")).includes("STOCK_OUTPUT"));
  assert.equal(
    requests[1]?.messages.find((m) => m.role === "tool")?.content,
    "STOCK_OUTPUT",
  );
  terminal.close();

  await launch("inert", "-e", root, "--hand-ui", "on");
  keys("/hand", "Enter");
  const inert = await waitFor("pi-hand off");
  assert.ok(!inert.includes("pi-hand  v"));
  terminal.close();

  await launch("settle", "-e", root, "--hand");
  fixture.bashCall = undefined;
  fixture.truncate = true;
  keys("exercise truncated reply", "Enter");
  const truncated = await waitFor("Reply cut short after");
  once(truncated, "Reply cut short after");
  assert.ok(!truncated.includes("Worked for"));
  fixture.truncate = false;
  requests.length = 0;
  fixture.failOnce = 400;
  keys("exercise provider error", "Enter");
  once(await waitFor("Failed after"), "Failed after");
  fixture.failOnce = 503;
  keys("exercise retry", "Enter");
  const retry = await waitFor("Worked for");
  once(retry, "Worked for");
  assert.ok(
    retry.lastIndexOf("Worked for") > retry.lastIndexOf("Failed after"),
  );
  assert.ok(requests.length >= 3);
  keys("/hand stats", "Enter");
  await waitFor("Run stop");
  terminal.close();

  await launch("queue", "-e", root, "--hand");
  fixture.bashCall = { description: "Wait for input", command: "sleep 1" };
  keys("first task", "Enter");
  await waitFor("Wait for input");
  keys("follow up task", "Enter");
  const queued = await waitFor("Worked for");
  once(queued, "Worked for");
  assert.ok(
    JSON.stringify(requests.at(-1)?.messages).includes("follow up task"),
  );
  keys("/hand stats", "Enter");
  await waitFor(/Run stop .*prompts 2/);
  terminal.close();

  await launch("group", "-e", root, "--hand");
  fixture.bashCall = {
    description: "Sample grouped action",
    command: "printf grouped_result",
  };
  fixture.repeat = 3;
  keys("test grouping", "Enter");
  const grouped = await waitFor("Worked for");
  assert.equal(grouped.split("Sample grouped action").length, 4);
  assert.doesNotMatch(grouped, /Ran 3 shell commands/);
  keys("C-g");
  const details = await waitFor("Tool output: expanded");
  assert.equal(details.split("printf grouped_result").length, 4);
  fixture.repeat = undefined;
  terminal.close();

  await launch("prose", "-e", root, "--hand");
  fixture.bashCall = undefined;
  fixture.reply =
    "This is a long response to demonstrate the look of a narrow terminal.\n\nAnother paragraph.";
  keys("test prose", "Enter");
  const wide = await waitFor("Worked for");
  once(wide, "│  Another paragraph.");
  terminal.resize(36);
  const narrow = await waitFor(footerUsage(wide));
  once(narrow, "│  demonstrate the look of a");
  once(narrow, "│  Another paragraph.");
  fixture.reply = undefined;
  terminal.close();

  const other = join(cwd, "other.ts");
  await writeFile(
    other,
    `export default function(pi) {
    pi.registerCommand('open-tui', { description: 'Test UI signal', handler: async () => {} });
    pi.on('session_start', (_, ctx) => {
      ctx.ui.setStatus('other', 'OTHER_STATUS');
      ctx.ui.setHeader(() => ({render: () => ['OTHER_HEADER'], invalidate() {}}));
    });
  }`,
  );
  for (const first of [true, false]) {
    const args = first ? [root, other] : [other, root];
    await launch(
      "auto" + first,
      "-e",
      required(args[0]),
      "-e",
      required(args[1]),
      "--hand",
    );
    keys("/hand", "Enter");
    const auto = await waitFor("UI auto → off (pi-open-tui)");
    once(auto, "OTHER_HEADER");
    once(auto, "OTHER_STATUS");
    assert.ok(!auto.includes("pi-hand  v"));
    terminal.close();
  }
  await launch("force", "-e", other, "-e", root, "--hand", "--hand-ui", "on");
  keys("/hand", "Enter");
  const forced = await waitFor("UI on → pi-hand");
  once(forced, "OTHER_STATUS");
  once(forced, "pi-hand  v");
  terminal.close();
  const openTui = process.env.PI_HAND_TEST_OPEN_TUI;
  if (openTui) {
    for (const [i, args] of [
      [root, openTui],
      [openTui, root],
    ].entries()) {
      await launch(
        "real" + i,
        "-e",
        required(args[0]),
        "-e",
        required(args[1]),
        "--hand",
      );
      keys("/hand", "Enter");
      const real = await waitFor("UI auto → off (pi-open-tui)");
      assert.ok(!real.includes("pi-hand  v"));
      terminal.close();
    }
    console.log("pi-open-tui: yielded in both load orders.");
  }
  await configure(agent, true, 100_000, true);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  const trial = await launch("telemetry", "-e", root, "--hand");
  const marker = "[pi-hand: turn ";
  for (const [i, mode] of ["default", "on", "off"].entries()) {
    if (mode !== "default") {
      keys(`/hand telemetry ${mode}`, "Enter");
      await waitFor(mode === "off" ? "telemetry off" : "telemetry per call");
    }
    fixture.reply = `TRIAL RESULT ${i}`;
    keys(`Measure ${mode}`, "Enter");
    await waitFor(fixture.reply);
    assert.equal(requests.length, i + 1);
    const messages = required(requests[i]).messages;
    const tail = required(messages.at(-1));
    if (mode !== "on") {
      assert.equal(tail.role, "user");
      assert.ok(!JSON.stringify(tail).includes(marker));
    } else {
      assert.equal(tail.role, "system");
      assert.ok(tail.content.startsWith(marker));
    }
    assert.ok(!JSON.stringify(messages.slice(0, -1)).includes(marker));
  }
  assert.ok(!(await readFile(trial, "utf8")).includes(marker));
  terminal.close();
  console.log(
    "Pi TUI: tool rows, resize, reload, interruption, request/session parity and coexistence passed.",
  );
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
