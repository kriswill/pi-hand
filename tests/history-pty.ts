import assert from "node:assert/strict";
import {
  mkdtemp,
  realpath,
  writeFile,
  mkdir,
  rm,
  copyFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { terminalDriver } from "./terminal-driver.ts";
import { configure, fixture, requests, server } from "./fixture.ts";
import { invocation, output, response } from "./retained-fixture.ts";
import { user } from "./context-fixture.ts";
import { tokens } from "./messages.ts";
import { required } from "./required.ts";
import { kind, readView } from "../src/context/projection.ts";
const home = await realpath(await mkdtemp(join(tmpdir(), "history-")));
const cwd = join(home, "project"),
  agent = join(home, "agent"),
  root = join(import.meta.dir, "..");
const terminal = terminalDriver(
  cwd,
  {
    HOME: home,
    TMPDIR: home,
    PATH: join(root, "scripts/bun-bin") + ":" + process.env.PATH,
    PI_OFFLINE: "1",
    NO_COLOR: "1",
    PI_CODING_AGENT_DIR: agent,
    LANG: "C.UTF-8",
    SHELL: "bash",
  },
  6000,
);
const { waitFor, keys } = terminal;
function seed() {
  const sm = SessionManager.create(cwd, home);
  sm.appendMessage(user);
  sm.appendMessage(response(999_000));
  const start = sm.appendMessage(user);
  sm.appendMessage(response(30));
  sm.appendCompaction("Synthetic checkpoint", start, 900);
  sm.appendMessage(response(40));
  sm.appendMessage({ ...response(40), usage: tokens() });
  sm.appendMessage(user);
  const call = invocation("gauge");
  const source = sm.appendMessage({
    ...call,
    content: call.content.map((part) =>
      part.type === "toolCall"
        ? {
            ...part,
            arguments: { ...part.arguments, description: "Read gauge" },
          }
        : part,
    ),
  });
  sm.appendMessage({
    ...output("gauge"),
    content: [
      { type: "text", text: "PRIVATE_OUTPUT " + "readout ".repeat(256) },
    ],
  });
  sm.appendMessage(response(9960));
  sm.appendSessionInfo("Gauge study");
  sm.appendCustomEntry("pi-hand:auto-title", {});
  sm.appendMessage(user);
  const pair = required(readView(sm).pairs.get(source));
  sm.appendCustomEntry(kind, {
    v: 1,
    id: source,
    digest: pair.digest,
    action: "summary",
    text: "Calibrated gauge: 37 cm.",
  });
  sm.appendMessage(response(50));
  return required(sm.getSessionFile());
}
async function click(label: string) {
  const rows = (await waitFor(label)).split("\n");
  const y = rows.findIndex((r) => r.includes(label));
  const row = required(rows[y]);
  const x = visibleWidth(row.slice(0, row.indexOf(label))) + 2;
  keys(`\u001b[<0;${x};${y + 1}M\u001b[<0;${x};${y + 1}m`);
}
async function capture(name: string, mark: string) {
  const text = await waitFor(mark);
  console.log("FRAME " + name + "\n" + text);
  return text;
}
async function tour() {
  keys("/context", "Enter");
  await capture("list", "H History");
  keys("H");
  const drop = await capture("drop", "-9,910");
  assert(drop.includes("#1..6 of 6"));
  assert(!drop.includes("999,040"));
  assert(drop.includes("Edit recorded before #6"));
  keys("\u001b[D\u001b[D");
  await capture("burst", "#4   100 input");
  keys("\u001b[F");
  await waitFor("-9,910");
  keys("\u001b[D");
  await capture("rise", "+9,900");
  keys("Enter");
  const preview = await capture("working", "Calibrated gauge: 37 cm.");
  assert(!preview.includes("PRIVATE_OUTPUT"));
  terminal.resize(56, 22);
  await Bun.sleep(140);
  await capture("narrow", "Calibrated gauge: 37 cm.");
  await click("Esc Back");
  await capture("point", "+9,900");
  await click("Home");
  await waitFor("#1   70 input");
  keys("\u001b[C");
  await capture("checkpoint", "#2   80 input   not compared");
  keys("\u001b[C");
  await capture("gap", "#3   Unknown");
  keys("Escape");
  await capture("back", "H History");
  await filteredTour();
}
async function filteredTour() {
  keys("/", "USER_MARK", "Enter");
  await waitFor("USER_MARK");
  await Bun.sleep(100);
  keys("H");
  await waitFor("-9,910");
  keys("\u001b[D");
  const filtered = await capture("filtered", "+9,900");
  assert(filtered.includes("search"));
  assert(!filtered.includes("Enter Preview"));
  assert(!filtered.includes("USER_MARK"));
  terminal.resize(34, 14);
  await Bun.sleep(150);
  const tiny = await capture("minimum", "All · search  Input+cache");
  assert(!tiny.includes("USER_MARK"));
  terminal.resize(56, 22);
  await waitFor("Input incl. cache");
  keys("Escape");
  await waitFor("H History");
  keys("Escape");
  await waitFor("/ USER_MARK", true);
  keys("b");
  await waitFor("Working heat");
  keys(" ");
  await waitFor("1 marked");
  await click("H History");
  await capture("hive-chart", "-9,910");
  keys("Escape");
  await capture("hive-back", "1 marked");
  keys("c");
  await waitFor("1 marked", true);
  keys("Escape");
  await waitFor("Esc Close");
  keys("Escape");
  await waitFor("H History", true);
  terminal.resize(108, 28);
  await Bun.sleep(160);
}
async function run(file: string, show: boolean) {
  requests.length = 0;
  terminal.start(
    [
      process.execPath,
      join(root, "tui/main.ts"),
      "--no-mcp",
      "--no-extensions",
      "--provider",
      "localtest",
      "--model",
      "fixture",
      "--session",
      file,
    ],
    108,
    28,
  );
  try {
    await terminal.ready();
    if (show) {
      await tour();
    }
    assert.equal(requests.length, 0);
    fixture.reply = "Finished verification";
    keys("verify", "Enter");
    await waitFor(fixture.reply);
    assert.equal(requests.length, 1);
    return structuredClone(requests[0]);
  } finally {
    terminal.close();
  }
}
try {
  await mkdir(cwd);
  await mkdir(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  await configure(agent, false, 100_000);
  const file = seed(),
    copy = join(home, "copy.jsonl");
  await copyFile(file, copy);
  const before = await run(file, false);
  const after = await run(copy, true);
  assert.deepEqual(after, before);
  assert.match(JSON.stringify(after), /Calibrated gauge/);
  assert.doesNotMatch(JSON.stringify(after), /PRIVATE_OUTPUT/);
  console.log("Matched loopback bodies");
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
