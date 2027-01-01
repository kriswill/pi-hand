// Settings in the published package: the real client in a terminal, real Pi and
// captured request bodies. Runs Node and Bun side by side.
//   bun run pack:npm && bun tests/packaged-settings.ts [node|bun|quick]
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  agent,
  at,
  closeTrap,
  env,
  home,
  launcher,
  parserLoads,
  personal,
  plant,
  project,
  run,
  settings,
  strays,
  unisolated,
  write,
} from "./packaged-workspace.ts";
import type { Runtime } from "./packaged-workspace.ts";
import {
  configure,
  fixture,
  messageText,
  requests,
  server,
} from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { required } from "./required.ts";
import { terminalDriver } from "./terminal-driver.ts";

const builtIn =
  "Keep the evidence you need. Set aside output that no longer helps.";
const system = (r: RequestBody) => messageText(required(r.messages[0]));
const shown = (r = required(requests.at(-1))) =>
  /pictx · Working context\n(.*)\n/u.exec(system(r))?.[1] ?? "none";
const model = ["--provider", "localtest", "--model", "fixture", "--no-mcp"];
const reset = () => {
  rmSync(at(".config"), { recursive: true, force: true });
  rmSync(at(".local"), { recursive: true, force: true });
  parserLoads();
};

type Launch = {
  command: Array<string>;
  cwd: string;
  args?: Array<string>;
  more?: NodeJS.ProcessEnv;
};
// One client in its own terminal, closed again whatever happens.
async function client(
  { command, cwd, args = [], more = {} }: Launch,
  steps: (terminal: ReturnType<typeof terminalDriver>) => Promise<void>,
) {
  const terminal = terminalDriver(cwd, { ...env, ...more }, 15_000);
  terminal.start([...command, ...model, ...args], 120, 40);
  try {
    await terminal.ready();
    await steps(terminal);
  } finally {
    terminal.close();
  }
}
type Terminal = ReturnType<typeof terminalDriver>;
let replies = 0;
async function send(terminal: Terminal, text: string) {
  const count = requests.length;
  fixture.reply = `REPLY ${++replies}.`;
  terminal.keys(text, "Enter");
  await terminal.waitFor(fixture.reply);
  assert.equal(requests.length, count + 1);
  return shown();
}
async function quit(terminal: Terminal) {
  terminal.keys("/quit", "Enter");
  await terminal.exited;
}

