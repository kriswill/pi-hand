// Real Pi requests for each configuration source. Synthetic homes and loopback
// only; the responder chooses every tool call. Prints one row per case.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { home, pinned } from "./dev-receipts-workspace.ts";
import {
  configure,
  fixture,
  messageText,
  requests,
  server,
} from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { required } from "./required.ts";
import { explicitPin, layeredPin } from "../src/config/source.ts";
import { opening } from "../src/config/guide.ts";
import { rpcTransport } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";

import {
  agent,
  checkout,
  converse,
  env,
  session,
  until,
  overlappingApproval,
  unusableApproval,
} from "./config-rpc.ts";
import { stablePrompt } from "./config-stable.ts";
const personal = join(home, ".config/pi-hand/config.toml"),
  project = join(checkout, ".pi-hand/config.toml"),
  selected = join(checkout, "trial.toml");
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
function check(label: string, value: unknown, expected: unknown) {
  assert.deepEqual(value, expected, label);
  console.log(label.padEnd(10), JSON.stringify(value));
}

const system = (r: RequestBody) =>
  messageText(required(r.messages.find((m) => m.role === "system")));
const outputs = (r: RequestBody) =>
  r.messages.filter((m) => m.role === "tool").map(messageText);
const shown = (r: RequestBody) =>
  /pictx · Working context\n(.*)\n/u.exec(system(r))?.[1] ?? "none";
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

