// One client in this terminal, with its Pi and its helpers.
import { join } from "node:path";
import { objectJSON } from "../src/values.ts";
import { alarm } from "./wasm-alarm.ts";
import { agentFolder, asks } from "./wasm-asks.ts";
import { Player } from "./wasm-demo.ts";
import { cleanEnv, given, piCommand } from "./wasm-env.ts";
import { gallery } from "./wasm-gallery.ts";
import type { Gallery } from "./wasm-gallery.ts";
import { face, heard, said } from "./wasm-face.ts";
import { hearParent } from "./wasm-parent.ts";
import { startPi } from "./wasm-pi.ts";
import type { Pi } from "./wasm-pi.ts";
import { start } from "./wasm-start.ts";
import type { Round } from "./wasm-start.ts";
import { openTerminal } from "./wasm-terminal.ts";
import type { Terminal } from "./wasm-terminal.ts";

const decoder = new TextDecoder();
const encoder = new TextEncoder();
type Tell = (kind: number, input?: Uint8Array) => void;

/** What the terminal and Pi go through. With `--demo`, a player reads along and types. The
 * parent of a client in development says something too. */
function around(tell: Tell) {
  const deaf = hearParent((line) => tell(heard.parent, line));
  if (!given("DEMO")) {
    return { tell, stop: deaf };
  }
  const player = new Player((keys) => tell(heard.keys, keys));
  return {
    stop: () => player.stop(),
    tell(kind: number, input?: Uint8Array) {
      if (kind === heard.keys && input) {
        player.typed(input);
      }
      tell(kind, input);
      if (kind === heard.output && input) {
        player.hear(input);
      }
    },
  };
}

function openPi(open: Open, trust: string, tell: Tell) {
  const env = cleanEnv();
  open.pi = startPi(
    piCommand(...open.args),
    trust ? { ...env, PI_HAND_TRUST: trust } : env,
    {
      output: (chunk) => tell(heard.output, chunk),
      ended: (why) => tell(heard.ended, encoder.encode(why)),
    },
  );
  open.early.splice(0).map(open.pi.write);
}
/** Pi's arguments, from the client. */
function listed(body: Uint8Array) {
  const list: unknown = JSON.parse(decoder.decode(body));
  return Array.isArray(list) ? list.map(String) : [];
}
/** As `Farewell` in blood/client/seam.blood. */
function goodbye(body: Uint8Array) {
  const all = objectJSON(decoder.decode(body));
  const { args } = all;
  return {
    why: String(all.why),
    said: String(all.said),
    args: Array.isArray(args) ? args.map(String) : [],
    trust: String(all.trust),
    file: String(all.file),
    id: String(all.id),
  };
}
export type Goodbye = ReturnType<typeof goodbye>;

type Act = (body: Uint8Array) => void;
/** Nothing counts after a goodbye. */
function perform(
  messages: ReturnType<ReturnType<typeof face>>["messages"],
  acts: Map<number, Act>,
  over: () => boolean,
) {
  for (const { kind, body } of messages) {
    if (over()) {
      return;
    }
    acts.get(kind)?.(body);
  }
}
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
  [said.stop, () => open.terminal?.stop()],
  [said.pi, (body) => (open.pi ? open.pi.write(body) : open.early.push(body))],
  [said.parent, (body) => void process.stderr.write(body)],
  [said.fault, (body) => void open.pi?.stop(decoder.decode(body))],
];

type Helper = { close: () => Promise<number> | undefined | void };
const allClosed = (open: Open, now: boolean, ...helpers: Array<Helper>) =>
  Promise.allSettled([
    open.terminal?.close(now),
    open.pi?.stop(),
    ...helpers.map((x) => x.close()),
  ]);

const draw = async (pictures: Gallery, request: Uint8Array, tell: Tell) =>
  tell(heard.drawn, await pictures.make("pictures_draw", request));

/** Runs one client. Answers how it said goodbye, and fails if it did not. */
export function run(folder: string, round: Round) {
  const { promise, resolve, reject } = Promise.withResolvers<Goodbye>();
  const client = face(folder, start(round, agentFolder()));
  const pictures = gallery(join(folder, "pictures.wasm"));
  const errands = asks(folder, pictures);
  const bell = alarm(() => tell(heard.tick));
  const open: Open = { args: [], early: [] };
  let over = false;

  /** The only way out. The terminal comes first, and Pi never stays behind. */
  function end(bye: Goodbye | string) {
    if (!over) {
      over = true;
      bell.off();
      outside.stop();
      const now = typeof bye !== "string" && bye.why === "reload";
      void allClosed(open, now, pictures, errands).then(() =>
        typeof bye === "string" ? reject(Error(bye)) : resolve(bye),
      );
    }
  }
  const outside = around(tell);
  const begin = (trust: string) => openPi(open, trust, outside.tell);
  const acts = new Map<number, Act>([
    ...passing(open),
    [said.start, (body) => (open.args = listed(body))],
    [said.ask, (body) => void errands.answer(body, tell)],
    [said.draw, (body) => void draw(pictures, body, tell)],
    [said.trust, (body) => begin(decoder.decode(body))],
    [said.leaving, (body) => end(goodbye(body))],
  ]);
  function step(kind: number, input?: Uint8Array) {
    if (over) {
      return;
    }
    const { wait, messages } = client(kind, input);
    bell.set(wait);
    perform(messages, acts, () => over);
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
    open.terminal = openTerminal({ tell: outside.tell, gone });
    open.terminal.measure();
    // With a question about trust, Pi waits for its answer.
    if (!over && !round.ask) {
      begin(round.trust);
    }
  } catch (error) {
    end(message(error));
  }
  return promise;
}
export const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