// Nothing here opens a terminal, a session or a connection.
function quick(runtime: Runtime) {
  const command = launcher(runtime);
  const { dir, file } = project();
  const nested = join(dir, "nested");
  reset();
  const show = (args: Array<string> = [], cwd = dir, more = {}) =>
    run(command, ["config", "show", ...args], cwd, more);
  const none = show();
  assert.equal(none.code, 0, none.text);
  assert.match(none.text, /project +none .*in this folder/u);
  for (const flag of ["--help", "--version", "--doctor"]) {
    assert.equal(run(command, [flag], dir).code, 0, flag);
  }
  assert.deepEqual(parserLoads(), [], "nothing to parse");

  write(personal, settings("PRIVATE personal"));
  write(file, settings("PRIVATE project"));
  write(join(dir, "trial.toml"), settings("Trial."));
  write(join(nested, "other.toml"), settings("Other."));
  const layered = show();
  assert.match(layered.text, /personal +used/u);
  assert.match(layered.text, /project +blocked.*\n +.*not approved/u);
  assert.match(layered.text, /introduction +\d+ characters +personal/u);
  assert.match(layered.text, /Effective settings · [0-9a-f]{12}/u);
  assert.doesNotMatch(layered.text, /PRIVATE/u);
  assert.equal(new Set(parserLoads()).size, runtime === "node" ? 1 : 0);
  // The project is the launch folder. Its parent's file is never found, not
  // even at the root of the repository around it.
  mkdirSync(join(dir, ".git"));
  assert.match(show([], nested).text, /project +none/u);
  const chosen = show(["--config", "../trial.toml"], nested, {
    PI_HAND_CONFIG: "other.toml",
  });
  assert.ok(chosen.text.includes(join(dir, "trial.toml")), chosen.text);
  assert.match(chosen.text, /--config overrides PI_HAND_CONFIG/u);
  const inherited = show([], nested, { PI_HAND_CONFIG: "other.toml" });
  assert.ok(inherited.text.includes(join(nested, "other.toml")));

  for (const [args, reason] of [
    [["--config", "none.toml"], "file not found. Nothing was started."],
    [["--hand-settings", "{}"], "--hand-settings is internal"],
    [["--no-session", "--config=trial.toml"], "needs a saved session"],
    [["config", "get"], "config get needs a name: guide,"],
  ] as const) {
    const refused = run(command, [...args], dir);
    assert.equal(refused.code, 1);
    assert.ok(refused.text.includes(reason), refused.text);
  }
  for (const [args, said] of [
    [["config", "set", "edits", "confirm"], /^Changed .*\nedits: confirm\n/u],
    [["config", "get", "edits"], /^confirm\n$/u],
    [["config", "unset", "edits"], /\nThe value is auto \(built in\)\./u],
  ] as const) {
    const { code, text } = run(command, [...args], dir);
    assert.equal(code, 0, text);
    assert.match(text, said);
  }
  assert.ok(!existsSync(join(agent, "sessions")), "no session was started");
  assert.ok(!existsSync(at(".local/state/pi-hand")), "nothing was saved");
  hostileReport(runtime);
  assert.equal(requests.length, 0);
  console.log(runtime, "QUICK");
}
function hostileReport(runtime: Runtime) {
  const { dir } = project();
  plant(dir);
  const { code, text } = run(launcher(runtime), ["config", "show"], dir);
  assert.equal(code, 0, text);
  assert.doesNotMatch(text, /evil/u);
  assert.ok(text.includes(personal));
  assert.ok(!existsSync(join(dir, "ran")), "bunfig.toml must not run code");
  unprintable(runtime);
  if (runtime === "bun") {
    // Run directly, Bun has already obeyed the folder. Read nothing.
    const direct = run(unisolated, ["config", "show"], dir);
    assert.equal(direct.code, 1);
    assert.match(direct.text, /settings are off\. Bun ran .*--no-env-file/u);
    assert.doesNotMatch(direct.text, /evil/u);
  }
}

// A command that a terminal could misread is not shown, and the report says so.
function unprintable(runtime: Runtime) {
  const { dir, file } = project(null);
  write(file, settings("Theirs."));
  const more = { PI_CODING_AGENT_DIR: at("pro\u001bfile") };
  const { text } = run(launcher(runtime), ["config", "show"], dir, more);
  assert.match(
    text,
    /cannot be shown safely, because its path or the Pi profile’s contains a control/u,
  );
  assert.doesNotMatch(text, /cli\.js|run pi here/u);
}

