import assert from "node:assert/strict";
import { mkdtemp, readdir, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { configure, fixture, requests, server } from "./fixture.ts";
import { terminalDriver } from "./terminal-driver.ts";
import { devLauncher } from "../scripts/dev-launcher.ts";
import { required } from "./required.ts";
const root = resolve(import.meta.dir, "..");
const home = await mkdtemp(join(tmpdir(), "drive-test-"));
const agent = join(home, "agent");
const t = terminalDriver(
  root,
  {
    HOME: home,
    TMPDIR: home,
    PATH: process.env.PATH,
    PI_OFFLINE: "1",
    PI_CODING_AGENT_DIR: agent,
    SHELL: "bash",
    LANG: "C.UTF-8",
  },
  15_000,
);
try {
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [root]: true }));
  const launcher = devLauncher(join(home, "node_modules"), root);
  t.start([
    process.execPath,
    launcher,
    "--no-extensions",
    "--no-mcp",
    "--session",
    join(home, "test.jsonl"),
    "--provider",
    "localtest",
    "--model",
    "fixture",
  ]);
  await t.ready();
  const outside = join(home, "synthetic");
  await mkdir(outside);
  await writeFile(join(outside, "SYNTHETIC_PRIVATE_FILENAME_42"), "");
  const steps = [
    { start: true },
    { submit: "Synthetic prompt" },
    { wait: "Offline fixture reply." },
    { type: "/" },
    { key: "Escape" },
    { key: "Backspace" },
    { submit: "/context" },
    { wait: "[All]" },
    { click: "b Hive" },
    { wait: "Working heat" },
    { resize: [80, 25] },
    { key: "Escape" },
    { key: "Escape" },
    { submit: "!echo never" },
    { wait: "Command unavailable" },
    ...(Bun.which("magick") ? [{ screenshot: true }] : []),
    { type: `look ${outside}/` },
    { key: "Tab" },
    { observe: true },
    { key: "Clear" },
    { submit: "/quit" },
    { observe: true },
  ];
  fixture.sequence = steps.map((step) => ({
    command: `pi-hand:drive ${JSON.stringify(step)}`,
    description: "Exercise isolated terminal",
  }));
  fixture.repeat = steps.length;
  fixture.reply = "DONE TESTING DRIVER";
  t.keys("test driver", "Enter", "PRESERVED_DRAFT");
  await t.waitFor(fixture.reply);
  await t.waitFor("PRESERVED_DRAFT");
  assert.match(
    JSON.stringify(required(requests[0]).messages[0]),
    /pi-hand:drive/,
  );
  assert.match(
    JSON.stringify(required(requests[3]).messages.at(-1)),
    /Offline fixture reply/,
  );
  assert.match(
    JSON.stringify(required(requests[8]).messages.at(-1)),
    /Synthetic prompt/,
  );
  assert.match(
    JSON.stringify(required(requests[10]).messages.at(-1)),
    /Working heat/,
  );
  assert.match(
    JSON.stringify(required(requests[15]).messages.at(-1)),
    /Command unavailable/,
  );
  assert.doesNotMatch(
    JSON.stringify(requests),
    /SYNTHETIC_PRIVATE_FILENAME_42/,
  );
  assert.match(
    JSON.stringify(required(requests.at(-2)).messages.at(-1)),
    /Guest exited\./,
  );
  assert.match(
    JSON.stringify(required(requests.at(-1)).messages.at(-1)),
    /Start with pi-hand:drive/,
  );
  assert.doesNotMatch(JSON.stringify(requests), /discard this|PRESERVED_DRAFT/);
  if (Bun.which("magick")) {
    assert.ok(
      JSON.stringify(required(requests.at(-1))).includes(
        "data:image/png;base64,",
      ),
      "missing screenshot on wire",
    );
  }
  await assertClean();
  requests.length = 0;
  fixture.sequence = [{ start: true }, { stop: true }].map((step) => ({
    command: `pi-hand:drive ${JSON.stringify(step)}`,
    description: "Restart guest",
  }));
  fixture.repeat = 2;
  fixture.reply = "Restart verified";
  t.keys("C-c", "restart driver", "Enter");
  await t.waitFor(fixture.reply);
  assert.match(
    JSON.stringify(required(requests[1]).messages.at(-1)),
    /fixture · off/,
  );
  assert.match(
    JSON.stringify(required(requests[2]).messages.at(-1)),
    /Driver stopped/,
  );
  await assertClean();
  console.log(
    "Development driver: resize, draft isolation, clicks, restricted commands and teardown passed.",
  );
} finally {
  t.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}

async function assertClean() {
  for (let i = 0; i < 40; i++) {
    if (!(await readdir(home)).some((name) => name.startsWith("hand-drive-"))) {
      return;
    }
    await Bun.sleep(50);
  }
  assert.fail("Guest directory not removed");
}
