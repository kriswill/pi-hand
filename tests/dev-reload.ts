// Exercise real source edits only inside a disposable copy of the checkout.
import assert from "node:assert/strict";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { continuation } from "../tui/dev-handoff.ts";
import { devLauncher } from "../scripts/dev-launcher.ts";
import { configure, fixture, requests, server } from "./fixture.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "hand-reload-")));
const cwd = join(home, "project"),
  agent = join(home, "agent"),
  socket = join(home, "socket");
const copy = join(home, "checkout"),
  modules = join(home, "dev/node_modules");
const launcher = join(modules, ".bin/pi-hand"),
  session = join(home, "my session.jsonl");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: `${home}/.local/bin:${process.env.PATH}`,
  LANG: "C.UTF-8",
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
  SHELL: Bun.which("bash")!,
  CLIENT: launcher,
};
function tm(...args: Array<string>) {
  const p = Bun.spawnSync(["tmux", "-S", socket, "-f", "/dev/null", ...args], {
    cwd,
    env,
  });
  assert.equal(p.exitCode, 0, p.stderr.toString());
  return p.stdout.toString();
}
const screen = () => tm("capture-pane", "-p");
async function wait(text: string, absent = false) {
  for (let i = 0; i < 180; i++) {
    const view = screen();
    if (view.includes(text) !== absent) {
      return view;
    }
    await Bun.sleep(60);
  }
  throw Error(`Expected ${absent ? "no " : ""}${text}: ${screen()}`);
}
const submit = (text: string) => tm("send-keys", text, "Enter");
// The old screen can briefly show a prior receipt with no pending notice.
// Count restored receipts, not reconnects, and inspect text and color in one frame.
let generation = 0;
async function restored(after?: string) {
  const tag = `[restart ${++generation}]`;
  let pane = "";
  for (let i = 0; i < 180; i++) {
    const frame = tm("capture-pane", "-pe");
    pane = stripTerminalSequences(frame);
    const receipt = pane.split("\n").find((line) => line.includes(tag));
    if (receipt && !pane.includes("reload pending")) {
      assert.match(
        receipt,
        / ╰─ ♻ Reloaded TypeScript · session restored in \d+\.\ds/,
      );
      assert.match(
        frame.split("\n").find((line) => line.includes(tag))!,
        /38;2;48;220;125m♻/,
      );
      if (after) {
        const index = pane.lastIndexOf(after);
        assert.ok(index >= 0 && index < pane.indexOf(tag), pane);
      }
      return;
    }
    await Bun.sleep(60);
  }
  throw Error(`Missing fresh reload receipt ${tag}: ${pane}`);
}

