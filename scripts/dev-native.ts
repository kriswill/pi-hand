// `bun start --native` and `--wasm`: builds the client in blood/, runs it, and replaces it
// when its sources or our extension change. The client decides when: see blood/client/dev.blood.
import { watch, writeSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { nativeEnv } from "../tui/native-env.ts";
import type { TrustQuestion } from "../src/config/trust.ts";
import { answerName, repeatAnswer } from "../src/config/trusted.ts";
import { field, objectJSON } from "../src/values.ts";
import type { Json } from "../src/values.ts";
import { extension, native } from "./dev-builds.ts";
import type { Form } from "./dev-builds.ts";

const root = resolve(import.meta.dir, "..");
const mark = "\u001epi-hand ";
// The client ends with it to be replaced.
const again = 75;
// Ctrl+C is the client's.
const ignore = () => {};

type Handover = {
  /** Whether Pi had said which session is open. */
  known: boolean;
  file: string;
  draft: string;
};
type Client = ReturnType<typeof start>;
type Next = {
  binary: string;
  args: Array<string>;
  draft: string;
  note: string;
};
type Settled = {
  pin?: string | undefined;
  /** For the first client. The next ones get the answer. */
  ask?: TrustQuestion | undefined;
};
function start(
  form: Form,
  binary: string,
  args: Array<string>,
  { pin, ask }: Settled,
  heard: (message: object) => void,
) {
  const command = `bun start ${form.flag}`;
  const child = Bun.spawn([...form.command(binary), ...args], {
    env: {
      ...nativeEnv({ pin, ask, extension, command }),
      PI_HAND_DEV: "1",
    },
    stdio: ["inherit", "inherit", "pipe", "pipe"],
  });
  const ear = child.stdio[3];
  return {
    exited: child.exited,
    listening: listen(child.stderr, heard),
    tell(message: Record<string, Json>) {
      try {
        if (typeof ear === "number") {
          writeSync(ear, `${JSON.stringify(message)}\n`);
        }
      } catch {
        // It has just ended. The next one gets what matters.
      }
    },
    stop: () => {
      child.kill("SIGTERM");
    },
  };
}
/** Our lines are for this process, all others for the user. */
async function listen(
  stream: ReadableStream<Uint8Array>,
  heard: (message: object) => void,
) {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const chunk of stream) {
    const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
    rest = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith(mark)) {
        heard(objectJSON(line.slice(mark.length)));
      } else {
        process.stderr.write(`${line}\n`);
      }
    }
  }
  process.stderr.write(rest);
}

const opens = (arg: string) =>
  ["--session", "--resume", "--continue"].includes(arg);
/** Goes on in the same session. Pi keeps its model and thinking level there. */
export function argsFor(args: Array<string>, file: string) {
  const out: Array<string> = [];
  const replaced = new Set([
    "--session",
    "--resume",
    "--provider",
    "--model",
    "--thinking",
  ]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (replaced.has(arg)) {
      i++;
    } else if (arg !== "--continue") {
      out.push(arg);
    }
  }
  // A session without a message has no file. Then a new one is the same.
  return file ? [...out, "--session", file] : args.some(opens) ? out : args;
}

class Builds {
  private revision = 0;
  private count = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private running: Promise<unknown> = Promise.resolve();
  private ready?: { binary: string; seconds: string } | undefined;
  /** Something other than TypeScript has changed since the last build that worked. */
  private blood = false;
  private waiting?: (() => void) | undefined;
  constructor(
    private readonly form: Form,
    private readonly folder: string,
    /** The last build that worked. */
    private binary: string,
    private readonly tell: (message: Record<string, Json>) => void,
  ) {}
  /** After the last of several saves, and after the build that is running. */
  request(reason: string) {
    clearTimeout(this.timer);
    const ticket = ++this.revision;
    this.timer = setTimeout(() => {
      this.running = this.running.then(() => this.run(ticket, reason));
    }, 200);
  }
  private async run(ticket: number, reason: string) {
    if (ticket !== this.revision) {
      return;
    }
    const began = performance.now();
    const { blood, form } = this;
    const fresh = blood || form === native;
    const binary = fresh
      ? join(this.folder, `client-${++this.count}`)
      : this.binary;
    this.blood = false;
    const problem = await form.build(binary, blood);
    if (problem === undefined) {
      // Also for the next build, which may only have TypeScript to look at.
      this.binary = binary;
    } else {
      this.blood ||= blood;
    }
    // A newer save is on its way, and may repair or break it.
    if (ticket !== this.revision) {
      return;
    }
    if (problem !== undefined) {
      this.ready = undefined;
      this.tell({ type: "failed", text: problem });
      return;
    }
    const seconds = ((performance.now() - began) / 1000).toFixed(1);
    this.ready = { binary, seconds };
    this.waiting?.();
    this.tell({ type: "ready", text: reason });
  }
  /** Once there is a build that nobody has taken. */
  async next() {
    if (!this.ready) {
      await new Promise<void>((done) => {
        this.waiting = done;
      });
    }
    this.waiting = undefined;
  }
  /** The last build, for the client that starts next. */
  take() {
    const { ready } = this;
    this.ready = undefined;
    return ready;
  }
  watch() {
    const watchers = this.form.folders.map((dir) =>
      watch(join(root, dir), { recursive: true }, (_, file) => {
        if (file?.endsWith(".blood") || file?.endsWith(".ts")) {
          this.blood ||= file.endsWith(".blood");
          this.request("Source changed");
        }
      }),
    );
    return () => {
      clearTimeout(this.timer);
      this.revision++;
      for (const watcher of watchers) {
        watcher.close();
      }
    };
  }
}

