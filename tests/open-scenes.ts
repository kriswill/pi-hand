// `resume` and `login` at the start, in both clients on real Pi: what the user has begun to
// type, and the remembered model. Run by wasm-launch.ts.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bothClients, during, quit } from "./launch-box.ts";
import type { Box } from "./launch-box.ts";

type Fixture = {
  configure: (agent: string) => Promise<void>;
  requests: ReadonlyArray<unknown>;
  model: ReadonlyArray<string>;
};
export const openScenes = (fixture: Fixture) => ({
  ...begun(fixture),
  ...remembered(fixture),
});
const begun = ({ configure, requests, model }: Fixture) => ({
  // Typed or pasted before Pi was there: it stays, and nothing opens over it.
  async begun(box: Box) {
    await configure(box.agent);
    writeFileSync(
      join(box.agent, "extensions/slow.js"),
      `export default (pi) => pi.on("session_start", () => new Promise((done) => setTimeout(done, 1500)));`,
    );
    for (const start of bothClients(box)) {
      for (const command of ["resume", "login"]) {
        const told = `so nothing opened. Type /${command} when`;
        await during(await start([command, ...model]), async (terminal) => {
          const { keys, waitFor, screen } = terminal;
          await waitFor("›");
          assert.ok(!screen().includes(told), "Pi was there too early");
          keys("half a prompt");
          await waitFor("half a prompt");
          await waitFor(told);
          await Bun.sleep(300);
          assert.match(screen(), /› half a prompt/u);
          assert.doesNotMatch(screen(), /type to filter/u);
          terminal.clear();
          await waitFor("half a prompt", true);
          assert.doesNotMatch(screen(), /type to filter/u);
          await quit(terminal);
        });
      }
      // Windows' console gives a program a paste in its own way.
      if (process.platform !== "win32") {
        await during(await start(["resume", ...model]), async (terminal) => {
          const { keys, waitFor, screen } = terminal;
          await waitFor("›");
          keys("\u001b[200~first ");
          await waitFor("so nothing opened. Type /resume when");
          assert.doesNotMatch(screen(), /first/u);
          keys("second\u001b[201~");
          await waitFor(/› first second/u);
          terminal.clear();
          await waitFor("first second", true);
          await quit(terminal);
        });
      }
    }
    assert.equal(requests.length, 0, "Something went to the model");
  },
});
const remembered = ({ configure, requests }: Fixture) => ({
  // The model of the last session is set first. Then the list opens, once.
  async remembered(box: Box) {
    await configure(box.agent);
    const file = join(box.agent, "models.json");
    const text = readFileSync(file, "utf8");
    const two = text.replace(
      /\{"id":"fixture".*?\}/u,
      (one) => `${one},${one.replace("fixture", "remembered")}`,
    );
    assert.notEqual(two, text);
    writeFileSync(file, two);
    writeFileSync(
      join(box.agent, "pi-hand-model.json"),
      '{"provider":"localtest","id":"remembered"}\n',
    );
    for (const start of bothClients(box)) {
      for (const [command, title] of [
        ["resume", /No other saved sessions/u],
        ["login", /Sign in with Pi · type to filter/u],
      ] as const) {
        await during(await start([command, "--no-mcp"]), async (terminal) => {
          const { keys, waitFor, screen } = terminal;
          await waitFor(title);
          keys("Escape");
          await waitFor(title, true);
          // Today’s client has no room for it while the list is open.
          await waitFor(/^ *remembered · /mu);
          keys("/new");
          await waitFor("/new");
          keys("Enter");
          await Bun.sleep(700);
          assert.doesNotMatch(screen(), title);
          await quit(terminal);
        });
      }
    }
    assert.equal(requests.length, 0, "Something went to the model");
  },
});
