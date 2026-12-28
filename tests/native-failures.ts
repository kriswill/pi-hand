// The native client against a scripted Pi that misbehaves: see fake-pi.ts.
// Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedEnv } from "../tui/platform.ts";
import { nativeTerminal, removeFolder } from "./native-terminal.ts";
import type { NativeTerminal } from "./native-terminal.ts";

type Session = NativeTerminal & {
  quit: (limit: number) => Promise<void>;
  log: () => string;
};
const modes: Record<string, (session: Session) => Promise<void>> = {
  async refuse({ keys, clear, waitFor, quit }) {
    keys("hello", "Enter");
    await waitFor("No API key");
    await waitFor(/─\s*hello/);
    clear();
    await waitFor("Ask anything");
    await quit(4000);
  },
  async handled({ keys, waitFor, quit }) {
    keys("hello", "Enter");
    await waitFor("TOOK IT");
    await waitFor("Enter sends");
    await waitFor("Ask anything");
    await quit(4000);
  },
  async crash({ keys, clear, waitFor, screen, quit }) {
    keys("hello", "Enter");
    await waitFor("Pi stopped ·");
    await waitFor("Pi stopped: line one");
    assert.match(screen(), /Boom/);
    keys("kept", "Enter");
    await waitFor("kept");
    clear();
    await waitFor("kept", true);
    await quit(4000);
  },
  async malformed({ keys, waitFor, quit }) {
    keys("hello", "Enter");
    await waitFor("Pi stopped ·");
    await quit(4000);
  },
  async flood({ keys, stop, waitFor, quit }) {
    keys("hello", "Enter");
    await waitFor("AFTER FLOOD");
    // This Pi never settles.
    stop();
    await waitFor("Stopping…");
    await quit(4000);
  },
  async stubborn({ quit, log }) {
    const asked = performance.now();
    await quit(9000);
    // Pi gets three seconds to finish on its own.
    assert(performance.now() - asked > 2500);
    if (process.platform !== "win32") {
      assert.match(log(), /eof\nSIGTERM/);
    }
  },
  async hung({ keys, stop, paste, waitFor, quit }) {
    paste("x".repeat(300_000));
    keys("Enter");
    await waitFor("Working…");
    stop();
    await waitFor("Stopping…");
    await quit(9000);
  },
};
async function run(client: string, mode: string) {
  const home = await mkdtemp(join(tmpdir(), "hand-failure-"));
  const file = join(home, "log");
  const terminal = await nativeTerminal([client], home, {
    ...isolatedEnv(home, home),
    LANG: "C.UTF-8",
    PI_HAND_PI: process.execPath,
    PI_HAND_PI_ENTRY: join(import.meta.dir, "fake-pi.ts"),
    PI_HAND_EXTENSION: "unused",
    FAKE_PI: mode,
    FAKE_LOG: file,
  });
  const log = () => readFileSync(file, "utf8");
  async function quit(limit: number) {
    terminal.leave();
    const code = await terminal.exit(limit);
    assert.equal(code, 0, `${mode} did not quit:\n${terminal.screen()}`);
    const pid = Number(/^pid (\d+)$/m.exec(log())?.[1]);
    assert.throws(() => process.kill(pid, 0), `${mode} left Pi running`);
  }
  try {
    await terminal.waitFor("READY");
    // Before that, Enter keeps the prompt.
    await terminal.waitFor("Enter sends");
    await modes[mode]?.({ ...terminal, quit, log });
  } finally {
    await terminal.close();
    await removeFolder(home);
  }
}

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-failures.ts NATIVE_CLIENT");
}
const names = Object.keys(modes);
const results = await Promise.allSettled(
  names.map((mode) => run(client, mode)),
);
const failed = results.flatMap((result, i) =>
  result.status === "rejected" ? [`${names[i]}: ${String(result.reason)}`] : [],
);
if (failed.length) {
  throw Error(failed.join("\n\n"));
}
console.log(`Native client with a failing Pi: ${names.join(", ")} passed.`);