async function defaults(runtime: Runtime) {
  reset();
  const { dir } = project();
  await client({ command: launcher(runtime), cwd: dir }, async (terminal) => {
    assert.equal(await send(terminal, "Check the quay."), builtIn);
    assert.doesNotMatch(system(required(requests.at(-1))), /Development mode/u);
    await quit(terminal);
  });
  assert.deepEqual(parserLoads(), [], "no file, no parser");
  console.log(runtime, "DEFAULT inline guidance, no parser loaded");
}
async function personalOnly(runtime: Runtime) {
  reset();
  write(personal, settings("First wording."));
  const { dir } = project();
  await client({ command: launcher(runtime), cwd: dir }, async (terminal) => {
    assert.equal(await send(terminal, "Check the quay."), "First wording.");
    write(personal, settings("Second wording."));
    assert.equal(await send(terminal, "Continue."), "Second wording.");
    write(personal, "broken = SENTINEL");
    assert.equal(await send(terminal, "Continue."), "Second wording.");
    await terminal.waitFor("Keeping the last valid settings", false, true);
    terminal.keys("/hand", "Enter");
    await terminal.waitFor("latest edit invalid", false, true);
  });
  // The client checks the files, then Pi reads them. One load in each process.
  const loads = parserLoads();
  assert.equal(loads.length, runtime === "node" ? 2 : 0);
  assert.equal(new Set(loads).size, loads.length);
  assert.doesNotMatch(JSON.stringify(requests), /SENTINEL|config\.toml/u);
  console.log(
    runtime,
    "PERSONAL edit at next turn; parser loads",
    loads.length,
  );
}
async function projectLayer(runtime: Runtime) {
  reset();
  write(personal, settings("Mine."));
  const { dir, file } = project();
  write(file, settings("Theirs."));
  await client({ command: launcher(runtime), cwd: dir }, async (terminal) => {
    const { keys, waitFor } = terminal;
    const count = requests.length;
    keys("/image checks.png", "Enter");
    await waitFor("checks.png");
    keys("Check the quay.", "Enter");
    await waitFor("Use this project’s pi-hand settings?");
    keys("Escape");
    const held = await waitFor("restored image");
    assert.match(held, /Check the quay\./u);
    assert.match(held, /dismissed\. Nothing was sent/u);
    assert.equal(requests.length, count, "a dismissed draft is not sent");
    // The draft is back before the client's refresh is over. Enter sends again
    // once the hint is there.
    await waitFor("? for shortcuts");
    fixture.reply = "DECLINED.";
    keys("Enter");
    await waitFor("Introduction: Theirs.");
    keys("1", "Enter");
    await waitFor("DECLINED.");
    assert.equal(shown(), "Mine.");
    assert.match(
      JSON.stringify(requests.at(-1)?.messages),
      /Check the quay\..*image_url/u,
    );
    write(file, settings("Newer."));
    fixture.reply = "APPROVED.";
    keys("Continue.", "Enter");
    await waitFor("Introduction: Newer.");
    keys("2", "Enter");
    await waitFor("APPROVED.");
    assert.equal(shown(), "Newer.");
    assert.equal(requests.length, count + 2);
  });
  // The approval was saved, and never applies without Pi's own trust.
  await client({ command: launcher(runtime), cwd: dir }, async (terminal) => {
    assert.equal(await send(terminal, "Check again."), "Newer.");
  });
  write(join(agent, "trust.json"), "{}");
  await client({ command: launcher(runtime), cwd: dir }, async (terminal) => {
    assert.equal(await send(terminal, "Check again."), "Mine.");
    await terminal.waitFor("no saved Pi trust", false, true);
  });
  console.log(runtime, "PROJECT dismissed, declined, approved, untrusted");
}
// An npm user may have no pi command. What pi-hand prints must open its own Pi
// with the same profile, and /trust there must be enough for the open session.
async function trustOwnPi(runtime: Runtime) {
  reset();
  const profile = at(`Zoë's ${runtime} profile`);
  mkdirSync(profile);
  await configure(profile);
  const { dir, file } = project(null);
  plant(dir);
  write(file, settings("Theirs."));
  const command = launcher(runtime),
    more = { PI_CODING_AGENT_DIR: profile };
  const show = () => run(command, ["config", "show"], dir, more).text;
  const printed = required(
    /no saved Pi trust for this folder; run (.+) here and use \/trust/u.exec(
      show(),
    )?.[1],
  );
  assert.ok(printed.startsWith("PI_CODING_AGENT_DIR='"), printed);
  assert.equal(
    printed.includes("' --no-env-file --config=/dev/null '"),
    runtime === "bun",
  );
  await client({ command, cwd: dir, more }, async (terminal) => {
    assert.equal(await send(terminal, "Check the quay."), builtIn);
    // Wrapped lines break a pasted command, so the session names the report.
    const notice = await terminal.waitFor("config show", false, true);
    assert.ok(!notice.includes("cli.js"), notice);
    assert.match(
      notice.replaceAll(/\s+/gu, " "),
      /add config show to the command that starts pi-hand here, with the same PI_CODING_AGENT_DIR, to see how to save it/u,
    );
    // A new shell: nothing but the printed text selects the profile.
    const pi = terminalDriver(dir, env, 15_000);
    try {
      pi.start(printed, 120, 40);
      await pi.waitFor("Pi can explain its own features");
      pi.keys("/trust", "Enter");
      await pi.waitFor("Saved decision: none");
      pi.keys("Enter");
      await pi.waitFor("Saved trust decision: trusted.");
    } finally {
      pi.close();
    }
    fixture.reply = "TRUSTED.";
    terminal.keys("Continue.", "Enter");
    await terminal.waitFor("Introduction: Theirs.");
    terminal.keys("2", "Enter");
    await terminal.waitFor("TRUSTED.");
    assert.equal(shown(), "Theirs.");
  });
  assert.match(show(), /project +used/u);
  assert.ok(!existsSync(join(dir, "ran")), "bunfig.toml must not run code");
  console.log(runtime, "TRUST saved in the Pi that pi-hand names");
}
async function selected(runtime: Runtime) {
  reset();
  write(personal, settings("Mine."));
  const { dir } = project();
  const nested = join(dir, "nested");
  const trial = write(join(dir, "trial.toml"), settings("Trial."));
  write(join(nested, "other.toml"), settings("Other."));
  const more = { PI_HAND_CONFIG: "other.toml" };
  const command = launcher(runtime);
  const inherited = { command, cwd: nested, more };
  await client(inherited, async (terminal) => {
    assert.equal(await send(terminal, "Check the quay."), "Other.");
  });
  const quoted = [...command, ...model, "--config", "../trial.toml"];
  const terminal = terminalDriver(nested, { ...env, ...more }, 15_000);
  try {
    terminal.start(`${quoted.join(" ")}; echo EXIT=$?; sleep 30`, 200, 40);
    await terminal.ready();
    assert.equal(await send(terminal, "Check the quay."), "Trial.");
    terminal.keys("/quit", "Enter");
    const end = await terminal.waitFor("EXIT=0");
    const line = end.replaceAll("\n", "");
    const hint = required(/ resume (\w+).*?--config '(.*?)'/u.exec(line));
    assert.equal(hint[2], trial);
    const args = ["--resume", required(hint[1]), "--config", trial];
    await client({ command, cwd: nested, args }, async (resumed) => {
      assert.equal(await send(resumed, "Continue."), "Trial.");
    });
  } finally {
    terminal.close();
  }
  console.log(runtime, "SELECTED --config over PI_HAND_CONFIG, resumed");
}
async function hostile(runtime: Runtime) {
  reset();
  write(personal, settings("Mine."));
  const { dir } = project();
  const names = plant(dir);
  const command = names.map((name) => `${name}=\${${name}-unset}`).join(" ");
  await client({ command: launcher(runtime), cwd: dir }, async (terminal) => {
    const count = requests.length;
    fixture.sequence = [
      { command: `echo ${command} HOME=$HOME`, description: "Read variables" },
    ];
    fixture.repeat = count + 1;
    fixture.reply = "PROBED.";
    terminal.keys("Check the quay.", "Enter");
    await terminal.waitFor("PROBED.");
    fixture.sequence = undefined;
    assert.equal(shown(), "Mine.");
    const output = messageText(
      required(requests.at(-1)?.messages.findLast((m) => m.role === "tool")),
    );
    const expected = names.map((name) => `${name}=unset`).join(" ");
    assert.ok(output.includes(`${expected} HOME=${home}`), output);
  });
  assert.ok(!existsSync(join(dir, "ran")));
  assert.ok(!existsSync(join(dir, "evil/sessions")));
  if (runtime === "bun") {
    await withoutIsolation();
  }
  console.log(runtime, "HOSTILE .env and bunfig.toml ignored");
}
// The session still works, as before settings existed, and says why.
async function withoutIsolation() {
  const { dir } = project();
  write(personal, settings("Mine."));
  await client({ command: unisolated, cwd: dir }, async (terminal) => {
    assert.equal(await send(terminal, "Check the quay."), "none");
    await terminal.waitFor("pi-hand settings are off", false, true);
    await terminal.waitFor("--no-env-file", false, true);
  });
}
// A session keeps its own folder, whatever folder pi-hand was started in.
async function moved(runtime: Runtime) {
  reset();
  write(personal, settings("Mine."));
  const here = project(),
    away = project();
  write(here.file, settings("Here."));
  write(away.file, settings("Away."));
  const command = launcher(runtime);
  const other = join(home, `away-${runtime}.jsonl`),
    own = join(home, `own-${runtime}.jsonl`);
  const session = (cwd: string, args: Array<string>, text: string) =>
    client({ command, cwd, args }, async (terminal) => {
      const { keys, waitFor } = terminal;
      fixture.reply = `SAVED ${text}`;
      keys("Check the quay.", "Enter");
      await waitFor(`Introduction: ${text}`);
      keys("2", "Enter");
      await waitFor(`SAVED ${text}`);
      assert.equal(shown(), text);
    });
  await session(away.dir, ["--session", other], "Away.");
  await session(here.dir, ["--session", own], "Here.");
  write(
    join(agent, "extensions/goto.ts"),
    `export default (pi) => pi.registerCommand("goto", {
      description: "Switch session",
      handler: async (path, ctx) => { await ctx.switchSession(path.trim()); },
    });`,
  );
  try {
    const args = ["--session", other];
    await client({ command, cwd: here.dir, args }, async (terminal) => {
      assert.equal(await send(terminal, "Resumed elsewhere."), "Mine.");
      await terminal.waitFor("works in another folder", false, true);
      for (const [path, text, mark] of [
        [own, "Here.", "SAVED Here."],
        [other, "Mine.", "SAVED Away."],
      ] as const) {
        terminal.keys(`/goto ${path}`, "Enter");
        await terminal.waitFor(mark);
        await terminal.ready();
        assert.equal(await send(terminal, `Now ${text}`), text);
      }
    });
  } finally {
    rmSync(join(agent, "extensions"), { recursive: true });
  }
  console.log(runtime, "MOVED by --session and by an in-client switch");
}
async function reminders(runtime: Runtime) {
  reset();
  write(personal, '[pictx.reminders]\n20 = "Look back with pictx."\n');
  const { dir } = project();
  await configure(agent, false, 100_000, true);
  fixture.usage = true;
  const command = launcher(runtime);
  const args = ["--hand-telemetry"];
  await client({ command, cwd: dir, args }, async (terminal) => {
    fixture.nextInput = 100;
    await send(terminal, "Check the quay.");
    fixture.nextInput = 25_000;
    await send(terminal, "Continue.");
    await send(terminal, "Continue.");
    const last = required(requests.at(-1)?.messages.at(-1));
    assert.match(messageText(last), /estimated context 25\.0%\] Keep future/u);
  });
  await client({ command, cwd: dir }, async (terminal) => {
    await send(terminal, "Check the quay.");
    await terminal.waitFor(
      "reminders unavailable: telemetry is off; start with --hand-telemetry",
      false,
      true,
    );
  });
  fixture.usage = false;
  console.log(runtime, "REMINDERS sent, or one local warning");
}

async function full(runtime: Runtime) {
  await configure(agent);
  quick(runtime);
  for (const step of [
    defaults,
    personalOnly,
    projectLayer,
    trustOwnPi,
    selected,
    hostile,
    moved,
    reminders,
  ]) {
    await step(runtime);
  }
  console.log(runtime, "COMPLETE_PACKAGED", requests.length, "requests");
}
const [mode] = process.argv.slice(2);
try {
  if (mode === "node" || mode === "bun") {
    await full(mode);
  } else if (mode === "quick") {
    quick("node");
    quick("bun");
    console.log("COMPLETE_PACKAGED_QUICK");
  } else {
    const file = import.meta.path;
    const parts = ["node", "bun"].map((runtime) =>
      Bun.spawn([process.execPath, file, runtime], {
        stdio: ["ignore", "inherit", "inherit"],
      }),
    );
    const codes = await Promise.all(parts.map((part) => part.exited));
    assert.deepEqual(codes, [0, 0]);
    console.log("COMPLETE_PACKAGED");
  }
  assert.deepEqual(strays, [], "only the loopback fixture may be contacted");
} finally {
  closeTrap();
  await server.stop(true);
  rmSync(home, { recursive: true, force: true });
}
