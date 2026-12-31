// The client in blood/ as WebAssembly, in Bun or Node: a trial. It takes the place of the
// native client, with the same environment from its launcher:
//   dev/wasm-client.ts FOLDER [pi-hand options]
// FOLDER holds client.wasm, pictures.wasm and sessions.wasm. The modules decide and draw. This program has
// the terminal, Pi, the files and the clock.
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { field, objectJSON } from "../src/values.ts";
import { bunFlags } from "../tui/platform.ts";
import { alarm } from "./wasm-alarm.ts";
import { agentFolder, asks } from "./wasm-asks.ts";
import { face, heard, said } from "./wasm-face.ts";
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
function openPi(open: Open, trust: string, tell: Tell) {
  const { args } = open;
  const { PI_HAND_PI: program = "pi", PI_HAND_PI_ENTRY: entry } = process.env;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !launcher.has(name)),
  );
  open.pi = startPi(
    entry ? [program, ...bunFlags, entry, ...args] : [program, ...args],
    trust ? { ...env, PI_HAND_TRUST: trust } : env,
    {
      output: (chunk) => tell(heard.output, chunk),
      ended: (why) => tell(heard.ended, encoder.encode(why)),
    },
  );
  open.early.splice(0).map(open.pi.write);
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
        // Its pictures stay away then. The next one gets another thread.
        artist.on("error", () => (artist = undefined));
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

// Pi waits for the answer then.
const asksTrust = Boolean(process.env.PI_HAND_ASK_TRUST);

type Act = (body: Uint8Array) => void;
/** `early` is what the client has to say to a Pi that has not started. */
type Open = {
  terminal?: Terminal;
  pi?: Pi;
  /** Pi's arguments. */
  args: Array<string>;
  early: Array<Uint8Array>;
};
/** What goes to the terminal or to Pi as it is. */
const passing = (open: Open): Array<[number, Act]> => [
  [said.screen, (body) => open.terminal?.write(body)],
  [said.modes, (body) => open.terminal?.modes(body)],
  [said.pi, (body) => (open.pi ? open.pi.write(body) : open.early.push(body))],
  [said.fault, (body) => void open.pi?.stop(decoder.decode(body))],
];

type Helper = { close: () => Promise<number | Array<number>> | undefined };
const allClosed = ({ pi }: Open, ...helpers: Array<Helper>) =>
  Promise.allSettled([pi?.stop(), ...helpers.map((x) => x.close())]);

/** Runs one client until the user quits. Fails if it ends in any other way. */
function run(folder: string, argv: Array<string>) {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const client = face(folder, (x) => start(argv, agentFolder(), x));
  const errands = asks(folder);
  const pictures = gallery(join(folder, "pictures.wasm"), tell);
  const bell = alarm(() => tell(heard.tick));
  const open: Open = { args: [], early: [] };
  let over = false;

  /** The only way out. The terminal comes first, and Pi never stays behind. */
  function end(why?: string) {
    if (!over) {
      over = true;
      bell.off();
      open.terminal?.close();
      void allClosed(open, pictures, errands).then(() =>
        why === undefined ? resolve() : reject(Error(why)),
      );
    }
  }
  const begin = (trust: string) => openPi(open, trust, tell);
  const acts = new Map<number, Act>([
    ...passing(open),
    [said.start, (body) => (open.args = listed(body))],
    [said.ask, (body) => void errands.answer(body, tell)],
    [said.draw, (body) => pictures.draw(body)],
    [said.trust, (body) => begin(decoder.decode(body))],
    [said.leaving, (body) => end(unfinished(body))],
  ]);
  function step(kind: number, input?: Uint8Array) {
    if (over) {
      return;
    }
    const { wait, messages } = client(kind, input);
    bell.set(wait);
    for (const { kind: what, body } of messages) {
      acts.get(what)?.(body);
    }
  }
  /** Tells the client what happened, and does what follows from it. */
  function tell(kind: number, input?: Uint8Array) {
    try {
      const late = bell.late();
      step(kind, input);
      if (late) {
        step(heard.tick);
      }
    } catch (error) {
      // The module must not be called again, and nobody else would end this.
      end(message(error));
    }
  }
  const gone = () => end("The terminal has gone.");
  try {
    open.terminal = openTerminal({ tell, gone });
    open.terminal.measure();
    if (!over && !asksTrust) {
      begin(process.env.PI_HAND_TRUST ?? "");
    }
  } catch (error) {
    end(message(error));
  }
  return promise;
}
/** What the trial cannot do yet, or nothing if the user has quit. */
function unfinished(body: Uint8Array) {
  const why = field(objectJSON(decoder.decode(body)), "why");
  return why === "quit" ? undefined : `Not in this trial yet: ${String(why)}`;
}
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** Exiting gives the terminal back. Being killed by a signal would not. */
function heedSignals() {
  // It reaches us once the terminal is the shell's again, and Pi still has to end.
  process.on("SIGINT", () => {});
  for (const [name, code] of [
    ["SIGHUP", 129],
    ["SIGQUIT", 131],
    ["SIGTERM", 143],
  ] as const) {
    process.on(name, () => process.exit(code));
  }
}
function main() {
  const [folder, ...argv] = process.argv.slice(2);
  if (!folder || !process.env.PI_HAND_EXTENSION) {
    throw Error("usage: dev/wasm-client.ts FOLDER [pi-hand options]");
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw Error("pi-hand requires an interactive terminal.");
  }
  heedSignals();
  return run(folder, argv);
}
// Node opens it on first use, and on a terminal that has gone that never returns.
process.stderr.on("error", () => {});
try {
  await main();
} catch (error) {
  // Something could still hold us here, and it may be that nobody can read this.
  setTimeout(() => process.exit(1), 500);
  process.stderr.write(`${message(error)}\n`, () => process.exit(1));
}
