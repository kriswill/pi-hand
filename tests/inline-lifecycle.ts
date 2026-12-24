import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { home, scratch, turn, copy } from "./dev-receipts-workspace.ts";
import { promptFor } from "./context-rpc.ts";
import { rpcTurn } from "./pictx-rpc.ts";
import { rpcTransport } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { parseLaunch, standaloneArgs } from "../tui/launch.ts";
import {
  configure,
  fixture,
  requests,
  server,
  messageText,
} from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { required } from "./required.ts";
import { opening } from "../dev/inline-guide.ts";
const agent = join(home, "agent"),
  cwd = join(home, "checkout"),
  dir = join(home, ".config/pi-hand"),
  claims = join(home, ".local/state/pi-hand/reminders");
const env = {
  HOME: home,
  PATH: process.env.PATH,
  TMPDIR: scratch,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
  npm_config_offline: "true",
};
const bin = join(cwd, "scripts/bun-bin/pi");
const file = (name: string) => join(home, name + ".jsonl");
function flags(args: Array<string>) {
  return [
    "-e",
    join(cwd, "scripts/dev-profile.ts"),
    ...standaloneArgs({ ...parseLaunch(args, ""), cwd, env, bin }),
  ];
}
const settings = (text: string) =>
  writeFileSync(join(dir, "config.toml"), text, { mode: 0o600 });
const levelText = `[pictx.reminders]
"20"="Twenty cue."
"40"="Forty cue."
"60"="Sixty cue."
"70"="Seventy cue."`;
const config = (label: string) =>
  `[pictx]\nintroduction="${label}"\n${levelText}`;
const log = (label: string, data: unknown) =>
  console.log(label, JSON.stringify(data));
const systems = (r: RequestBody) =>
  r.messages
    .filter((m) => m.role === "system" || m.role === "developer")
    .map(messageText);
const results = (r: RequestBody) =>
  r.messages.filter((m) => m.role === "tool").map(messageText);
