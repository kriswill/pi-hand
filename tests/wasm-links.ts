// Links in a reply inside tmux: they open with a click only if tmux passes them on, and are
// printed otherwise. A stand-in answers for tmux. On real Pi. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { program } from "../dev/client-program.ts";
import { isolatedEnv } from "../tui/platform.ts";
import { nativeTerminal, removeFolder } from "./wasm-terminal.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: wasm-links.ts CLIENT");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, server } = await import("./fixture.ts");
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-links-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
const url = "https://example.com/quay";

/** What the terminal gets when tmux says `features`. `folder` holds the stand-in. */
async function shown(features: string, folder: string) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, "tmux"),
    `#!/bin/sh\n[ "$3" = '#{client_termfeatures}' ] && echo '${features}'\n`,
    { mode: 0o755 },
  );
  const terminal = await nativeTerminal(
    [
      ...program(client ?? ""),
      "--no-mcp",
      "--provider",
      "localtest",
      "--model",
      "fixture",
    ],
    cwd,
    {
      ...isolatedEnv(home, agent),
      LANG: "C.UTF-8",
      SSH_TTY: "/dev/pts/0",
      TERM: "tmux-256color",
      TMUX: "/nowhere,1,0",
      PATH: `${folder}:/usr/bin:/bin`,
      PI_HAND_PI: process.execPath,
      PI_HAND_PI_ENTRY: join(
        import.meta.dir,
        "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
      ),
      PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
    },
  );
  try {
    await terminal.waitFor("? keys");
    fixture.reply = `See [the quay](${url}) now.`;
    terminal.keys("Where", "Enter");
    await terminal.waitFor("the quay");
    await terminal.waitFor("Worked for");
    const found = {
      printed: terminal.screen().includes(url),
      opens: terminal.raw().includes(`;${url}\u001b\\`),
    };
    await terminal.waitFor("? keys");
    terminal.leave();
    assert.equal(await terminal.exit(8000), 0);
    return found;
  } catch (error) {
    throw Error(`${String(error)}\n${terminal.screen()}`, { cause: error });
  } finally {
    await terminal.close();
  }
}
try {
  mkdirSync(join(cwd, ".git"), { recursive: true });
  mkdirSync(agent);
  await configure(agent);
  if (process.platform !== "win32") {
    const opens = { printed: false, opens: true };
    const printed = { printed: true, opens: false };
    const yes = "clipboard,hyperlinks,title";
    // The client asks for a quarter of a second at most, and a busy computer can need longer.
    let found = await shown(yes, join(home, "bin"));
    for (let i = 0; i < 2 && !found.opens; i++) {
      found = await shown(yes, join(home, "bin"));
    }
    assert.deepEqual(found, opens);
    assert.deepEqual(
      await shown("clipboard,title", join(home, "bin")),
      printed,
    );
    // The project could bring a tmux of its own.
    assert.deepEqual(await shown(yes, join(cwd, "bin")), printed);
  }
  console.log("Links inside tmux passed.");
} finally {
  await server.stop(true);
  await removeFolder(home);
}
