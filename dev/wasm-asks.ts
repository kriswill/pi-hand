// What the client module asks for, because WebAssembly has no files, no other programs and
// no clipboard.
import { execFile } from "node:child_process";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { field, objectJSON } from "../src/values.ts";
import { readFolder } from "../tui/at-files.ts";
import { cleanEnv, given, helper, remote } from "./wasm-env.ts";
import { heard } from "./wasm-face.ts";
import { nothing, stampOf } from "./wasm-scan.ts";
import type { Found } from "./wasm-scan.ts";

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
/** What a program of ours prints, if it ends well and in time. */
function printed(command: Array<string>, signal: AbortSignal) {
  const [program = "", ...args] = command;
  return new Promise<Found>((found) => {
    execFile(
      program,
      args,
      {
        signal,
        env: cleanEnv(),
        killSignal: "SIGKILL",
        maxBuffer: 8_388_608,
        timeout: 15_000,
        windowsHide: true,
      },
      (error, text) => found(error ? nothing : { ...nothing, ok: true, text }),
    );
  });
}
async function load(path: string, said: string, signal: AbortSignal) {
  const { picture } = await import("./wasm-picture.ts");
  try {
    const { data, mimeType } = await picture(path, said, signal);
    return { ...nothing, ok: true, data, mime: mimeType };
  } catch (error) {
    return { ...nothing, text: string(field(error, "message")) };
  }
}

/** On a thread of its own, which goes when nobody waits for it. */
function long(module: string, type: string, path: string, signal: AbortSignal) {
  const { promise, resolve: found } = Promise.withResolvers<Found>();
  const thread = new Worker(new URL("./wasm-work.ts", import.meta.url), {
    workerData: { type, path, module },
  });
  signal.addEventListener("abort", () => void thread.terminate());
  thread.once("message", found);
  thread.once("error", () => found(nothing));
  thread.once("exit", () => found(nothing));
  return promise;
}

type Tell = (kind: number, input: Uint8Array) => void;
/** `folder` holds the modules. */
export function asks(folder: string) {
  const running = new Map<unknown, AbortController>();
  const module = join(folder, "sessions.wasm");
  type Work = (
    path: string,
    text: string,
    signal: AbortSignal,
  ) => Found | Promise<Found>;
  // One that is missing here is not in the trial yet.
  const works: Partial<Record<string, Work>> = {
    files: (path, _, signal) => long(module, "files", path, signal),
    sessions: (path, _, signal) => long(module, "sessions", path, signal),
    describe: (path, _, signal) => long(module, "describe", path, signal),
    folder: async (path) => done(true, await readFolder(path)),
    exists: async (path) => done(existsSync(path), await beside(path)),
    unchanged: (path, stamp) => done(unchanged(path, stamp)),
    "save-theme": (_, text) => done(save("pi-hand-theme.json", text)),
    "save-model": (_, text) => done(save("pi-hand-model.json", text)),
    copy: async (_, text) => done(await copy(text)),
    providers: (_, __, signal) => printed(helper(given("PROVIDERS")), signal),
    updates: (_, quiet, signal) =>
      printed(helper(given("UPDATES"), ...(quiet ? [quiet] : [])), signal),
    load,
  };
  async function work(id: unknown, ask: unknown) {
    const [type = "", path = "", text = ""] = ["type", "path", "text"].map(
      (key) => string(field(ask, key)),
    );
    const stop = new AbortController();
    running.set(id, stop);
    try {
      return (await works[type]?.(path, text, stop.signal)) ?? nothing;
    } catch {
      return nothing;
    } finally {
      running.delete(id);
    }
  }
  return {
    /** Does what a request says. A refusal is an answer too. */
    async answer(request: Uint8Array, tell: Tell) {
      const all = objectJSON(new TextDecoder().decode(request));
      const { id, ask } = all;
      if (field(ask, "type") === "stop") {
        return running.get(id)?.abort();
      }
      const found = { id, ...(await work(id, ask)), wall: Date.now() };
      tell(heard.done, new TextEncoder().encode(JSON.stringify(found)));
    },
    close() {
      for (const stop of running.values()) {
        stop.abort();
      }
    },
  };
}
