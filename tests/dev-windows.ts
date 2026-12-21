// Real Windows console, synthetic provider and a disposable source tree.
import assert from "node:assert/strict";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { devLauncher } from "../scripts/dev-launcher.ts";
import { isolatedEnv } from "../tui/platform.ts";

assert.equal(process.platform, "win32");
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, requests, server } = await import("./fixture.ts");
const home = await mkdtemp(join(tmpdir(), "pi hand windows "));
const cwd = join(home, "project"),
  agent = join(home, "agent"),
  copy = join(home, "checkout");
const session = join(home, "my session.jsonl");
const modules = join(home, "dev/node_modules");
try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  await mkdir(join(modules, ".bin"), { recursive: true });
  for (const name of [
    "package.json",
    "src",
    "tui",
    "scripts",
    "dev",
    "tests/terminal-driver.ts",
    "tests/terminal-screen.ts",
    "tests/required.ts",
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
    "junction",
  );
  const launcher = devLauncher(modules, copy);
  let output = "";
  const decoder = new TextDecoder();
  const child = Bun.spawn(
    [
      process.execPath,
      launcher,
      "--no-mcp",
      "--no-extensions",
      "--provider",
      "localtest",
      "--model",
      "fixture",
      "--session",
      session,
    ],
    {
      cwd,
      env: { ...isolatedEnv(home, agent), PI_HAND_CMD_TEST: "EXPANDED" },
      terminal: {
        cols: 120,
        rows: 40,
        data(_, data) {
          output += decoder.decode(data, { stream: true });
        },
      },
    },
  );
  const { terminal } = child;
  assert.ok(terminal);
  const wait = async (text: string) => {
    for (let i = 0; i < 200; i++) {
      // Console hosts may split even a single word across row updates.
      if (
        stripTerminalSequences(output)
          .replaceAll(/[\r\n]/g, "")
          .includes(text)
      ) {
        output = "";
        return;
      }
      if (child.exitCode !== null) {
        break;
      }
      await Bun.sleep(100);
    }
    throw Error(
      `Expected ${text} (exit ${child.exitCode}): ${stripTerminalSequences(output).slice(-2500)}`,
    );
  };
  const submit = (text: string) => terminal.write(text + "\r");
  const header = async () => {
    const [line] = (await readFile(session, "utf8")).split("\n");
    assert.ok(line);
    const value: unknown = JSON.parse(line);
    assert.ok(
      value &&
        typeof value === "object" &&
        "id" in value &&
        typeof value.id === "string",
    );
    return value.id;
  };
  const request = (index: number) => {
    const entry = requests[index];
    assert.ok(entry, `Missing request ${index}`);
    return entry.messages;
  };
  try {
    await wait("fixture · off");
    submit('!!cmd: echo "A&B WIN_%PI_HAND_CMD_TEST%"');
    await wait('"A&B WIN_EXPANDED"');
    fixture.reply = "ORIGINAL RESPONSE";
    submit("original user message");
    await wait("Worked for");
    const id = await header();
    assert.doesNotMatch(
      JSON.stringify(request(0)),
      /WIN_%PI_HAND_CMD_TEST%|WIN_EXPANDED/,
    );
    assert.match(JSON.stringify(request(0)[0]), /pi-hand:reload/);
    submit("/reload");
    await wait("Session restored");
    assert.equal(requests.length, 1);
    const profile = join(copy, "src/profile.ts");
    const original = await readFile(profile, "utf8");
    await writeFile(profile, "export const invalid = ;");
    await wait("Reload failed");
    await writeFile(
      profile,
      original.replace("a terminal harness", "EDIT_MARK a terminal harness"),
    );
    await wait("Session restored");
    fixture.bashCall = {
      description: "Restart live harness",
      command: "pi-hand:reload",
    };
    fixture.repeat = 2;
    fixture.reply = "MODEL FINISHED";
    submit("request restart");
    await wait("Session restored");
    assert.match(JSON.stringify(request(1)[0]), /EDIT_MARK/);
    assert.match(JSON.stringify(request(2).at(-1)), /Reload queued/);
    assert.equal(requests.length, 3);
    // Mirror an agent editing its own accent. Keep the shell busy past the
    // watch debounce so an early restart would interrupt the turn.
    fixture.bashCall = {
      description: "Change the development accent",
      command: `sed -i 's/255, 149, 0/255, 150, 0/' ../checkout/tui/highlight.ts && sleep 1 && echo EDIT_COMPLETE`,
    };
    fixture.repeat = 4;
    fixture.reply = "SELF EDIT FINISHED";
    submit("edit the live accent");
    await wait("Session restored");
    assert.match(
      await readFile(join(copy, "tui/highlight.ts"), "utf8"),
      /255, 150, 0/,
    );
    assert.match(JSON.stringify(request(4).at(-1)), /EDIT_COMPLETE/);
    assert.match(await readFile(session, "utf8"), /SELF EDIT FINISHED/);
    assert.equal(requests.length, 5);
    assert.equal(await header(), id);
    submit("/quit");
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      await Bun.sleep(100);
    }
    assert.equal(child.exitCode, 0);
    console.log(
      "Windows dev: manual, invalid edit, automatic, model reload and self-edit without replay passed.",
    );
  } finally {
    if (child.exitCode === null) {
      child.kill();
    }
    terminal.close();
    await child.exited;
  }
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