const call = (command: string) => ({ command, description: "Check sounding" });
const preview = call("pictx system-prompt");
async function processTurns(
  path: string,
  steps: (send: ReturnType<typeof promptFor>) => Promise<void>,
  args = ["--hand-confirm-edits"],
  more: Record<string, string> = {},
) {
  const events: Array<Event> = [];
  const rpc = rpcTransport(
    {
      cwd,
      env: { ...env, ...more },
      bin,
      args: [
        "--no-extensions",
        "--no-mcp",
        "--provider",
        "localtest",
        "--model",
        "fixture",
        "--session",
        path,
        ...flags(args),
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  try {
    await steps(promptFor(rpc, events));
  } finally {
    rpc.close();
    await running;
  }
}
function inspect(r: RequestBody) {
  const fields = systems(r),
    head = required(fields[0]),
    telemetry = fields.find((s) => s.startsWith("[pi-hand:")) ?? "";
  return {
    label: head.includes("Guide Alpha")
      ? "A"
      : head.includes("Guide Bravo")
        ? "B"
        : "other",
    inline: head.includes("pictx · Working context"),
    cue: telemetry.split("\n")[1] ?? null,
    occupancy: telemetry.match(/\d+\.\d+%/u)?.[0],
    legacy: /REVIEW|HIGH|pressure pending/u.test(telemetry),
    reserve: telemetry.includes("until compact"),
  };
}
function plan(inputs: Array<number>, commands: Array<string> = []) {
  fixture.bashCall = undefined;
  fixture.inputSequence = inputs;
  fixture.sequence = commands.map(call);
  fixture.repeat = requests.length + commands.length;
}
async function midRun(send: ReturnType<typeof promptFor>) {
  const start = requests.length;
  plan([100, 100], ["pictx system-prompt"]);
  const hold = Promise.withResolvers<void>();
  fixture.hold = hold.promise;
  const pending = send("Report the depth.");
  const deadline = Date.now() + 5000;
  while (requests.length === start && Date.now() < deadline) {
    await Bun.sleep(10);
  }
  settings(config("Guide Bravo"));
  fixture.hold = undefined;
  hold.resolve();
  const notes = await pending;
  const a = required(requests[start]),
    b = required(requests[start + 1]),
    out = required(results(b).at(-1));
  log("FROZEN", {
    first: inspect(a),
    second: inspect(b),
    preview:
      out.includes("Guide Alpha") && required(systems(a)[0]).includes(out),
    notes: notes.length,
  });
}
async function reload() {
  settings(config("Guide Alpha"));
  const path = file("reload");
  await processTurns(path, async (send) => {
    await midRun(send);
    for (const value of [
      undefined,
      'pictx.unknown="INVALID_SENTINEL"',
      "bad=",
      config("Guide Alpha"),
    ]) {
      if (value !== undefined) {
        settings(value);
      }
      plan([100]);
      const notes = await send("Next reading.");
      log("RELOAD", {
        ...inspect(required(requests.at(-1))),
        diagnostic: notes.includes("Keeping the last valid settings"),
        leak:
          notes.includes("INVALID_SENTINEL") ||
          JSON.stringify(requests.at(-1)).includes("INVALID_SENTINEL"),
      });
    }
  });
}
async function usage() {
  settings(config("Guide Alpha"));
  const path = file("occupancy");
  const start = requests.length;
  await processTurns(path, async (send) => {
    plan([100, 25_000], ["echo Depth 37"]);
    await send("Check the quay.");
    for (const n of [65_000, 65_000, 5000, 64_000, 73_000, 5000, 5000]) {
      plan([n]);
      await send("Next reading.");
    }
  });
  const rows = requests.slice(start).map(inspect);
  log("CROSSINGS", rows);
  assert.deepEqual(
    rows.filter((r) => r.cue).map((r) => r.cue?.split("] ")[1]),
    ["Twenty cue.", "Sixty cue.", "Seventy cue."],
  );
  assert.ok(rows.every((r) => !r.legacy && r.reserve));
  const reopen = requests.length;
  await processTurns(path, async (send) => {
    plan([73_000]);
    await send("Check again.");
    plan([100]);
    assert.doesNotMatch(await send("Compare."), /reminders unavailable/u);
  });
  assert.ok(requests.slice(reopen).every((r) => !inspect(r).cue));
  log("REOPEN", {
    rows: requests.slice(reopen).map(inspect),
    claims: readdirSync(claims).length,
    durableCue: readFileSync(path, "utf8").includes("cue."),
  });
  const empty = requests.length;
  await processTurns(
    file("empty"),
    async (send) => {
      plan([25_000]);
      await send("Measure.");
      plan([100]);
      await send("Compare.");
    },
    [],
  );
  log("NO_TARGET", requests.slice(empty).map(inspect));
}
async function unavailableReminders() {
  settings(config("Guide Alpha"));
  const blocked = join(home, "project-state");
  mkdirSync(join(blocked, ".git"), { recursive: true });
  const observed: Array<string> = [];
  for (const reason of ["off", "model", "state"]) {
    await configure(agent, false, 100_000, reason !== "model");
    const start = requests.length;
    await processTurns(
      file(reason),
      async (send) => {
        for (const input of [25_000, 65_000, 100]) {
          plan([input]);
          const notes = await send("Measure.");
          observed.push(
            ...notes
              .split("\n")
              .filter((n) => n.startsWith("pictx reminders unavailable")),
          );
        }
      },
      reason === "off" ? ["--no-hand-telemetry"] : [],
      reason === "state" ? { XDG_STATE_HOME: blocked } : {},
    );
    const calls = requests.slice(start);
    assert.equal(calls.length, 3);
    assert.ok(calls.every((r) => !inspect(r).cue));
    assert.doesNotMatch(JSON.stringify(calls), /pictx reminders unavailable/u);
  }
  assert.deepEqual(observed, [
    "pictx reminders unavailable: telemetry is off.",
    "pictx reminders unavailable: incompatible model or prompt.",
    "pictx reminders unavailable: cannot write private state.",
  ]);
}
async function restrictions() {
  settings('pictx.guide="first-call"');
  const path = file("switch");
  await turn(path, { profile: "installed", message: "Do not use tools." });
  for (const args of [
    [],
    ["--hand-read-only"],
    [],
    ["--no-tools"],
    ["--hand-pictx"],
    ["--system-prompt", "CUSTOM"],
    ["--no-approve"],
  ]) {
    const direct = args[0] === "--system-prompt" || args[0] === "--no-approve";
    const r = await rpcTurn({
      path: direct ? copy(path) : path,
      cwd,
      env,
      stock: true,
      flags: direct ? [...flags([]), ...args] : flags(args),
      message: "Do not use tools.",
    });
    const text = systems(r.first).join("\n");
    log("RESTRICTED", {
      args,
      opening: text.split(opening).length - 1,
      inline: text.includes("pictx · Working context"),
      requests: r.calls.length,
      tools: r.first.tools?.length ?? 0,
    });
  }
}
async function freshLimits() {
  settings(config("Guide Alpha"));
  for (const flag of [
    "--system-prompt",
    "--no-approve",
    "--hand-read-only",
    "--hand-pictx",
    "--no-tools",
    "--no-hand-telemetry",
  ]) {
    const args =
      flag === "--system-prompt"
        ? [...flags([]), flag, "CUSTOM"]
        : flag === "--no-approve"
          ? [...flags([]), flag]
          : flags([flag]);
    const r = await rpcTurn({
      cwd,
      env,
      path: file("fresh" + flag),
      message: "Check the quay.",
      stock: true,
      flags: args,
      command: flag === "--no-tools" ? undefined : [preview],
    });
    const text = systems(r.first).join("\n"),
      out = results(r.last).at(-1);
    const active = flag === "--no-hand-telemetry";
    log("FRESH_LIMIT", {
      flag,
      tools: r.first.tools?.length ?? 0,
      inline: text.includes("Guide Alpha"),
      legacy: text.includes("Standalone Bash: pictx status"),
      telemetry: text.includes("[pi-hand:"),
      preview: out?.includes("Guide Alpha"),
      exported: out?.includes("pictx export"),
      dialogs: r.dialogs,
    });
    if (flag === "--system-prompt") {
      assert.deepEqual(r.notes, [
        "pictx reminders unavailable: incompatible model or prompt.",
      ]);
    }
    assert.equal(text.includes("Guide Alpha"), active);
    assert.equal(!!out?.includes("Guide Alpha"), active);
    assert.equal(r.dialogs, 0);
  }
}
async function lease() {
  settings(config("Guide Alpha"));
  const path = file("lease");
  await turn(path, { calls: [call("echo marker")] });
  const script = call(
    `cd "$TMPDIR"/pi-hand-context-* && jq '.slots[0].summary="Retained marker"' working.json > next && mv next working.json && echo READY`,
  );
  const r = await turn(path, {
    calls: [call("pictx export"), preview, script, call("pictx apply")],
  });
  const active = required(results(r.last).at(-3));
  assert.ok(
    !active.includes("pictx export") &&
      active.includes("pictx apply") &&
      r.dialogs === 2 &&
      r.output.startsWith("[Model edit, confirmed]"),
  );
  log("LEASE", {
    dialogs: r.dialogs,
    previewMatches: systems(required(r.calls[1])).join("\n").includes(active),
    export: active.includes("pictx export"),
    apply: active.includes("pictx apply"),
    receipt: r.output.startsWith("[Model edit, confirmed]"),
  });
}
try {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  fixture.usage = true;
  await configure(agent, false, 100_000, true);
  await unavailableReminders();
  await reload();
  await usage();
  await restrictions();
  await freshLimits();
  await lease();
  log("COMPLETE_LIFECYCLE", { requests: requests.length });
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
