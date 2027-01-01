// Our own terminal, blood/blootty, for the tests and for the model in development.
import { objectJSON } from "../src/values.ts";
import type { JsonObject } from "../src/values.ts";
import { draw, readFrame } from "./frame.ts";

/** How to start it. Outside the devenv shell there is no compiler, but devenv has it. */
export function program() {
  if (process.env.BLOOTTY_CC && Bun.which("blootty")) {
    return ["blootty"];
  }
  if (Bun.which("devenv")) {
    return ["devenv", "shell", "--", "blootty"];
  }
  throw Error(
    "This needs blootty. Install devenv, or run this in its shell. See docs/DEVELOPMENT.md.",
  );
}

/** Asks one thing after the other. */
export function blootty(command: Array<string>, cwd = process.cwd()) {
  const child = Bun.spawn(command, {
    cwd,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "ignore",
  });
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let rest = "";
  return {
    ask: async (request: JsonObject) => {
      void child.stdin.write(`${JSON.stringify(request)}\n`);
      await child.stdin.flush();
      while (!rest.includes("\n")) {
        const { value, done } = await reader.read();
        if (done) {
          throw Error("The terminal has ended");
        }
        rest += decoder.decode(value, { stream: true });
      }
      const end = rest.indexOf("\n");
      const line = rest.slice(0, end);
      rest = rest.slice(end + 1);
      return objectJSON(line);
    },
    /** It stops the program first. */
    end: async () => {
      await child.stdin.end();
      return child.exited;
    },
    kill: () => {
      child.kill();
    },
  };
}

const LONGEST = 30_000;
const shown = (value: unknown) =>
  typeof value === "string" ? value : JSON.stringify(value);
/** The screen as text, and below it what else there is to know. */
function readable(answer: JsonObject) {
  const { lines, cols, rows, cursor, title, ended } = answer;
  if (!Array.isArray(lines)) {
    return JSON.stringify(answer).slice(0, LONGEST);
  }
  const facts = [
    `${shown(cols)}×${shown(rows)}`,
    cursor ? `cursor ${shown(cursor)}` : "cursor hidden",
    title ? `title ${shown(title)}` : "",
    ended === null ? "running" : `ended: ${shown(ended)}`,
  ];
  return `${lines.map(String).join("\n").trimEnd().slice(0, LONGEST)}\n[${facts.filter(Boolean).join(" · ")}]`;
}

/** What went wrong, and the screen if it says more. */
export function explained(answer: JsonObject) {
  const screen = answer.screen
    ? `\n${readable(objectJSON(JSON.stringify(answer.screen)))}`
    : "";
  return shown(answer.error) + screen;
}

const usage =
  'Start with pi-hand:tty {"do":"start","command":["top"],"cols":90,"rows":24}';
// What changes the screen. Asking for it is what everybody does next.
const acts = new Set(
  ["start", "type", "keys", "paste", "raw"].concat("mouse", "resize"),
);
const IDLE = 600_000;
type Seen = {
  text: string;
  image?: { type: "image"; mimeType: string; data: string };
};
async function perform(
  terminal: ReturnType<typeof blootty>,
  request: JsonObject,
  signal?: AbortSignal,
): Promise<Seen> {
  const photo = request.do === "photo";
  const answer = await terminal.ask(photo ? { do: "frame" } : request);
  if (answer.error !== undefined) {
    throw Error(explained(answer));
  }
  if (photo) {
    const frame = readFrame(answer);
    const png = await draw(frame, signal);
    return {
      text: `Photo · ${frame.cols}×${frame.rows}`,
      image: {
        type: "image",
        mimeType: "image/png",
        data: png.toString("base64"),
      },
    };
  }
  if (!acts.has(String(request.do))) {
    return { text: readable(answer) };
  }
  await terminal.ask({ do: "rest", quiet: 200, timeout: 2000 });
  return { text: readable(await terminal.ask({ do: "screen" })) };
}

/** `pi-hand:tty`: one program at a time, and one request per call. */
export function terminals(root: string) {
  let active: ReturnType<typeof blootty> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  async function stop() {
    clearTimeout(timer);
    const old = active;
    active = undefined;
    await old?.end();
  }
  async function answer(
    request: JsonObject,
    signal?: AbortSignal,
  ): Promise<Seen> {
    if (request.do === "stop") {
      await stop();
      return { text: "Terminal stopped." };
    }
    if (request.do === "start") {
      await stop();
      active = blootty(program(), root);
      return perform(active, { cwd: root, ...request }, signal);
    }
    if (!active) {
      throw Error(usage);
    }
    return perform(active, request, signal);
  }
  const cancel = () => active?.kill();
  async function run(raw: string, signal?: AbortSignal) {
    if (busy) {
      throw Error("The terminal is busy. Use sequential calls.");
    }
    busy = true;
    clearTimeout(timer);
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      signal?.throwIfAborted();
      return await answer(objectJSON(raw), signal);
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    } finally {
      signal?.removeEventListener("abort", cancel);
      busy = false;
      if (signal?.aborted) {
        active = undefined;
      } else if (active) {
        timer = setTimeout(() => void stop(), IDLE);
        timer.unref();
      }
    }
  }
  return { run, stop };
}
