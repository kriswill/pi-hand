// Ctrl+Z in a real shell with job control, and `fg`: the shell gets its terminal back, and
// the draft is still there afterwards. With a scripted Pi. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { program } from "../dev/client-program.ts";
import { isolatedEnv, quotePosix } from "../tui/platform.ts";
import { nativeTerminal, removeFolder } from "./native-terminal.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-stop.ts CLIENT");
}
const command = program(client).map(quotePosix).join(" ");

/** Pi's process, from its own log. */
const piIn = (log: string) =>
  Number(/^pid (\d+)$/mu.exec(readFileSync(log, "utf8"))?.[1]);
/** `key` is how the terminal sends Ctrl+Z. */
async function stopped(key: string) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-stop-")));
  const log = join(home, "log");
  const terminal = await nativeTerminal(
    ["/bin/bash", "--norc", "--noprofile", "-i"],
    home,
    {
      ...isolatedEnv(home, home),
      LANG: "C.UTF-8",
      PS1: "SHELL> ",
      SSH_TTY: "/dev/pts/0",
      PI_HAND_PI: process.execPath,
      PI_HAND_PI_ENTRY: join(import.meta.dir, "fake-pi.ts"),
      PI_HAND_EXTENSION: "unused",
      FAKE_PI: "refuse",
      FAKE_LOG: log,
    },
  );
  const { keys, waitFor, raw, screen } = terminal;
  try {
    await waitFor("SHELL>");
    keys(command, "Enter");
    await waitFor("READY");
    await waitFor("? for shortcuts");
    keys("a draft");
    await waitFor("a draft");
    for (const written of ["a draft", "a draft and more"]) {
      const from = raw().length;
      keys(key);
      await waitFor("SHELL>");
      for (const mode of ["1049", "2004"]) {
        const at = raw().indexOf(`\u001b[?${mode}l`, from);
        assert.notEqual(at, -1, `mode ${mode} stays on`);
      }
      // The shell reads whole lines again.
      keys(
        String.raw`stty -a | tr ' ' '\n' | grep -x -e icanon -e -icanon`,
        "Enter",
      );
      await waitFor(/^icanon$/mu);
      keys("fg", "Enter");
      await waitFor("READY");
      await waitFor(written);
      keys(" and more");
      await waitFor(`${written} and more`);
    }
    keys("C-c");
    await waitFor("Ask anything");
    keys("C-c");
    await waitFor("SHELL>");
    keys("echo ended $?", "Enter");
    await waitFor("ended 0");
    assert.throws(() => process.kill(piIn(log), 0), "Pi still runs");
  } catch (error) {
    throw Error(`${String(error)}\n${screen()}`, { cause: error });
  } finally {
    // An interactive shell ignores a polite end.
    process.kill(terminal.pid, "SIGKILL");
    await terminal.close();
    await removeFolder(home);
  }
}
if (process.platform === "win32") {
  console.log("Windows stops no programs.");
} else {
  // As a byte, and by the Kitty keyboard protocol.
  await Promise.all([stopped("\u001a"), stopped("\u001b[122;5u")]);
  console.log("Ctrl+Z: back to the shell and on again passed.");
}
