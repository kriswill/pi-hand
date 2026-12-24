// Real Pi requests for each configuration source. Synthetic homes and loopback
// only; the responder chooses every tool call. Prints one row per case.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { home, scratch } from "./dev-receipts-workspace.ts";
import {
  configure,
  fixture,
  messageText,
  requests,
  server,
} from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { required } from "./required.ts";
import { explicitPin, layeredPin } from "../dev/config-source.ts";
import type { Pin } from "../dev/config-source.ts";
import { opening } from "../dev/inline-guide.ts";
import { protections } from "../src/prompt.ts";
import { rpcTransport } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";

const checkout = join(home, "checkout"),
  agent = join(home, "agent");
const personal = join(home, ".config/pi-hand/config.toml"),
  project = join(checkout, ".pi-hand/config.toml"),
  selected = join(checkout, "trial.toml");
const env = {
  HOME: home,
  PATH: process.env.PATH,
  TMPDIR: scratch,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const host = { platform: process.platform, home, env };
const layered = () => layeredPin(checkout, host);
const explicit = () => explicitPin("trial.toml", "--config", checkout);
function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o644 });
}
const trust = (value?: boolean) =>
  write(
    join(agent, "trust.json"),
    JSON.stringify(value === undefined ? {} : { [checkout]: value }),
  );
const intro = (text: string) => `[pictx]\nintroduction = "${text}"\n`;
const log = (label: string, value: unknown) =>
  console.log(label.padEnd(10), JSON.stringify(value));

const system = (r: RequestBody) =>
  messageText(required(r.messages.find((m) => m.role === "system")));
const outputs = (r: RequestBody) =>
  r.messages.filter((m) => m.role === "tool").map(messageText);
const shown = (r: RequestBody) =>
  /pictx · Working context\n(.*)\n/u.exec(system(r))?.[1] ?? "none";
const call = (command: string) => ({ command, description: "Check the quay" });

type Turn = {
  calls?: Array<string>;
  approve?: Array<boolean>;
  during?: (steer: (text: string) => void) => void;
};
const finished = (e: Event, id?: string) =>
  e.type === "agent_settled" ||
  (e.type === "response" &&
    e.id === id &&
    (!e.success ||
      (e.command === "prompt" && e.data.disposition === "handled")));
