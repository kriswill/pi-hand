import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { copy, home, pinned, scratch, turn } from "./dev-receipts-workspace.ts";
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
import { opening } from "../src/config/guide.ts";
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
// These checks read the counter line, so they ask for it.
const asked = "--hand-telemetry";
const bin = join(cwd, "scripts/bun-bin/pi");
const file = (name: string) => join(home, name + ".jsonl");
function flags(args: Array<string>, more: Record<string, string> = {}) {
  return [
    "-e",
    join(cwd, "scripts/dev-profile.ts"),
    ...standaloneArgs({ ...parseLaunch(args, ""), cwd, env, bin }),
    "--standalone-hand-settings",
    pinned(undefined, more),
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
function check(label: string, data: unknown, expected: unknown) {
  assert.deepEqual(data, expected, label);
  console.log(label, JSON.stringify(data));
}
function reading(occupancy: string, cue: string | null = null, label = "A") {
  return { label, inline: true, cue, occupancy, legacy: false, reserve: true };
}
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
  args = [asked, "--hand-confirm-edits"],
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
        ...flags(args, more),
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
  check(
    "FROZEN",
    {
      first: inspect(a),
      second: inspect(b),
      preview:
        out.includes("Guide Alpha") && required(systems(a)[0]).includes(out),
      notes: notes.length,
    },
    {
      first: reading("1.1%"),
      second: reading("0.7%"),
      preview: true,
      notes: 0,
    },
  );
}
async function reload() {
  settings(config("Guide Alpha"));
  const path = file("reload");
  await processTurns(path, async (send) => {
    await midRun(send);
    for (const [value, label, diagnostic] of [
      [undefined, "B", false],
      ['pictx.reminders="INVALID_SENTINEL"', "B", true],
      ["bad=", "B", false],
      // Ignored, so nothing here sets a text of its own.
      ['pictx.unknown="INVALID_SENTINEL"', "other", false],
      [config("Guide Alpha"), "A", false],
    ] as const) {
      if (value !== undefined) {
        settings(value);
      }
      plan([100]);
      const notes = await send("Next reading.");
      check(
        "RELOAD",
        {
          ...inspect(required(requests.at(-1))),
          diagnostic: notes.includes("Keeping the last valid settings"),
          leak:
            notes.includes("INVALID_SENTINEL") ||
            JSON.stringify(requests.at(-1)).includes("INVALID_SENTINEL"),
        },
        { ...reading("0.1%", null, label), diagnostic, leak: false },
      );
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
  check("CROSSINGS", rows, [
    reading("1.1%"),
    reading("0.1%"),
    reading("25.0%", "[pi-hand: estimated context 25.0%] Twenty cue."),
    reading("65.0%", "[pi-hand: estimated context 65.0%] Sixty cue."),
    reading("65.0%"),
    reading("5.0%"),
    reading("64.0%"),
    reading("73.0%", "[pi-hand: estimated context 73.0%] Seventy cue."),
    reading("5.0%"),
  ]);
  const reopen = requests.length;
  await processTurns(path, async (send) => {
    plan([73_000]);
    await send("Check again.");
    plan([100]);
    assert.doesNotMatch(await send("Compare."), /reminders unavailable/u);
  });
  check(
    "REOPEN",
    {
      rows: requests.slice(reopen).map(inspect),
      claims: readdirSync(claims).length,
      durableCue: readFileSync(path, "utf8").includes("cue."),
    },
    { rows: [reading("5.0%"), reading("73.0%")], claims: 4, durableCue: false },
  );
  const empty = requests.length;
  await processTurns(
    file("empty"),
    async (send) => {
      plan([25_000]);
      await send("Measure.");
      plan([100]);
      await send("Compare.");
    },
    [asked],
  );
  check("NO_TARGET", requests.slice(empty).map(inspect), [
    reading("1.1%"),
    reading(
      "25.0%",
      "[pi-hand: estimated context 25.0%] Keep future reads narrow. Preserve needed evidence.",
    ),
  ]);
}
async function unavailableReminders() {
  settings(config("Guide Alpha"));
  const blocked = join(home, "project-state");
  mkdirSync(join(blocked, ".git"), { recursive: true });
  const observed: Array<string> = [];
  const choices = new Map([
    ["default", []],
    ["off", ["--no-hand-telemetry"]],
  ]);
  for (const reason of ["default", "off", "model", "state"]) {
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
      choices.get(reason) ?? [asked],
      reason === "state" ? { XDG_STATE_HOME: blocked } : {},
    );
    const calls = requests.slice(start);
    assert.equal(calls.length, 3);
    assert.ok(calls.every((r) => !inspect(r).cue));
    assert.doesNotMatch(JSON.stringify(calls), /pictx reminders unavailable/u);
  }
  assert.deepEqual(observed, [
    "pictx reminders unavailable: telemetry is off; start with --hand-telemetry.",
    "pictx reminders unavailable: telemetry is off; start with --hand-telemetry.",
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
    const allowed = !args.length;
    assert.equal(text.includes("make your first tool call"), allowed);
    check(
      `RESTRICTED ${args.join(" ")}`,
      {
        opening: text.split(opening).length - 1,
        inline: text.includes("pictx · Working context"),
        requests: r.calls.length,
        tools: r.first.tools?.map((t) => t.function.name) ?? [],
      },
      {
        opening: allowed ? 1 : 0,
        inline: false,
        requests: 1,
        tools: allowed || args.includes("--hand-read-only") ? ["bash"] : [],
      },
    );
  }
}
function profileFlags(flag: string) {
  if (flag === "--system-prompt") {
    return [...flags([asked]), flag, "CUSTOM"];
  }
  if (flag === "--no-hand-telemetry") {
    return flags([flag]);
  }
  return flag === "--no-approve"
    ? [...flags([asked]), flag]
    : flags([asked, flag]);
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
    const args = profileFlags(flag);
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
    const disabled = flag === "--no-tools";
    check(
      `FRESH_LIMIT ${flag}`,
      {
        tools: r.first.tools?.map((t) => t.function.name) ?? [],
        inline: text.includes("Guide Alpha"),
        legacy: text.includes("Standalone Bash: pictx status"),
        telemetry: text.includes("[pi-hand:"),
        preview: out?.includes("Guide Alpha"),
        exported: out?.includes("pictx export"),
        dialogs: r.dialogs,
      },
      {
        tools: disabled ? [] : ["bash"],
        inline: active,
        legacy: flag === "--hand-pictx",
        telemetry: !active && flag !== "--no-approve",
        preview: disabled ? undefined : active,
        exported: disabled ? undefined : false,
        dialogs: 0,
      },
    );
    if (flag === "--system-prompt") {
      assert.deepEqual(r.notes, [
        "pictx reminders unavailable: incompatible model or prompt.",
      ]);
    }
    assert.equal(text.includes("pictx · Working context"), active);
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
  assert.match(active, /In the JSON, fill in summary only/u);
  assert.ok(systems(r.first).join("\n").includes(active));
  assert.match(required(results(r.last).at(-1)), /^\[Model edit, confirmed\]/u);
  check(
    "LEASE",
    {
      dialogs: r.dialogs,
      previewMatches: systems(required(r.calls[1])).join("\n").includes(active),
      export: active.includes("pictx export"),
      apply: active.includes("pictx apply"),
      receipt: r.output.startsWith("[Model edit, confirmed]"),
    },
    {
      dialogs: 2,
      previewMatches: true,
      export: true,
      apply: true,
      receipt: true,
    },
  );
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
  check("COMPLETE_LIFECYCLE", requests.length, 58);
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
