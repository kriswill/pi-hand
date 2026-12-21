import { required, sessionId } from "./required.ts";
// Exercise real source edits only inside a disposable copy of the checkout.
import assert from "node:assert/strict";
import { cp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { devLauncher } from "../scripts/dev-launcher.ts";
import { configure, fixture, requests } from "./fixture.ts";

import {
  home,
  cwd,
  agent,
  copy,
  modules,
  launcher,
  session,
  terminal,
  screen,
  wait,
  submit,
  restored,
} from "./reload-workspace.ts";
await mkdir(cwd);
await mkdir(agent);
await configure(agent);
await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
await mkdir(copy);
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
);
// Stretch only the selected shutdown so the test can inject terminal input
// after the final idle probe, not into Pi's normal message queue.
const transport = join(copy, "tui/rpc.ts");
const rpcSource = await readFile(transport, "utf8");
const closeAnchor = "    closing = true;";
assert.ok(rpcSource.includes(closeAnchor), "missing RPC shutdown hook");
await writeFile(
  transport,
  rpcSource.replace(
    closeAnchor,
    `
    if (require("node:fs").existsSync("delay-close")) {
      require("node:fs").renameSync("delay-close", "closing-now");
      const release = setInterval(() => {
        if (!require("node:fs").existsSync("release-close")) return;
        clearInterval(release);
        close();
      }, 20);
      return;
    }
    ${closeAnchor}`,
  ),
);
const devProfile = join(copy, "scripts/dev-profile.ts");
const profileSource = await readFile(devProfile, "utf8");
const startAnchor = "setupStandalone(pi, true);";
assert.ok(profileSource.includes(startAnchor), "missing dev profile hook");
await writeFile(
  devProfile,
  `import { existsSync, renameSync } from "node:fs";\n` +
    profileSource.replace(
      startAnchor,
      `${startAnchor}
      pi.on("session_start", async () => {
        if (!existsSync("delay-start")) return;
        renameSync("delay-start", "starting-now");
        while (!existsSync("release-start")) await new Promise(resolve => setTimeout(resolve, 20));
      });`,
    ),
);
// Tag receipt creation, not render calls. The copied client still renders
// the actual timing and colors; reconnects without a restart have no receipt.
const view = join(copy, "tui/view.ts");
const source = await readFile(view, "utf8");
const hook = "reloaded(restored: boolean, elapsedMs: number) {";
const timing = "const full = ` ${label}${timing}`;";
assert.ok(
  source.includes(hook) && source.includes(timing),
  "missing receipt hooks",
);
await writeFile(
  view,
  source
    .replace(
      hook,
      `${hook}
    const fs = require("node:fs");
    fs.appendFileSync("restart-count", "x");
    const generation = fs.statSync("restart-count").size;`,
    )
    .replace(
      timing,
      "const full = ` ${label}${timing} [restart ${generation}]`;",
    ),
);
devLauncher(modules, copy);
await mkdir(join(home, ".local/bin"), { recursive: true });
await symlink(launcher, join(home, ".local/bin/pi-hand-dev"));
await writeFile(join(cwd, "sample.txt"), "before");
const cmd =
  'bun "$CLIENT" --no-mcp --no-extensions --workspace --provider localtest --model fixture --session "$HOME/my session.jsonl"';
terminal.start(`${cmd}; echo EXIT=$?; exec bash --norc`, 115, 40);
await terminal.ready();
assert.ok(terminal.view.hasColor([255, 149, 0], "›"));
fixture.reply = "ORIGINAL RESPONSE";
submit("original user message");
await wait("Worked for");
assert.match(
  JSON.stringify(required(requests[0]).messages[0]),
  /pi-hand:reload/,
);
assert.doesNotMatch(
  JSON.stringify(required(requests[0]).messages[0]),
  /pi-hand:drive/,
);
const header = async () =>
  sessionId(required((await readFile(session, "utf8")).split("\n")[0]));
const id = await header();
submit("/reload");
await wait("Manual reload");
await restored();
assert.equal(await header(), id);
assert.ok(screen().includes("ORIGINAL RESPONSE"));
assert.equal(requests.length, 1);
const profile = join(copy, "src/profile.ts");
const original = await readFile(profile, "utf8");
await writeFile(profile, "export const invalid = ;");
await wait("Reload failed: source did not build");
assert.ok(screen().includes("ORIGINAL RESPONSE"));
terminal.keys("UNSENT DRAFT");
await writeFile(
  profile,
  original.replace("a terminal harness", "EDIT_MARK a terminal harness"),
);
await wait("Source changed");
await Bun.sleep(650);
assert.ok(screen().includes("UNSENT DRAFT"));
assert.ok(screen().includes("reload pending · clear draft"));
terminal.keys("C-c");
await restored();
assert.equal(requests.length, 1);
fixture.bashCall = {
  description: "Restart live harness",
  command: "pi-hand:reload",
};
fixture.repeat = 2;
fixture.reply = "MODEL FINISHED";
submit("request restart");
await wait("Model requested reload");
await restored();
assert.match(JSON.stringify(required(requests[1]).messages[0]), /EDIT_MARK/);
assert.match(
  JSON.stringify(required(requests[2]).messages.at(-1)),
  /Reload queued/,
);
assert.equal(requests.length, 3);
assert.equal(await header(), id);
assert.ok(screen().includes("MODEL FINISHED"));
export { header, id, cmd };