// Collects one prompt's dialogs and notices until Pi settles or refuses it.
async function converse(
  events: Array<Event>,
  rpc: ReturnType<typeof rpcTransport>,
  text: string,
  { calls = [], approve = [], during }: Turn,
) {
  const from = requests.length,
    limit = Date.now() + 10_000;
  const seen = {
    dialogs: new Array<string>(),
    notes: new Array<string>(),
    returned: false,
  };
  fixture.sequence = calls.map(call);
  fixture.repeat = from + calls.length;
  const id = rpc.send({ type: "prompt", message: text });
  for (let done = false; !done;) {
    assert.ok(Date.now() < limit, `Timed out: ${text}`);
    const e = events.shift();
    if (!e) {
      await Bun.sleep(5);
      continue;
    }
    if (e.type === "extension_error") {
      throw Error(e.error);
    }
    if (e.type === "tool_execution_start") {
      during?.((message) =>
        rpc.send({ type: "prompt", message, streamingBehavior: "steer" }),
      );
      during = undefined;
    }
    if (e.type === "extension_ui_request") {
      dialog(e, rpc, approve, seen);
    }
    done = finished(e, id);
  }
  return { ...seen, calls: requests.slice(from) };
}
function dialog(
  e: Extract<Event, { type: "extension_ui_request" }>,
  rpc: ReturnType<typeof rpcTransport>,
  approve: Array<boolean>,
  seen: { dialogs: Array<string>; notes: Array<string>; returned: boolean },
) {
  if (e.method === "notify") {
    seen.notes.push(e.message);
  } else if (e.method === "setStatus" && e.statusKey === "pi-hand:unsent") {
    seen.returned = true;
  } else if (e.method === "select") {
    assert.match(e.title, /^Use this checkout’s pi-hand settings\?/u);
    assert.match(required(e.options[0]), /^No.*still be sent/u);
    assert.match(required(e.options[1]), /^Yes/u);
    seen.dialogs.push(e.title);
    rpc.send({
      type: "extension_ui_response",
      id: e.id,
      value: required(e.options[approve.shift() ? 1 : 0]),
    });
  } else if (e.method === "confirm" || e.method === "input") {
    seen.dialogs.push(e.method === "confirm" ? e.message : e.title);
    const yes = approve.shift() === true;
    rpc.send({
      type: "extension_ui_response",
      id: e.id,
      ...(e.method === "confirm"
        ? { confirmed: yes }
        : { value: yes ? "yes" : "" }),
    });
  }
}
type Send = (text: string, turn?: Turn) => ReturnType<typeof converse>;
let sessions = 0;
async function session(
  pin: Pin,
  steps: (send: Send, path: string) => Promise<void>,
  extra: Array<string> = [],
) {
  const events: Array<Event> = [];
  const path = join(home, `session-${sessions++}.jsonl`);
  const flags = ["", "-client", "-review-v1", "-confirm-edits", "-telemetry"];
  const rpc = rpcTransport(
    {
      cwd: checkout,
      env,
      bin: join(checkout, "scripts/bun-bin/pi"),
      args: [
        "--no-extensions",
        "--no-mcp",
        "--session",
        path,
        "--provider",
        "localtest",
        "--model",
        "fixture",
        "-e",
        join(checkout, "scripts/dev-profile.ts"),
        ...flags.map((name) => `--standalone-hand${name}`),
        "--standalone-hand-settings",
        JSON.stringify(pin),
        ...extra,
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  try {
    await steps((text, turn = {}) => converse(events, rpc, text, turn), path);
  } finally {
    fixture.sequence = undefined;
    rpc.close();
    await running;
  }
}
// The report a person would read.
function show(args: Array<string> = [], cwd = checkout, more = {}) {
  const run = Bun.spawnSync(
    [
      process.execPath,
      "--no-env-file",
      "--config=/dev/null",
      join(checkout, "start.ts"),
      "config",
      "show",
      ...args,
    ],
    { cwd, env: { ...env, ...more } },
  );
  const text = run.stdout.toString() + run.stderr.toString();
  return {
    code: run.exitCode,
    text,
    revision: /settings · ([0-9a-f]{12})/u.exec(text)?.[1],
  };
}
const neutral = "Check the quay.";

async function precedence() {
  const cases = [
    ["defaults", layered, () => undefined],
    ["personal", layered, () => write(personal, intro("Personal text."))],
    ["project", layered, () => write(project, intro("Project text."))],
    ["--config", explicit, () => write(selected, intro("Trial text."))],
  ] as const;
  for (const [name, pin, prepare] of cases) {
    prepare();
    await session(pin(), async (send) => {
      const first = await send(neutral, { approve: [true] });
      const head = required(first.calls[0]);
      const preview = await send("Show the reference.", {
        calls: ["pictx system-prompt"],
      });
      const block = required(outputs(required(preview.calls.at(-1))).at(-1));
      const status = await send("/standalone-hand");
      const report = show(
        name === "--config" ? ["--config", "trial.toml"] : [],
      );
      const revision = /settings (\w+ \(.*?\))/u.exec(status.notes.join())?.[1];
      assert.equal(system(head).split(block).length, 2);
      assert.equal(revision?.split(" ")[0], report.revision);
      assert.deepEqual([first.calls.length, outputs(head).length], [1, 0]);
      log("SOURCE", {
        name,
        introduction: shown(head),
        approvals: first.dialogs.length,
        previewBytes: Buffer.byteLength(block),
        previewMatches: true,
        session: revision,
        show: report.revision,
      });
    });
  }
}
async function approval() {
  write(project, intro("Second version."));
  for (const [name, saved] of [
    ["no decision", undefined],
    ["distrusted", false],
  ] as const) {
    trust(saved);
    await session(layered(), async (send) => {
      const r = await send(neutral, { approve: [true] });
      assert.deepEqual(r.dialogs, []);
      log("TRUST", { name, used: shown(required(r.calls[0])), notes: r.notes });
    });
  }
  trust(true);
  await session(layered(), async (send) => {
    const declined = await send(neutral, { approve: [false] });
    const quiet = await send("Continue.");
    write(project, intro("Third version."));
    const changed = await send("Continue.", { approve: [true] });
    trust(false);
    const revoked = await send("Continue.");
    trust(true);
    const back = await send("Continue.");
    log("APPROVAL", {
      declined: [shown(required(declined.calls[0])), declined.dialogs.length],
      askedAgain: quiet.dialogs.length,
      changed: [shown(required(changed.calls[0])), changed.dialogs.length],
      revoked: [shown(required(revoked.calls[0])), revoked.notes],
      restored: [shown(required(back.calls[0])), back.dialogs.length],
    });
    log("DIALOG", required(changed.dialogs[0]).replace(home, "~"));
  });
}
async function reload() {
  await session(layered(), async (send) => {
    const run = await send(neutral, {
      calls: ["echo one", "echo two"],
      during(steer) {
        write(personal, intro("Edited personal."));
        write(project, intro("Edited project."));
        steer("Also note the tide.");
      },
    });
    assert.equal(new Set(run.calls.map(system)).size, 1);
    const next = await send("Continue.", { approve: [true] });
    write(project, 'pictx.guide = "SENTINEL"');
    const bad = await send("Continue.");
    const still = await send("Continue.");
    rmSync(project);
    const gone = await send("Continue.");
    log("FREEZE", {
      sameRun: run.calls.map(shown),
      nextTurn: shown(required(next.calls[0])),
      badEdit: [shown(required(bad.calls[0])), bad.notes],
      repeatWarnings: still.notes.length,
      removed: shown(required(gone.calls[0])),
    });
  });
}
async function cold() {
  for (const [name, path, pin] of [
    ["explicit", selected, explicit],
    ["personal", personal, layered],
  ] as const) {
    write(path, 'pictx.secret = "SENTINEL"');
    await session(pin(), async (send) => {
      const stopped = await send(neutral);
      assert.equal(stopped.calls.length, 0);
      write(path, intro("Repaired."));
      assert.ok(stopped.returned);
      const fixed = await send(neutral);
      log("COLD", {
        name,
        requests: 0,
        notes: stopped.notes.map((n) => n.replace(home, "~")),
        returned: stopped.returned,
        afterFix: shown(required(fixed.calls[0])),
      });
    });
  }
}
async function reminders() {
  await configure(agent, false, 100_000, true);
  fixture.usage = true;
  write(personal, '[pictx.reminders]\n20 = "Personal cue."\n');
  for (const [name, text] of [
    ["absent", intro("Project text.")],
    ["empty", intro("Project text.") + "[pictx.reminders]\n"],
    ["present", '[pictx.reminders]\n20 = "Check pictx for old results."\n'],
  ] as const) {
    write(project, text);
    await session(layered(), async (send) => {
      fixture.inputSequence = [100, 25_000];
      await send(neutral, { calls: ["echo Depth 37"], approve: [true] });
      fixture.nextInput = 100;
      const { calls } = await send("Continue.");
      const signal = required(
        calls[0]?.messages.findLast((m) => m.role === "system"),
      );
      log("REMINDER", {
        projectTable: name,
        cue: messageText(signal).split("\n")[1]?.split("] ")[1] ?? null,
      });
    });
  }
  fixture.usage = false;
}
async function access() {
  write(selected, '[pictx]\nguide = "first-call"');
  await session(explicit(), async (send) => {
    await send(neutral, { calls: ["echo Depth 37"] });
    const list = await send("List it.", { calls: ["pictx"] });
    const text = required(outputs(required(list.calls.at(-1))).at(-1));
    const id = required(/pictx inspect ([\w-]+)/u.exec(text)?.[1]);
    const run = await send("Trim it.", {
      calls: [`pictx exclude ${id}`, "pictx system-prompt"],
      approve: [false],
    });
    const last = required(run.calls.at(-1));
    const count = (text: string) =>
      run.calls.map((r) => system(r).split(text).length - 1);
    assert.equal(run.dialogs.length, 1);
    assert.deepEqual(count(opening), [1, 0, 0]);
    assert.deepEqual(count("pictx · Working context"), [0, 0, 0]);
    log("DECLINED", {
      firstCall: count(opening),
      inline: count("pictx · Working context"),
      previewIsProtections: outputs(last).at(-1) === protections,
    });
  });
  write(selected, '[pictx]\nguide = "inline"\nintroduction = "Trial text."');
  for (const extra of [
    [],
    ["--no-tools"],
    ["--standalone-hand-read-only"],
    ["--no-approve"],
    ["--system-prompt", "CUSTOM"],
  ]) {
    await session(
      explicit(),
      async (send) => {
        const { calls, notes, dialogs } = await send(neutral);
        const r = required(calls[0]);
        log("ACCESS", {
          extra,
          tools: r.tools?.map((tool) => tool.function.name) ?? [],
          guide: shown(r),
          notice: notes.some((n) => n.includes("has no effect")),
          dialogs: dialogs.length,
        });
      },
      extra,
    );
  }
}
async function installed(name: string, more = {}) {
  const events: Array<Event> = [];
  const rpc = rpcTransport(
    {
      cwd: checkout,
      env: { ...env, ...more },
      bin: join(checkout, "scripts/bun-bin/pi"),
      args: [
        "--no-extensions",
        "--no-mcp",
        "--provider",
        "localtest",
        "--model",
        "fixture",
        "--session",
        join(home, name),
        "-e",
        join(checkout, "src/standalone.ts"),
        "--standalone-hand",
        "--standalone-hand-client",
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  const { calls } = await converse(events, rpc, neutral, {});
  rpc.close();
  await running;
  const { messages, tools } = required(calls[0]);
  return JSON.stringify({ messages, tools });
}
// The installed entry has no configuration support and must not notice any.
async function production() {
  const before = await installed("installed-a.jsonl", {
    PI_HAND_CONFIG: selected,
  });
  rmSync(personal);
  assert.equal(await installed("installed-b.jsonl"), before);
  assert.ok(before.includes("Run pictx alone in Bash for eligible evidence"));
  assert.ok(!before.includes("make your first tool call"));
  log("INSTALLED", { sameRequestWithAndWithoutFiles: true });
}
function reports() {
  const text = (args: Array<string>, cwd?: string, more?: object) => {
    const r = show(args, cwd, more);
    return [r.code, r.text.replaceAll(home, "~").trimEnd()];
  };
  write(personal, intro("Personal text."));
  write(project, intro("Unapproved SENTINEL."));
  assert.ok(!show().text.includes("SENTINEL"));
  const relative = { PI_HAND_CONFIG: "trial.toml", XDG_CONFIG_HOME: "cfg" };
  for (const [name, value] of [
    ["unapproved project", text([])],
    ["environment, relative path", text([], checkout, relative)],
    ["missing file", text(["--config=none.toml"])],
    ["empty environment", text([], checkout, { PI_HAND_CONFIG: "" })],
    ["another directory", text([], home)],
  ]) {
    console.log(
      `\n--- show · ${String(name)} · exit ${value?.[0]}\n${value?.[1]}`,
    );
  }
}
try {
  trust(true);
  await Bun.write(join(checkout, "start.ts"), Bun.file("start.ts"));
  await precedence();
  await approval();
  await reload();
  await cold();
  await reminders();
  await access();
  const bodies = JSON.stringify(requests);
  for (const private_ of [
    "SENTINEL",
    "config.toml",
    ".pi-hand",
    "trial.toml",
  ]) {
    assert.ok(!bodies.includes(private_), private_);
  }
  const saved = readFileSync(join(home, "session-0.jsonl"), "utf8");
  assert.ok(!saved.includes("hand-settings") && !saved.includes("config.toml"));
  log("PRIVATE", { requests: requests.length, pathsOrInvalidTextSent: false });
  await production();
  reports();
  console.log("\nCOMPLETE_CONFIG");
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
