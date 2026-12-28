// The native client against a scripted Pi that misbehaves: see fake-pi.ts.
// Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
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
// Lists the ways to sign in, but only the first time.
const listOnce = `const fs = require("node:fs");
if (fs.readFileSync(process.env.FAKE_LOG, "utf8").includes("auth ")) {
  fs.appendFileSync(process.env.FAKE_LOG, "list " + process.pid + "\\n");
  setTimeout(() => {}, 60_000);
} else {
  console.log(JSON.stringify({ name: "Acme key", args: ["acme"] }));
}
`;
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
  async picture({ keys, waitFor, resize, quit }) {
    keys("look", "Enter");
    await waitFor("▀▀▀");
    await waitFor("[Image: it cannot be shown here]");
    resize(50, 24);
    await waitFor("▀▀▀");
    await quit(4000);
  },
  async login({ keys, waitFor, quit, log }) {
    keys("/login");
    await waitFor("/login ");
    keys("Enter");
    await waitFor("❯ Acme key");
    keys("Enter");
    await waitFor("PI SIGNS IN");
    keys("C-c");
    await waitFor("Sign-in cancelled or incomplete.");
    await waitFor("Enter sends");
    const pid = Number(/^auth (\d+)$/m.exec(log())?.[1]);
    assert.throws(() => process.kill(pid, 0), "sign-in still runs");
    // Now the list never comes. Quitting does not wait for it, or leave it behind.
    keys("/login");
    await waitFor("/login ");
    keys("Enter");
    await waitFor("Loading Pi providers");
    for (let i = 0; i < 100 && !log().includes("list "); i++) {
      await Bun.sleep(50);
    }
    keys("Escape");
    await waitFor("Loading Pi providers", true);
    await quit(2000);
    const list = Number(/^list (\d+)$/m.exec(log())?.[1]);
    assert.throws(() => process.kill(list, 0), "the list still loads");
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
  const providers = join(home, "providers.js");
  writeFileSync(providers, listOnce);
  const terminal = await nativeTerminal([client], home, {
    ...isolatedEnv(home, home),
    LANG: "C.UTF-8",
    PI_HAND_PI: process.execPath,
    PI_HAND_PI_ENTRY: join(import.meta.dir, "fake-pi.ts"),
    PI_HAND_EXTENSION: "unused",
    PI_HAND_PROVIDERS: providers,
    FAKE_PI: mode,
    FAKE_PICTURE: join(import.meta.dir, "assets/footer.png"),
    FAKE_LOG: file,
  });
  const log = () => readFileSync(file, "utf8");
  async function quit(limit: number) {
    terminal.leave();
    const code = await terminal.exit(limit);
    assert.equal(code, 0, `${mode} did not quit:\n${terminal.screen()}`);
    for (const [, pid] of log().matchAll(/^pid (\d+)$/gm)) {
      assert.throws(
        () => process.kill(Number(pid), 0),
        `${mode} left Pi running`,
      );
    }
  }
  try {
    if (mode !== "login") {
      await terminal.waitFor("READY");
    }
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
