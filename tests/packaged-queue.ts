// Waiting prompts in the published package: the real client in a terminal, real
// Pi and captured request bodies. Each scene runs in its own process.
//   bun run pack:npm && bun tests/packaged-queue.ts [node|bun|zip] [SCENE]
// zip starts the installed Windows archive with Node, on this system:
//   bun run release:windows && bun tests/packaged-queue.ts zip
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { availableParallelism } from "node:os";
import { closeTrap, home, strays } from "./packaged-workspace.ts";
import { server } from "./fixture.ts";
import { Lab, prompts } from "./queue-lab.ts";
import type { Launch } from "./queue-lab.ts";
import { cancelling, editing, holding, running } from "./queue-scenes.ts";
import { repeating } from "./queue-repeats.ts";
import { ruled } from "./queue-rule.ts";
import { reloading } from "./queue-reload.ts";
import { switching } from "./queue-switch.ts";
import { owning } from "./queue-owner.ts";
import { doubting } from "./queue-doubt.ts";
import { forking } from "./fork-scenes.ts";
import { finding } from "./at-scenes.ts";
import type { Scene } from "./queue-scenes.ts";
import { required } from "./required.ts";

const scenes: Record<string, Scene> = {
  ...cancelling,
  ...editing,
  ...running,
  ...repeating,
  ...ruled,
  ...reloading,
  ...switching,
  ...owning,
  ...doubting,
  ...holding,
  ...forking,
  ...finding,
};
const isLaunch = (value: string): value is Launch =>
  ["node", "bun", "zip"].includes(value);

async function play(runtime: Launch, name: string) {
  const scene = required(scenes[name]);
  const lab = await Lab.open(runtime, scene);
  try {
    await scene.run(lab);
    await lab.quit();
    assert.deepEqual(strays, [], "only the loopback fixture may be contacted");
    console.log(`${runtime} QUEUE ${name} · ${lab.turns.length} requests`);
  } catch (error) {
    console.error(
      runtime,
      name,
      lab.turns.map(({ body }) => prompts(body).map(({ text }) => text)),
    );
    throw error;
  } finally {
    lab.stop();
  }
}
// Several at once, but leave most of the machine alone.
async function playAll(list: Array<[Launch, string]>) {
  const next = list.values();
  const failed: Array<string> = [];
  async function worker() {
    for (const [runtime, name] of next) {
      const scene = Bun.spawn(
        [process.execPath, import.meta.path, runtime, name],
        { stdio: ["ignore", "inherit", "inherit"] },
      );
      if ((await scene.exited) !== 0) {
        failed.push(`${runtime} ${name}`);
      }
    }
  }
  const size = Math.max(2, Math.min(8, Math.floor(availableParallelism() / 3)));
  await Promise.all(Array.from({ length: size }, worker));
  assert.deepEqual(failed, []);
}

const [mode, only] = process.argv.slice(2);
try {
  if (mode && isLaunch(mode) && only) {
    await play(mode, only);
  } else {
    const names = Object.keys(scenes);
    const list = (runtime: Launch) =>
      names.map((name): [Launch, string] => [runtime, name]);
    if (mode === "zip") {
      await playAll([["zip", "follow-ups"]]);
      console.log("COMPLETE_QUEUE the Windows ZIP layout");
    } else {
      const runtimes: Array<Launch> =
        mode === "node" || mode === "bun" ? [mode] : ["node", "bun"];
      await playAll(runtimes.flatMap(list));
      console.log(
        `COMPLETE_QUEUE ${names.length} scenes on ${runtimes.join(" and ")}`,
      );
    }
  }
} finally {
  closeTrap();
  await server.stop(true);
  rmSync(home, { recursive: true, force: true });
}