try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  await mkdir(copy);
  await mkdir(join(modules, ".bin"), { recursive: true });
  for (const name of [
    "package.json",
    "src",
    "tui",
    "scripts",
    "tests/fixture.ts",
    "tests/node-loopback.ts",
  ]) {
    await cp(join(import.meta.dir, "..", name), join(copy, name), {
      recursive: true,
    });
  }
  await symlink(
    join(import.meta.dir, "../node_modules"),
    join(copy, "node_modules"),
  );
  // Stretch only the selected shutdown so the test can inject terminal input
  // after the final idle probe, not into Pi's normal message queue.
  const transport = join(copy, "tui/rpc.ts");
  const rpcSource = await readFile(transport, "utf8");
  const closeAnchor = "    closing = true;\n    child.stdin.end();";
  assert.ok(rpcSource.includes(closeAnchor), "missing RPC shutdown hook");
  await writeFile(
    transport,
    rpcSource.replace(
      closeAnchor,
      `
    if (require("node:fs").existsSync("delay-close")) {
      require("node:fs").renameSync("delay-close", "closing-now");
      const release = setInterval(() => {
        if (!require("node:fs").existsSync("release-close")) return;
        clearInterval(release);
        close();
      }, 20);
      return;
    }
    ${closeAnchor}`,
    ),
  );
  const devProfile = join(copy, "scripts/dev-profile.ts");
  const profileSource = await readFile(devProfile, "utf8");
  const startAnchor = "setupStandalone(pi, true);";
  assert.ok(profileSource.includes(startAnchor), "missing dev profile hook");
  await writeFile(
    devProfile,
    `import { existsSync, renameSync } from "node:fs";\n` +
      profileSource.replace(
        startAnchor,
        `${startAnchor}
      pi.on("session_start", async () => {
        if (!existsSync("delay-start")) return;
        renameSync("delay-start", "starting-now");
        while (!existsSync("release-start")) await new Promise(resolve => setTimeout(resolve, 20));
      });`,
      ),
  );
  // Tag receipt creation, not render calls. The copied client still renders
  // the actual timing and colors; reconnects without a restart have no receipt.
  const view = join(copy, "tui/view.ts");
  const source = await readFile(view, "utf8");
  const hook = "reloaded(restored: boolean, elapsedMs: number) {";
  const timing = "const full = ` ${label}${timing}`;";
  assert.ok(
    source.includes(hook) && source.includes(timing),
    "missing receipt hooks",
  );
  await writeFile(
    view,
    source
      .replace(
        hook,
        `${hook}
    const fs = require("node:fs");
    fs.appendFileSync("restart-count", "x");
    const generation = fs.statSync("restart-count").size;`,
      )
      .replace(
        timing,
        "const full = ` ${label}${timing} [restart ${generation}]`;",
      ),
  );
  devLauncher(modules, copy);
  await mkdir(join(home, ".local/bin"), { recursive: true });
  await symlink(launcher, join(home, ".local/bin/pi-hand-dev"));
  await writeFile(join(cwd, "sample.txt"), "before");
  const cmd =
    'bun "$CLIENT" --no-mcp --no-extensions --workspace --provider localtest --model fixture --session "$HOME/my session.jsonl"';
  tm(
    "new-session",
    "-d",
    "-x",
    "115",
    "-y",
    "40",
    `${cmd}; echo EXIT=$?; exec bash --norc`,
  );
  await wait("fixture · off");
  assert.match(tm("capture-pane", "-pe"), /38;2;179;139;255m/);
  fixture.reply = "ORIGINAL RESPONSE";
  submit("original user message");
  await wait("Worked for");
  assert.match(JSON.stringify(requests[0]!.messages[0]), /pi-hand:reload/);
  const header = async () =>
    JSON.parse((await readFile(session, "utf8")).split("\n")[0]!).id;
  const id = await header();
  submit("/reload");
  await wait("Manual reload");
  await restored();
  assert.equal(await header(), id);
  assert.ok(screen().includes("ORIGINAL RESPONSE"));
  assert.equal(requests.length, 1);
  const profile = join(copy, "src/profile.ts");
  const original = await readFile(profile, "utf8");
  await writeFile(profile, "export const invalid = ;");
  await wait("Reload failed: source did not build");
  assert.ok(screen().includes("ORIGINAL RESPONSE"));
  tm("send-keys", "UNSENT DRAFT");
  await writeFile(
    profile,
    original.replace("a terminal harness", "EDIT_MARK a terminal harness"),
  );
  await wait("Source changed");
  await Bun.sleep(650);
  assert.ok(screen().includes("UNSENT DRAFT"));
  assert.ok(screen().includes("reload pending · clear draft"));
  tm("send-keys", "C-c");
  await restored();
  assert.equal(requests.length, 1);
  fixture.bashCall = {
    description: "Restart live harness",
    command: "pi-hand:reload",
  };
  fixture.repeat = 2;
  fixture.reply = "MODEL FINISHED";
  submit("request restart");
  await wait("Model requested reload");
  await restored();
  assert.match(JSON.stringify(requests[1]!.messages[0]), /EDIT_MARK/);
  assert.match(JSON.stringify(requests[2]!.messages.at(-1)), /Reload queued/);
  assert.equal(requests.length, 3);
  assert.equal(await header(), id);
  assert.ok(screen().includes("MODEL FINISHED"));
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
  tm("resize-window", "-x", "72", "-y", "14");
  await wait("original user message", true);
  assert.match(await wait("● Thinking…"), thinking);
  tm("send-keys", "-l", "\u001b[<64;5;3M");
  await wait("┆", true);
  assert.equal((await wait("● Thinking…")).split("● Thinking…").length, 2);
  tm("send-keys", "-l", "\u001b[<65;5;3M");
  assert.match(await wait("┆"), thinking);
  tm("resize-window", "-x", "115", "-y", "40");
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
  const note = "Handoff after reload: CHANGE APPLIED; verify the result.";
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
  generation++; // The continuation already completed the first restart.
  assert.match(
    tm("capture-pane", "-pe"),
    /38;2;98;205;227[^m]*m.*?↻ \[Self-prompt\]/,
  );
  await wait("Model requested reload");
  await restored();
  assert.equal(
    (await wait("↻ [Self-prompt]")).split("[Self-prompt]").length - 1,
    1,
  );
  assert.equal(requests.length, 7);
  const resumed = requests[5]!.messages;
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
    tm("send-keys", marker, key);
    await wait("1 queued");
    await Bun.sleep(650);
    assert.ok(screen().includes("reload pending"));
    fixture.hold = undefined;
    release();
    await restored(marker);
    assert.equal(await header(), id);
    assert.equal(requests.length, start + 2);
    assertOnce(JSON.stringify(requests.at(-1)!.messages));
    assertOnce(await readFile(session, "utf8"));
    fixture.reply = `Restored ${key} probe`;
    submit(`check ${key} history`);
    await wait(fixture.reply);
    assert.equal(requests.length, start + 3);
    assertOnce(JSON.stringify(requests.at(-1)!.messages));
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
  tm("send-keys", "discard this", "C-c");
  tm("send-keys", "-l", `\u001b[200~${late}\u001b[201~`);
  tm("send-keys", "Enter", "C-d");
  await wait("Holding unsent draft");
  await writeFile(join(cwd, "release-close"), "");
  await wait("Unsent draft");
  await wait("clear draft");
  assert.ok(screen().includes(late));
  assert.ok(!screen().includes("discard this"));
  assert.equal(requests.length, beforeLate);
  assert.ok(!(await readFile(session, "utf8")).includes(late));
  fixture.reply = "Late draft delivered";
  tm("send-keys", "Enter");
  await restored(late);
  assert.equal(requests.length, beforeLate + 1);
  assert.equal(JSON.stringify(requests.at(-1)!.messages).split(late).length, 2);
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
  tm("send-keys", "clear this", "C-c", "/quit", "Enter", "C-d");
  await wait("Holding unsent draft");
  await writeFile(join(cwd, "release-start"), "");
  await restored("startup race");
  await wait("Dev handoff cancelled by incoming text");
  assert.ok((await wait("Unsent draft")).includes("/quit"));
  assert.equal(requests.length, preStart + 1);
  tm("send-keys", "C-c");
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
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${cmd.replace('--session "$HOME/my session.jsonl"', "--no-session --no-tools")}; echo EXIT=$?; exec bash --norc`,
  );
  await wait("fixture · off");
  submit("/reload");
  await wait("Unsupported command");
  fixture.reply = "TRANSIENT";
  submit("no dev hook");
  await wait("TRANSIENT");
  assert.doesNotMatch(
    JSON.stringify(requests.at(-1)!.messages[0]),
    /pi-hand:reload|Development mode/,
  );
  submit("/quit");
  await wait("EXIT=0");
  // Saved dev sessions still support /reload with Bash disabled, but the
  // model must not see the restart command or gain access to any tools.
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${cmd} --no-tools; echo EXIT=$?; exec bash --norc`,
  );
  await wait("fixture · off");
  fixture.reply = "RESTRICTED";
  submit("no tools");
  await wait("RESTRICTED");
  await wait("Worked for");
  const restricted = requests.at(-1)!;
  assert.match(JSON.stringify(restricted.messages[0]), /Development mode/);
  assert.doesNotMatch(JSON.stringify(restricted.messages[0]), /pi-hand:reload/);
  assert.equal(restricted.tools?.length ?? 0, 0);
  submit("/reload");
  await wait("Manual reload");
  await restored();
  submit("/hand");
  await wait("pi-hand on · tools: none");
  submit("/quit");
  await wait("EXIT=0");
  await configure(agent, true, 100_000, true);
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${cmd.replace("my session", "telemetry")} --no-tools; echo EXIT=$?; exec bash --norc`,
  );
  await wait("fixture · off");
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
  const tail = () => requests.at(-1)!.messages.at(-1)!;
  assert.equal(tail().role, "system");
  assert.match(tail().content, /elapsed \d+s \| run \d+s\]$/);
  const turn = Number(tail().content.match(/turn (\d+)/)![1]);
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
  assert.ok(tail().content.startsWith(`${marker}${turn + 1} |`));
  assert.ok(
    !JSON.stringify(requests.at(-1)!.messages.slice(0, -1)).includes(marker),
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
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `pi-hand-dev --no-mcp --no-extensions --provider localtest --model fixture; echo EXIT=$?; exec bash --norc`,
  );
  await wait("fixture · off");
  fixture.reply = "SHORT RESUME ANSWER";
  submit("short resume test");
  await wait("Worked for");
  assert.ok(tail().content.startsWith(marker));
  const before = requests.length;
  submit("/quit");
  await wait("EXIT=0");
  const hint = tm("capture-pane", "-pJ").trim().split("\n")[0]!;
  assert.match(hint, /^pi-hand-dev --resume [0-9a-f]{8}$/);
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${hint}; echo EXIT=$?; exec bash --norc`,
  );
  await wait("SHORT RESUME ANSWER");
  await wait("Loading session", true);
  assert.equal(requests.length, before);
  submit("/hand telemetry");
  await wait("telemetry per call");
  submit("/quit");
  await wait("EXIT=0");
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${hint} --no-hand-telemetry --hand-read-only --hand-confirm-edits; echo EXIT=$?; exec bash --norc`,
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
  const currentPrompt = requests
    .at(-1)!
    .messages.findLast((m) => m.role === "system");
  assert.match(JSON.stringify(currentPrompt), /Read-only metadata/);
  assert.doesNotMatch(JSON.stringify(currentPrompt), /Choose obsolete/);
  assert.equal(requests.length, before + 1);
  assert.ok(!JSON.stringify(requests.at(-1)).includes(marker));
  submit("/quit");
  await wait("EXIT=0");
  assert.equal(
    tm("capture-pane", "-pJ").trim().split("\n")[0],
    `${hint} --no-hand-telemetry --hand-read-only --hand-confirm-edits`,
  );
  await rm(join(agent, "models.json"));
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    'bun "$CLIENT" --no-extensions --no-tools; echo EXIT=$?; exec bash --norc',
  );
  await wait("No model selected");
  submit("/reload");
  await wait("♻ Reloaded TypeScript in ");
  submit("/login");
  await wait("Anthropic Claude Pro/Max");
  tm("send-keys", "Escape");
  await wait("Anthropic Claude Pro/Max", true);
  submit("/quit");
  await wait("EXIT=0");
  console.log(
    "Dev reload: manual, source edit, deferred draft, queued steering and follow-up, and model restart without replay passed.",
  );
} finally {
  try {
    tm("kill-server");
  } catch {
    /* not started */
  }
  server.stop(true);
  await rm(home, { recursive: true, force: true });
}
