// What the client module asks for, because WebAssembly has no files, no other programs and
// no clipboard.
import { execFile } from "node:child_process";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { field, objectJSON } from "../src/values.ts";
import { readFolder } from "./at-files.ts";
import { beside } from "./platform.ts";
import { cleanEnv, given, helper, remote } from "./wasm-env.ts";
import { heard } from "./wasm-face.ts";
import { keeper } from "./wasm-file.ts";
import type { Gallery } from "./wasm-gallery.ts";
import { nothing, stampOf } from "./wasm-scan.ts";
import type { Found } from "./wasm-scan.ts";

const string = (value: unknown) => (typeof value === "string" ? value : "");

export function agentFolder(set = process.env.PI_CODING_AGENT_DIR ?? "") {
  const windows = process.platform === "win32";
  return set === "~" ||
    set.startsWith("~/") ||
    (windows && set.startsWith("~\\"))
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
  if (process.platform === "linux") {
    // Pi would also take a program from a folder of the project.
    const { copyWords } = await import("./wasm-picture.ts");
    return copyWords(text);
  }
  // Pi knows every clipboard, but takes long to load.
  const { copyToClipboard } = await import("@earendil-works/pi-coding-agent");
  await copyToClipboard(text);
  return true;
}
/** The names beside a file, also if it is not there itself. */
const neighbours = (path: string) => readdir(dirname(path)).catch(() => []);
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
/** What a program of ours prints, if there is one and it ends well and in time. */
function printed(name: string, options: Array<string>, signal: AbortSignal) {
  const script = given(name);
  if (!script) {
    return nothing;
  }
  const [program = "", ...args] = helper(script, ...options);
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
  try {
    const { picture } = await import("./wasm-picture.ts");
    const { data, mimeType } = await picture(path, said, signal);
    return { ...nothing, ok: true, data, mime: mimeType };
  } catch (error) {
    const why = string(field(error, "message"));
    return { ...nothing, text: why || "Could not read the picture." };
  }
}

/** Ctrl+V. */
async function paste(_: string, what: string, signal: AbortSignal) {
  try {
    const { pasted } = await import("./wasm-picture.ts");
    const got = await pasted(what === "pictures", signal);
    if (!got) {
      return { ...nothing, text: "There is no text on the clipboard." };
    }
    return "text" in got
      ? { ...nothing, ok: true, text: got.text, mime: "text/plain" }
      : { ...nothing, ok: true, data: got.data, mime: got.mimeType };
  } catch (error) {
    return {
      ...nothing,
      text: string(field(error, "message")) || "Could not read the clipboard.",
    };
  }
}

/** On a thread of its own, which goes when nobody waits for it. */
function long(module: string, type: string, path: string, signal: AbortSignal) {
  const { promise, resolve: found } = Promise.withResolvers<Found>();
  const thread = new Worker(beside("wasm-work"), {
    workerData: { type, path, module },
  });
  signal.addEventListener("abort", () => void thread.terminate());
  thread.once("message", found);
  thread.once("error", () => found(nothing));
  thread.once("exit", () => found(nothing));
  return promise;
}

const file = (pictures: Gallery, request: string) =>
  pictures.make("pictures_file", new TextEncoder().encode(request));
type Work = (
  path: string,
  text: string,
  signal: AbortSignal,
) => Found | Promise<Found>;
const worksOf = (
  module: string,
  pictures: Gallery,
): Partial<Record<string, Work>> => ({
  "on-file": keeper(),
  files: (path, _, signal) => long(module, "files", path, signal),
  sessions: (path, _, signal) => long(module, "sessions", path, signal),
  describe: (path, _, signal) => long(module, "describe", path, signal),
  folder: async (path) => done(true, await readFolder(path)),
  exists: async (path) => done(existsSync(path), await neighbours(path)),
  unchanged: (path, stamp) => done(unchanged(path, stamp)),
  "save-theme": (_, text) => done(save("pi-hand-theme.json", text)),
  "save-model": (_, text) => done(save("pi-hand-model.json", text)),
  copy: async (_, text) => done(await copy(text)),
  "copy-svg": async (_, request) => {
    const text = new TextDecoder().decode(await file(pictures, request));
    const ok = text !== "" && (await copy(text).catch(() => false));
    // The client can still give it to the terminal.
    return { ...nothing, ok, text };
  },
  "copy-picture": async (machine, request) => {
    const { copyPicture, holdThere } = await import("./wasm-picture.ts");
    const png = await file(pictures, request);
    const hold = string(objectJSON(request).hold);
    return done(
      await (machine ? holdThere(machine, hold, png) : copyPicture(png)),
    );
  },
  async machines(_, __, signal) {
    const { machines } = await import("./wasm-picture.ts");
    return { ...nothing, ok: true, text: await machines(signal) };
  },
  "ask-machines": async (_, question, signal) => {
    const { askMachines } = await import("./wasm-picture.ts");
    return done(true, await askMachines(objectJSON(question), signal));
  },
  providers: (_, __, signal) => printed("PROVIDERS", [], signal),
  updates: (_, quiet, signal) =>
    printed("UPDATES", quiet ? [quiet] : [], signal),
  load,
  paste,
  async peek(_, __, signal) {
    const { imageStamp } = await import("./wasm-peek.ts");
    return { ...nothing, ok: true, text: await imageStamp(signal) };
  },
});

type Tell = (kind: number, input: Uint8Array) => void;
/** `folder` holds the modules. */
export function asks(folder: string, pictures: Gallery) {
  const running = new Map<unknown, AbortController>();
  const module = join(folder, "sessions.wasm");
  const works = worksOf(module, pictures);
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
