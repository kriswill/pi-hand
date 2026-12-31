// What the client module asks for, because WebAssembly has no files and no clipboard.
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { field, objectJSON } from "../src/values.ts";
import { readFolder } from "../tui/at-files.ts";
import { heard } from "./wasm-face.ts";
import { nothing, stampOf } from "./wasm-scan.ts";
import type { Found } from "./wasm-scan.ts";
import { remote } from "./wasm-start.ts";

const string = (value: unknown) => (typeof value === "string" ? value : "");

export function agentFolder(set = process.env.PI_CODING_AGENT_DIR ?? "") {
  return set === "~" || set.startsWith("~/")
    ? join(homedir(), set.slice(1))
    : resolve(set || join(homedir(), ".pi/agent"));
}
// At once: what the screen says next is that it is done.
function save(name: string, text: string) {
  const file = join(agentFolder(), name);
  const next = `${file}.${process.pid}`;
  writeFileSync(next, text, { mode: 0o600 });
  renameSync(next, file);
  return true;
}
async function copy(text: string) {
  if (remote()) {
    return false;
  }
  // Pi knows every clipboard, but takes long to load.
  const { copyToClipboard } = await import("@earendil-works/pi-coding-agent");
  await copyToClipboard(text);
  return true;
}
/** The names beside a file, also if it is not there itself. */
const beside = (path: string) => readdir(dirname(path)).catch(() => []);
const done = (ok: boolean, names: Array<string> = []): Found => ({
  ...nothing,
  ok,
  names,
});
function unchanged(path: string, stamp: string) {
  try {
    return stampOf(path) === stamp;
  } catch {
    return false;
  }
}

type Tell = (kind: number, input: Uint8Array) => void;
/** `folder` holds the modules. */
export function asks(folder: string) {
  const threads = new Set<Worker>();
  function long(type: string, path: string) {
    const { promise, resolve: found } = Promise.withResolvers<Found>();
    const thread = new Worker(new URL("./wasm-work.ts", import.meta.url), {
      workerData: { type, path, module: join(folder, "sessions.wasm") },
    });
    threads.add(thread);
    thread.once("message", found);
    thread.once("error", () => found(nothing));
    thread.once("exit", () => {
      threads.delete(thread);
      found(nothing);
    });
    return promise;
  }
  /** Not every request works in this trial yet. */
  async function work(
    type: string,
    path: string,
    text: string,
  ): Promise<Found> {
    switch (type) {
      case "files":
      case "sessions":
      case "describe":
        return long(type, path);
      case "folder":
        return done(true, await readFolder(path));
      case "exists":
        return done(existsSync(path), await beside(path));
      case "unchanged":
        return done(unchanged(path, text));
      case "save-theme":
        return done(save("pi-hand-theme.json", text));
      case "save-model":
        return done(save("pi-hand-model.json", text));
      case "copy":
        return done(await copy(text));
      default:
        return nothing;
    }
  }
  return {
    /** Does what a request says. A refusal is an answer too. */
    async answer(request: Uint8Array, tell: Tell) {
      const all = objectJSON(new TextDecoder().decode(request));
      const ask = field(all, "ask");
      const [type = "", path = "", text = ""] = ["type", "path", "text"].map(
        (key) => string(field(ask, key)),
      );
      const found = await work(type, path, text).catch(() => nothing);
      const done = { id: field(all, "id"), ...found, wall: Date.now() };
      tell(heard.done, new TextEncoder().encode(JSON.stringify(done)));
    },
    close: () => Promise.all(Array.from(threads, (x) => x.terminate())),
  };
}
