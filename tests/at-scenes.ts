// `@` on real Pi: the list on the screen and the path in the next request.
import assert from "node:assert/strict";
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { at, write } from "./packaged-workspace.ts";
import type { Lab } from "./queue-lab.ts";
import type { Scene } from "./queue-scenes.ts";
import { required } from "./required.ts";

function plant(lab: Lab, git: boolean) {
  for (const file of [
    "README.md",
    "src/pump.ts",
    "src/valves/valve-a.ts",
    "my notes/row 9.md",
    "node_modules/x/valve.js",
  ]) {
    write(join(lab.dir, file), "synthetic\n");
  }
  if (git) {
    write(join(lab.dir, ".gitignore"), "node_modules\nchecks.png\n");
    const init = Bun.spawnSync(
      [required(Bun.which("git")), "init", "-q", lab.dir],
      { stdin: "ignore" },
    );
    assert.equal(init.exitCode, 0);
  }
}
async function find(lab: Lab, text: string, first: string) {
  lab.keys(text);
  await lab.sees(new RegExp(` ❯ ${first}(?: +folder)?$`, "mu"));
}
async function letters(lab: Lab, git: boolean) {
  plant(lab, git);
  await lab.idle();
  await find(lab, "Look at @valve-", String.raw`src/valves/valve-a\.ts`);
  assert.doesNotMatch(lab.terminal.screen(), /valve\.js/u);
  lab.keys("Tab");
  await lab.sees(/^› Look at src\/valves\/valve-a\.ts$/mu);
  lab.keys("now", "Enter");
  (await lab.turn(1)).end();
  lab.got(["Look at src/valves/valve-a.ts now"]);
}

export const finding: Record<string, Scene> = {
  "@ with letters, Tab, more text and Enter": {
    run: (lab) => letters(lab, true),
  },
  "@ in a project without Git": { run: (lab) => letters(lab, false) },
  "@ with a PATH without Git": {
    env: { PATH: at("empty") },
    async run(lab) {
      // One in the project is never started.
      const ran = join(lab.dir, "ran");
      const planted = join(lab.dir, "git");
      writeFileSync(planted, `#!/bin/sh\n: > '${ran}'\n`);
      chmodSync(planted, 0o755);
      await letters(lab, false);
      assert.ok(!existsSync(ran), "the project's git ran");
    },
  },
  "@ and a fast Enter without a match": {
    async run(lab) {
      plant(lab, true);
      await lab.idle();
      lab.terminal.write("Summarize this for @Nadia\r");
      (await lab.turn(1)).end();
      lab.got(["Summarize this for @Nadia"]);
    },
  },
  "@ and a fast Enter on a file that is gone": {
    async run(lab) {
      plant(lab, true);
      await lab.idle();
      await find(lab, "Compare @pump", String.raw`src/pump\.ts`);
      lab.keys("Tab");
      await lab.sees(/^› Compare src\/pump\.ts$/mu);
      rmSync(join(lab.dir, "src/pump.ts"));
      lab.terminal.write("with @pump\r");
      await lab.sees(/^› Compare src\/pump\.ts with @pump$/mu);
      await lab.quiet("the marked file is gone");
      lab.keys("Enter");
      (await lab.turn(1)).end();
      lab.got(["Compare src/pump.ts with @pump"]);
    },
  },
  "@ and a fast Enter, before the folder is read": {
    async run(lab) {
      await lab.idle();
      await find(lab, "Try @..", String.raw`\.\./`);
      lab.terminal.write("/unp\r");
      await lab.sees(/^› Try \.\.\/unpacked\/$/mu);
      await lab.sees(/ ❯ \.\.\/unpacked\/package\/ +folder$/mu);
      await lab.quiet("Enter took the folder");
      lab.keys("Escape");
      await lab.gone("❯");
      lab.keys("Enter");
      (await lab.turn(1)).end();
      lab.got(["Try ../unpacked/"]);
    },
  },
  "@ folder by folder, where Enter does not send": {
    async run(lab) {
      plant(lab, true);
      await lab.idle();
      await find(lab, "@sr", "src/");
      lab.keys("Enter");
      await lab.sees(/^› src\/$/mu);
      await lab.sees(/ ❯ src\/pump\.ts$/mu);
      lab.keys("Down", "Enter");
      await lab.sees(/^› src\/valves\/$/mu);
      await lab.sees(/ ❯ src\/valves\/valve-a\.ts$/mu);
      lab.keys("Enter");
      await lab.sees(/^› src\/valves\/valve-a\.ts$/mu);
      await lab.quiet("Enter took a row");
      await find(lab, "and @row", String.raw`my notes/row 9\.md`);
      lab.keys("Enter");
      await lab.sees('"my notes/row 9.md"');
      await lab.quiet("Enter took a row");
      lab.keys("Enter");
      (await lab.turn(1)).end();
      lab.got(['src/valves/valve-a.ts and "my notes/row 9.md"']);
    },
  },
};