const sources = {
  defaults: [
    "Keep the evidence you need. Set aside output that no longer helps.",
    0,
    2307,
    "570d83264e57 (built in)",
  ],
  personal: ["Personal text.", 0, 2255, "ac8f426421ca (personal)"],
  project: ["Project text.", 1, 2254, "7adb1988d785 (personal + project)"],
  "--config": ["Trial text.", 0, 2252, "ddfe1d7b5cc2 (selected)"],
} as const;
async function coldExtension() {
  const count = requests.length;
  for (const valid of [false, true]) {
    write(selected, valid ? intro("Trial text.") : "broken =");
    await session(
      explicit(),
      async (_send, _path, stream) => {
        const notes: Array<string> = [];
        stream.rpc.send({ type: "prompt", message: "/fixture-trigger" });
        await until(stream, (e) => {
          if (e.type === "extension_ui_request" && e.method === "notify") {
            notes.push(e.message);
          }
          return e.type === "agent_settled";
        });
        if (valid) {
          assert.equal(requests.length, count + 1);
          const call = required(requests.at(-1));
          assert.equal(shown(call), "Trial text.");
          assert.match(JSON.stringify(call.messages), /Check the tide\./u);
          return;
        }
        assert.match(notes.join("\n"), /not valid TOML.*Nothing was sent/u);
        assert.equal(
          requests.length,
          count,
          "cold extension message must not reach the provider",
        );
      },
      ["-e", join(checkout, "tests/config-trigger.ts")],
    );
  }
}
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
      assert.equal(report.code, 0);
      assert.equal(revision?.split(" ")[0], report.revision);
      assert.deepEqual([first.calls.length, outputs(head).length], [1, 0]);
      check(
        `SOURCE ${name}`,
        [shown(head), first.dialogs.length, Buffer.byteLength(block), revision],
        sources[name],
      );
    });
  }
}
async function untrusted() {
  write(project, intro("Second version."));
  for (const [name, saved] of [
    ["no decision", undefined],
    ["distrusted", false],
  ] as const) {
    trust(saved);
    await session(layered(), async (send) => {
      const r = await send(neutral, { approve: [true] });
      assert.deepEqual(r.dialogs, []);
      check(
        `TRUST ${name}`,
        [shown(required(r.calls[0])), r.notes],
        saved === false
          ? ["none", []]
          : [
              "Personal text.",
              [
                "Project pi-hand settings not used: no saved Pi trust for this folder; run pi here and use /trust.",
              ],
            ],
      );
    });
  }
}
async function approval() {
  await untrusted();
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
    check(
      "APPROVAL",
      {
        declined: [shown(required(declined.calls[0])), declined.dialogs.length],
        quiet: [
          shown(required(quiet.calls[0])),
          quiet.dialogs.length,
          quiet.notes,
        ],
        changed: [shown(required(changed.calls[0])), changed.dialogs.length],
        revoked: [shown(required(revoked.calls[0])), revoked.notes],
        restored: [shown(required(back.calls[0])), back.dialogs.length],
      },
      {
        declined: ["Personal text.", 1],
        quiet: ["Personal text.", 0, []],
        changed: ["Third version.", 1],
        revoked: [
          "Personal text.",
          ["Project pi-hand settings not used: Pi does not trust this folder."],
        ],
        restored: ["Third version.", 0],
      },
    );
    assert.ok(
      required(changed.dialogs[0]).includes(
        `${project}\n\nIntroduction: Third version.\n`,
      ),
    );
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
    check(
      "FREEZE",
      {
        sameRun: run.calls.map(shown),
        nextTurn: shown(required(next.calls[0])),
        badEdit: [shown(required(bad.calls[0])), bad.notes],
        repeat: [shown(required(still.calls[0])), still.notes.length],
        removed: shown(required(gone.calls[0])),
      },
      {
        sameRun: ["Third version.", "Third version.", "Third version."],
        nextTurn: "Edited project.",
        badEdit: [
          "Edited project.",
          [
            `The project configuration ${project}: guide must be "inline", "first-call" or "off". Keeping the last valid settings (9603e3e9c33f).`,
          ],
        ],
        repeat: ["Edited project.", 0],
        removed: "Edited personal.",
      },
    );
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
      const origin = name === "explicit" ? "selected" : "personal";
      check(
        `COLD ${name}`,
        [stopped.notes, shown(required(fixed.calls[0]))],
        [
          [
            `The ${origin} configuration ${path}: unknown key in [pictx]; expected guide, introduction, reminders. Nothing was sent.`,
          ],
          "Repaired.",
        ],
      );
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
      const expected = {
        absent: "Personal cue.",
        empty: null,
        present: "Check pictx for old results.",
      };
      assert.match(messageText(signal), /^\[pi-hand: turn/u);
      check(
        `REMINDER ${name}`,
        messageText(signal).split("\n")[1]?.split("] ")[1] ?? null,
        expected[name],
      );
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
    assert.deepEqual(count(opening), [1, 1, 1]);
    assert.deepEqual(count("pictx · Working context"), [0, 0, 0]);
    assert.equal(outputs(last).at(-1), opening);
    assert.deepEqual(count("make your first tool call"), [1, 1, 1]);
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
        check(
          `ACCESS ${extra.join(" ")}`,
          {
            tools: r.tools?.map((tool) => tool.function.name) ?? [],
            guide: shown(r),
            notice: notes.filter((n) => n.includes("has no effect")).length,
            dialogs: dialogs.length,
          },
          {
            tools: extra.includes("--no-tools") ? [] : ["bash"],
            guide: extra.length ? "none" : "Trial text.",
            notice: extra.length ? 1 : 0,
            dialogs: 0,
          },
        );
        assert.equal(
          system(r).includes("pictx · Working context"),
          !extra.length,
        );
      },
      extra,
    );
  }
}
async function installed(name: string, pin?: string, more = {}) {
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
        ...(pin ? ["--standalone-hand-settings", pin] : []),
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  const { calls, notes } = await converse(events, rpc, neutral, {});
  rpc.close();
  await running;
  const { messages, tools } = required(calls[0]);
  return { sent: JSON.stringify({ messages, tools }), notes };
}
// The installed entry reads the same files. Only the launcher may consult
// PI_HAND_CONFIG, so the extension on its own must not notice it.
async function production() {
  write(personal, intro("Installed text."));
  rmSync(project);
  const mine = await installed("installed-a.jsonl", pinned(), {
    PI_HAND_CONFIG: selected,
  });
  assert.match(mine.sent, /pictx · Working context\\nInstalled text\./u);
  // Without the files our launchers always pass, choose none and say so.
  const none = await installed("installed-none.jsonl");
  assert.doesNotMatch(none.sent, /Working context\\n|Installed text/u);
  assert.match(none.notes.join("\n"), /^pi-hand settings are off\. .*them\.$/u);
  rmSync(personal);
  const { sent } = await installed("installed-b.jsonl", pinned());
  assert.match(sent, /pictx · Working context\\nKeep the evidence/u);
  assert.doesNotMatch(sent, /make your first tool call|Development mode/u);
}
function reports() {
  write(personal, intro("Personal text."));
  write(project, intro("Unapproved SENTINEL."));
  const local = show();
  assert.equal(local.code, 0);
  assert.doesNotMatch(local.text, /SENTINEL/u);
  assert.match(
    local.text,
    /personal +used.*\n +project +blocked.*\n +these contents are not approved/u,
  );
  assert.equal(local.revision, "ac8f426421ca");
  const relative = show([], checkout, {
    PI_HAND_CONFIG: "trial.toml",
    XDG_CONFIG_HOME: "cfg",
  });
  assert.equal(relative.code, 0);
  assert.equal(relative.revision, "ddfe1d7b5cc2");
  assert.match(
    relative.text,
    /selected +used.*trial\.toml\n +personal +ignored +PI_HAND_CONFIG.*\n +project +ignored +PI_HAND_CONFIG/u,
  );
  assert.match(relative.text, /XDG_CONFIG_HOME is relative/u);
  for (const [result, reason] of [
    [show(["--config=none.toml"]), "file not found"],
    [
      show([], checkout, { PI_HAND_CONFIG: "" }),
      "PI_HAND_CONFIG needs a file path",
    ],
    [show([], home), "Start from the checkout"],
  ] as const) {
    assert.equal(result.code, 1);
    assert.ok(result.text.includes(reason));
  }
}
try {
  trust(true);
  await Bun.write(join(checkout, "start.ts"), Bun.file("start.ts"));
  await precedence();
  await coldExtension();
  await approval();
  await reload();
  await cold();
  await reminders();
  await access();
  write(project, intro("Concurrent."));
  await overlappingApproval(layered());
  await unusableApproval(layered(), join(home, ".local/state"), (text) =>
    write(project, intro(text)),
  );
  const bodies = JSON.stringify(requests);
  for (const private_ of [
    "SENTINEL",
    "config.toml",
    ".pi-hand",
    "trial.toml",
    "has no effect",
    "Nothing was sent",
    "pictx reminders unavailable",
  ]) {
    assert.ok(!bodies.includes(private_), private_);
  }
  const saved = readFileSync(join(home, "session-0.jsonl"), "utf8");
  assert.ok(!saved.includes("hand-settings") && !saved.includes("config.toml"));
  check("PRIVATE requests", requests.length, 53);
  await production();
  reports();
  for (const guide of ["inline", "first-call"]) {
    write(selected, `pictx.guide = "${guide}"`);
    await stablePrompt(explicit(), guide);
  }
  console.log("\nCOMPLETE_CONFIG");
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