class Dev {
  private client?: Client;
  private handover?: Handover | undefined;
  private before?: string | undefined;
  private stopping = false;
  /** No client is there to say what is wrong with a build. */
  private alone = false;
  private readonly builds: Builds;
  constructor(
    private readonly form: Form,
    folder: string,
    private readonly first: string,
    private readonly args: Array<string>,
    private readonly settled: Settled,
  ) {
    this.builds = new Builds(form, folder, first, (message) => {
      if (!this.alone) {
        this.client?.tell(message);
      } else if (message.type === "failed") {
        process.stderr.write(`Build failed.\n${String(message.text)}\n`);
      }
    });
  }
  private heard(message: object) {
    const file = field(message, "file");
    const draft = field(message, "draft");
    const trust = field(message, "trust");
    if (typeof trust === "string") {
      this.settled.ask = undefined;
      process.env[answerName] = trust;
    }
    if (field(message, "type") === "build") {
      this.builds.request("Reload requested");
    } else if (typeof file === "string" && typeof draft === "string") {
      this.handover = { known: field(message, "known") === true, file, draft };
    }
  }
  private async play({ binary, args, draft, note }: Next) {
    this.handover = undefined;
    this.client = start(this.form, binary, args, this.settled, (message) => {
      this.heard(message);
    });
    if (draft) {
      this.client.tell({ type: "draft", text: draft });
    }
    if (note) {
      this.client.tell({ type: "note", text: note });
    }
    const code = await this.client.exited;
    await this.client.listening;
    repeatAnswer();
    return code;
  }
  /** What to run after a client has ended, or nothing if the user is done. */
  private after(ran: Next, code: number, lived: number) {
    if (code === again && this.handover) {
      const { known, file, draft } = this.handover;
      const ready = this.builds.take();
      this.before = ready ? ran.binary : this.before;
      return {
        binary: ready?.binary ?? ran.binary,
        // A Pi that died at once never opened its session. Try that one again.
        args: known ? argsFor(this.args, file) : ran.args,
        draft,
        note: ready ? `Reloaded · built in ${ready.seconds}s` : "Restarted",
      };
    }
    return !this.stopping && code > 1 && lived < 10_000
      ? this.rescue(ran, code)
      : undefined;
  }
  /** A new build that dies at once would end the session over a small mistake. */
  private rescue(ran: Next, code: number) {
    const binary = this.before;
    // Only TypeScript was new. It runs from the checkout, so there is none before.
    if (binary === ran.binary) {
      return this.repaired(ran, code);
    }
    this.before = undefined;
    return binary
      ? {
          ...ran,
          binary,
          note: `The new build ended with code ${code}. This is the one before. Fix the code and save again.`,
        }
      : undefined;
  }
  /** Waits for the next build. Nothing if the user is done. */
  private async repaired(ran: Next, code: number): Promise<Next | undefined> {
    process.stderr.write(
      `The client ended with code ${code}. Fix the code and save again, or press Ctrl+C to quit.\n`,
    );
    const { promise, resolve: quit } = Promise.withResolvers<boolean>();
    const stop = () => quit(false);
    process.on("SIGINT", stop).on("SIGTERM", stop);
    this.alone = true;
    try {
      const built = this.builds.next().then(() => true);
      const binary = (await Promise.race([built, promise]))
        ? this.builds.take()?.binary
        : undefined;
      return binary ? { ...ran, binary, note: "Restarted" } : undefined;
    } finally {
      this.alone = false;
      process.off("SIGINT", stop).off("SIGTERM", stop);
    }
  }
  async run() {
    const stop = () => {
      this.stopping = true;
      this.client?.stop();
    };
    process.on("SIGINT", ignore);
    process.on("SIGTERM", stop);
    const unwatch = this.builds.watch();
    try {
      const { first: binary, args } = this;
      let next: Next = { binary, args, draft: "", note: "" };
      for (;;) {
        const began = performance.now();
        const code = await this.play(next);
        const following = await this.after(
          next,
          code,
          performance.now() - began,
        );
        if (!following) {
          return code;
        }
        next = following;
      }
    } finally {
      unwatch();
      process.off("SIGINT", ignore);
      process.off("SIGTERM", stop);
    }
  }
}

export async function develop(
  form: Form,
  args: Array<string>,
  settled: Settled,
) {
  if (process.platform === "win32") {
    throw Error(
      `bun start ${form.flag} does not reload on Windows yet. Build the client and use dev/native.ts.`,
    );
  }
  const folder = await mkdtemp(join(tmpdir(), "pi-hand-native-"));
  try {
    let first = form.ready();
    if (!first) {
      first = join(folder, "client-0");
      process.stderr.write("Building the client…\n");
      const problem = await form.build(first, true);
      if (problem) {
        throw Error(problem);
      }
    }
    process.exitCode = await new Dev(form, folder, first, args, settled).run();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
