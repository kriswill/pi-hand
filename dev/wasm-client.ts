// The client in blood/ as WebAssembly, in Bun or Node: a trial. It takes the place of the
// native client, with the same environment from its launcher:
//   dev/wasm-client.ts FOLDER [pi-hand options]
// FOLDER holds client.wasm and pictures.wasm. The modules decide and draw. This program has
// the terminal, Pi, the files and the clock.
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { field, objectJSON } from "../src/values.ts";
import { bunFlags } from "../tui/platform.ts";
import { agentFolder, answer } from "./wasm-asks.ts";
import { face, heard, said } from "./wasm-face.ts";
import type { Message } from "./wasm-face.ts";
import { startPi } from "./wasm-pi.ts";
import type { Pi } from "./wasm-pi.ts";
import { start } from "./wasm-start.ts";
import { openTerminal } from "./wasm-terminal.ts";
import type { Terminal } from "./wasm-terminal.ts";

const decoder = new TextDecoder();
const encoder = new TextEncoder();
type Tell = (kind: number, input?: Uint8Array) => void;

// For the client alone. Pi and the commands that it runs must not see them.
const launcher = new Set(
  "PI EXTENSION PI_ENTRY SETTINGS ASK_TRUST TRUST PROVIDERS UPDATES CHECK_UPDATES COMMAND RUNTIME PLATFORM DEV"
    .split(" ")
    .map((name) => `PI_HAND_${name}`),
);
function openPi(args: Array<string>, trust: string, tell: Tell) {
  const { PI_HAND_PI: program = "pi", PI_HAND_PI_ENTRY: entry } = process.env;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !launcher.has(name)),
  );
  return startPi(
    entry ? [program, ...bunFlags, entry, ...args] : [program, ...args],
    trust ? { ...env, PI_HAND_TRUST: trust } : env,
    {
      output: (chunk) => tell(heard.output, chunk),
      ended: (why) => tell(heard.ended, encoder.encode(why)),
    },
  );
}
/** Starts its thread with the first picture. */
function gallery(file: string, tell: Tell) {
  let artist: Worker | undefined;
  return {
    draw(request: Uint8Array) {
      if (!artist) {
        artist = new Worker(new URL("./wasm-draw.ts", import.meta.url), {
          workerData: file,
        });
        artist.on("message", (done: Uint8Array) => tell(heard.drawn, done));
      }
      artist.postMessage(request);
    },
    close: () => artist?.terminate(),
  };
}

/** Pi's arguments, from the client. */
function listed(body: Uint8Array) {
  const list: unknown = JSON.parse(decoder.decode(body));
  return Array.isArray(list) ? list.map(String) : [];
}

/** Runs one client until the user quits, and answers why it ended. */
function run(folder: string, argv: Array<string>) {
  const { promise, resolve } = Promise.withResolvers<string>();
  const client = face(join(folder, "client.wasm"), start(argv, agentFolder()));
  const pictures = gallery(join(folder, "pictures.wasm"), tell);
  const open: { terminal?: Terminal; pi?: Pi; timer?: NodeJS.Timeout } = {};
  let args: Array<string> = [];
  let over = false;

  const begin = (trust: string) => (open.pi = openPi(args, trust, tell));
  async function end(why: string) {
    over = true;
    clearTimeout(open.timer);
    open.terminal?.close();
    await Promise.all([open.pi?.stop(), pictures.close()]);
    resolve(String(field(objectJSON(why), "why") ?? "the terminal has gone"));
  }
  const acts = new Map<number, (body: Uint8Array) => void>([
    [said.screen, (body) => open.terminal?.write(body)],
    [said.pi, (body) => open.pi?.write(body)],
    [
      said.ask,
      (body) =>
        void answer(decoder.decode(body)).then((done) =>
          tell(heard.done, encoder.encode(done)),
        ),
    ],
    [said.draw, (body) => pictures.draw(body)],
    [said.trust, (body) => begin(decoder.decode(body))],
    [said.fault, (body) => void open.pi?.stop(decoder.decode(body))],
    [said.leaving, (body) => void end(decoder.decode(body))],
  ]);
  function act({ kind, body }: Message) {
    if (kind !== said.start) {
      return acts.get(kind)?.(body);
    }
    args = listed(body);
    // With a question about trust, Pi waits for its answer.
    if (!process.env.PI_HAND_ASK_TRUST) {
      begin(process.env.PI_HAND_TRUST ?? "");
    }
  }
  /** Tells the client what happened, and does what follows from it. */
  function tell(kind: number, input?: Uint8Array) {
    if (over) {
      return;
    }
    const { wait, messages } = client(kind, input);
    clearTimeout(open.timer);
    if (wait !== undefined) {
      open.timer = setTimeout(() => tell(heard.tick), wait);
    }
    for (const message of messages) {
      act(message);
    }
  }
  open.terminal = openTerminal({
    tell,
    gone: () => void end("{}"),
  });
  open.terminal.measure();
  return promise;
}

async function main() {
  const [folder, ...argv] = process.argv.slice(2);
  if (!folder || !process.env.PI_HAND_EXTENSION) {
    throw Error("usage: dev/wasm-client.ts FOLDER [pi-hand options]");
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw Error("pi-hand requires an interactive terminal.");
  }
  const why = await run(folder, argv);
  if (why !== "quit") {
    throw Error(`Not in this trial yet: ${why}`);
  }
}
try {
  await main();
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
