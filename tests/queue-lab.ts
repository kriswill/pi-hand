// One terminal, one real Pi and a model that answers only when told to. Each
// scene has a process of its own, so scenes can run side by side.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import {
  agent,
  at,
  env,
  launcher,
  project,
  write,
} from "./packaged-workspace.ts";
import { configure, fixture } from "./fixture.ts";
import { late } from "./queue-late.ts";
import type { RequestBody } from "./fixture.ts";
import { required } from "./required.ts";
import { terminalDriver } from "./terminal-driver.ts";
import { isRecord } from "../src/values.ts";

export type Launch = "node" | "bun" | "zip";
export const pause = 500;
export const keys = {
  del: "\u001b[3~",
  altUp: "\u001b[1;3A",
  ctrlQ: "\u0011",
  ctrlZ: "\u001a",
};
const gates = [
  "input",
  "gap",
  "ending",
  "starting",
  "locked",
  "reload",
  "closing",
  "twist",
  "state",
  "answer",
  "output",
  "lag",
  "timer",
  "arrived",
  "refuse",
] as const;
type Gate = (typeof gates)[number];
type End = { tool?: string; title?: string; tokens?: number };
type Turn = {
  body: RequestBody;
  // Pi asks for a summary without offering tools.
  summary: boolean;
  end: (how?: End) => void;
};

// While its file exists, the extension holds Pi before it accepts a prompt,
// between taking one and announcing it, at the end of a run or at the start of one, or withdraws the
// key that Pi needs to start a run.
const extension = `import { existsSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
const held = async (file) => {
  while (existsSync(file)) await new Promise((resolve) => setTimeout(resolve, 20));
};
const gap = ${JSON.stringify(at("gap"))}, locked = ${JSON.stringify(at("locked"))};
export default function (pi) {
  let known = false;
  const unlock = () => {
    if (known === !existsSync(locked)) return;
    known = !known;
    if (known) pi.registerProvider("localtest", { apiKey: "fixture-only" });
    else pi.unregisterProvider("localtest");
  };
  unlock();
  setInterval(unlock, 10).unref();
  // Only the prompt that the file names, or every one.
  const input = ${JSON.stringify(at("input"))};
  pi.on("input", async ({ text }) => {
    while (existsSync(input) && text.includes(readFileSync(input, "utf8"))) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });
  // While its gate exists, queue the same text first and rewrite the user's.
  const twist = ${JSON.stringify(at("twist"))};
  pi.on("input", async ({ text, images, source }) => {
    if (source === "extension" || text !== "look" || !existsSync(twist)) return;
    pi.sendUserMessage("look", { deliverAs: "followUp" });
    await new Promise((resolve) => setTimeout(resolve, 150));
    return { action: "transform", text: "LOOKED", images };
  });
  pi.on("session_before_fork", () => ({ cancel: existsSync(${JSON.stringify(at("refuse"))}) }));
  pi.on("session_shutdown", () => held(${JSON.stringify(at("closing"))}));
  // Both start a new instance of every extension in the same session.
  pi.registerCommand("again", {
    description: "Reload the extensions",
    handler: async (_, ctx) => {
      void held(${JSON.stringify(at("reload"))}).then(() => ctx.reload());
    },
  });
  pi.registerCommand("same", {
    description: "Open this session again",
    handler: async (_, ctx) => { await ctx.switchSession(ctx.sessionManager.getSessionFile()); },
  });
  pi.registerCommand("imported", {
    description: "Open a session with an unusual ID",
    handler: async (_, ctx) => {
      const file = ${JSON.stringify(at("imported.jsonl"))};
      writeFileSync(file, JSON.stringify({
        type: "session", version: 3, id: "imported:1",
        timestamp: new Date().toISOString(), cwd: ctx.cwd,
      }) + "\\n");
      await ctx.switchSession(file);
    },
  });
  pi.registerCommand("mine", {
    description: "Ask with a title that is not its own",
    handler: async (_, ctx) => {
      const name = await ctx.ui.input("pi-hand:waiting", "new message");
      ctx.ui.notify("Got " + name);
    },
  });
  pi.on("turn_start", () => held(gap));
  pi.on("agent_end", () => held(${JSON.stringify(at("ending"))}));
  pi.on("agent_start", () => held(${JSON.stringify(at("starting"))}));
  pi.registerCommand("nothing", { description: "Do nothing", handler: async () => {} });
  pi.registerCommand("elsewhere", {
    description: "Queue a prompt",
    handler: async () => pi.sendUserMessage("From elsewhere", { deliverAs: "followUp" }),
  });
  pi.registerCommand("later", {
    description: "Open a new session after a while",
    handler: async (_, ctx) => { setTimeout(() => ctx.newSession(), 1000); },
  });
  // A question before the switch, or from the new session.
  pi.registerCommand("asks", {
    description: "Open a new session after a while, with a question",
    handler: async (args, ctx) => {
      const { ui } = ctx;
      setTimeout(async () => {
        if (args === "first") await ui.confirm("Switch now?", "Synthetic");
        else writeFileSync(${JSON.stringify(at("greets"))}, "");
        await ctx.newSession();
      }, 1000);
    },
  });
  pi.on("session_start", async (_, ctx) => {
    if (!existsSync(${JSON.stringify(at("greets"))})) return;
    rmSync(${JSON.stringify(at("greets"))});
    await ctx.ui.confirm("Welcome?", "Synthetic");
  });
${late}  pi.registerCommand("leave", {
    description: "Open a new session",
    handler: async (_, ctx) => { await ctx.newSession(); },
  });
}
`;
async function profile(settings: object) {
  write(join(agent, "extensions/lab.ts"), extension);
  write(
    join(agent, "prompts/review.md"),
    "---\ndescription: Review\n---\nRead every changed file. $ARGUMENTS",
  );
  write(join(agent, "prompts/bang.md"), "!echo $ARGUMENTS");
  write(
    join(agent, "skills/audit/SKILL.md"),
    "---\nname: audit\ndescription: Audit\n---\nRead the whole log.",
  );
  write(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, keepRecentTokens: 1 },
      ...settings,
    }),
  );
  await configure(agent);
  const models = join(agent, "models.json");
  const text = readFileSync(models, "utf8");
  writeFileSync(models, text.replace('"apiKey":"fixture-only",', ""));
}

const chunk = (type: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const size = Buffer.alloc(4);
  const sum = Buffer.alloc(4);
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};
// A picture of one colour, so that every picture has its own bytes.
function png(shade: number, width: number) {
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 8, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(width);
  const row = Buffer.alloc(1 + width * 3, shade).fill(0, 0, 1);
  const rows = Buffer.concat(Array.from({ length: 8 }, () => row));
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// A user message as the model gets it: its text, then its pictures.
export function prompts(body: RequestBody) {
  return body.messages.flatMap((message) => {
    if (message.role !== "user") {
      return [];
    }
    const { content } = message;
    if (typeof content === "string") {
      return [{ text: content, pictures: new Array<string>() }];
    }
    const text = content
      .map((part) =>
        "text" in part && typeof part.text === "string" ? part.text : "",
      )
      .join("");
    const pictures = content.flatMap((part) => {
      const image = "image_url" in part ? part.image_url : undefined;
      return isRecord(image) && "url" in image ? [String(image.url)] : [];
    });
    return [{ text, pictures }];
  });
}

// The terminal, the environment and Pi's own settings.
export type Setup = {
  size?: Array<number>;
  env?: NodeJS.ProcessEnv;
  settings?: object;
};
export class Lab {
  readonly turns: Array<Turn> = [];
  // Hold back even the headers of a reply.
  silent = false;
  // Leave out the first words of a reply. An answer that says something besides
  // its tool call cannot be edited out of the context.
  mute = false;
  // The model is overloaded. Pi waits and tries again.
  overloaded = false;
  private free = false;
  private pictures = 0;
  readonly dir = project().dir;
  readonly terminal;
  constructor(
    private readonly runtime: Launch,
    extra: NodeJS.ProcessEnv = {},
  ) {
    this.terminal = terminalDriver(this.dir, { ...env, ...extra }, 15_000);
    fixture.demo = (body) => this.respond(body);
  }
  static async open(
    runtime: Launch,
    { size = [120, 40], env: extra = {}, settings = {} }: Setup,
  ) {
    await profile(settings);
    if (runtime === "zip") {
      await installZip();
    }
    const lab = new Lab(runtime, extra);
    lab.launch(size);
    await lab.terminal.ready();
    return lab;
  }
  private launch([cols = 120, rows = 40]: Array<number>) {
    const start =
      this.runtime === "zip"
        ? [required(Bun.which("node")), join(installed, "windows/start.mjs")]
        : launcher(this.runtime);
    const model = ["--provider", "localtest", "--model", "fixture", "--no-mcp"];
    this.terminal.start([...start, ...model], cols, rows);
  }
  private async respond(body: RequestBody) {
    const { promise, resolve } = Promise.withResolvers<End>();
    const n = this.turns.length + 1;
    this.turns.push({
      body,
      summary: !body.tools?.length,
      end: (how = {}) => resolve(how),
    });
    if (this.overloaded) {
      return new Response("Overloaded", { status: 529 });
    }
    if (this.free) {
      resolve({});
    }
    if (this.silent) {
      await promise;
    }
    const chunk = (delta: object, finish_reason: string | null = null) =>
      `data: ${JSON.stringify({
        id: `r${n}`,
        object: "chat.completion.chunk",
        model: "fixture",
        created: 1,
        choices: [{ index: 0, delta, finish_reason }],
      })}\n\n`;
    const encoder = new TextEncoder();
    const { mute } = this;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (text: string) => controller.enqueue(encoder.encode(text));
        const words = mute ? {} : { content: `REPLY-${n} ` };
        send(chunk({ role: "assistant", ...words }));
        const { tool, title, tokens = 100 } = await promise;
        send(chunk(tool ? call(n, tool, title) : { content: `END-${n}` }));
        send(chunk({}, tool ? "tool_calls" : "stop"));
        send(`data: ${JSON.stringify(usage(n, tokens))}\n\n`);
        send("data: [DONE]\n\n");
        controller.close();
      },
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream" },
    });
  }
  // Every reply from here on ends by itself.
  run() {
    this.free = true;
    for (const turn of this.turns) {
      turn.end();
    }
  }
  hold() {
    this.free = false;
  }
  get last() {
    return required(this.turns.at(-1));
  }
  async until(done: () => boolean, label: string) {
    const end = Date.now() + 15_000;
    while (!done()) {
      assert.ok(
        Date.now() < end,
        `Timed out: ${label}\n${this.terminal.screen()}`,
      );
      await Bun.sleep(20);
    }
  }
  async turn(n: number) {
    await this.until(() => this.turns.length >= n, `request ${n}`);
    return required(this.turns[n - 1]);
  }
  sees = (mark: string | RegExp) => this.terminal.waitFor(mark);
  gone = (mark: string | RegExp) => this.terminal.waitFor(mark, true);
  // No command is pending and the refresh after one is over, so Enter sends.
  idle = () => this.sees("? for shortcuts");
  keys = (...input: Array<string>) => this.terminal.keys(...input);
  // The first prompt, with its reply under way.
  async begin() {
    this.keys("START", "Enter");
    await this.turn(1);
    if (!this.silent) {
      await this.sees("REPLY-1");
    }
  }
  async queue(key: string, ...prompt: Array<string>) {
    for (const text of prompt) {
      const count = Number(
        /\[(\d+) queued\]/u.exec(this.terminal.screen())?.[1] ?? 0,
      );
      this.keys(text, key);
      await this.sees(`[${count + 1} queued]`);
    }
  }
  async review(...rows: Array<string>) {
    this.keys("Up");
    await this.sees(/Queue (?:paused|held)/u);
    for (const row of rows) {
      await this.sees(new RegExp(`⠿ #\\d+ [^\\n]*${row}`, "u"));
    }
  }
  async close() {
    this.keys("Escape");
    await this.gone(/Esc done/u);
  }
  // Stage a new picture and return what the model should get for it. Pi makes
  // a wide one smaller.
  async picture(width = 8) {
    const n = ++this.pictures;
    const file = `picture-${n}.png`;
    const bytes = png(n * 20, width);
    writeFileSync(join(this.dir, file), bytes);
    this.keys(`/image ${file}`, "Enter");
    await this.sees(file);
    return `data:image/png;base64,${bytes.toString("base64")}`;
  }
  // Nothing more goes out by itself.
  async quiet(why: string) {
    const count = this.turns.length;
    await Bun.sleep(pause);
    assert.equal(this.turns.length, count, `a request left: ${why}`);
  }
  async settled() {
    this.run();
    await this.gone(/queued(?: here)?\]/u);
    await this.gone(/(?:Thinking|Writing|Running|Compacting)…/u);
    await this.quiet("after the end");
  }
  texts = (body: RequestBody) =>
    prompts(body).map(({ text }) =>
      text.replaceAll(/\[Image evicted: [^\]]*\]/gu, ""),
    );
  // Everything the model got, in order and once.
  got(expected: Array<string>) {
    const requests = this.turns.filter(({ summary }) => !summary);
    assert.deepEqual(this.texts(required(requests.at(-1)).body), expected);
  }
  // The prompts that arrived after a summary, which hides the earlier ones.
  after(summary: number, expected: Array<string>) {
    const got = this.turns
      .slice(summary)
      .map(({ body }) => this.texts(body).at(-1));
    assert.deepEqual(got, expected);
  }
  never(text: string) {
    for (const { body } of this.turns) {
      assert.ok(!JSON.stringify(body).includes(text), `${text} was sent`);
    }
  }
  // One request each, and the bytes that came with it. Later requests replace
  // older pictures with a note.
  pictured(expected: Array<[string, Array<string>]>, from = 0) {
    const got = this.turns.slice(from).map(({ body }) => prompts(body).at(-1));
    assert.deepEqual(
      got.map((prompt) => [prompt?.text, prompt?.pictures]),
      expected,
    );
    assert.equal(prompts(this.last.body).length, expected.length);
  }
  block = (name: Gate, only = "") => writeFileSync(at(name), only);
  allow = (name: Gate) => rmSync(at(name), { force: true });
  // The extension has made this one.
  made = (name: Gate) => this.until(() => existsSync(at(name)), name);
  // The prompts in the open list, from the top.
  get listed() {
    const rows = this.terminal.screen().matchAll(/⠿ #\d+ \w+ {2}(\S+)/gu);
    return Array.from(rows, ([, text = ""]) => text);
  }
  // Drag one row onto another by their handles.
  drag(from: string, to: string) {
    const lines = this.terminal.screen().split("\n");
    const row = (text: string) =>
      lines.findIndex((line) => line.includes("⠿") && line.includes(text)) + 1;
    const x = required(lines[row(from) - 1]).indexOf("⠿") + 1;
    this.terminal.write(
      `\u001b[<0;${x};${row(from)}M\u001b[<32;${x};${row(to)}M\u001b[<0;${x};${row(to)}m`,
    );
  }
  async quit() {
    this.keys("/quit", "Enter");
    const { promise, reject } = Promise.withResolvers<never>();
    const timer = setTimeout(() => {
      reject(Error(`The client did not quit\n${this.terminal.screen()}`));
    }, 15_000);
    await Promise.race([this.terminal.exited, promise]);
    clearTimeout(timer);
  }
  stop() {
    for (const gate of gates) {
      this.allow(gate);
    }
    this.run();
    this.terminal.close();
  }
}
const call = (n: number, command: string, sessionTitle?: string) => ({
  tool_calls: [
    {
      index: 0,
      id: `call_${n}`,
      type: "function",
      function: {
        name: "bash",
        arguments: JSON.stringify({
          command,
          description: "Hold the run",
          sessionTitle,
        }),
      },
    },
  ],
});
const usage = (n: number, tokens: number) => ({
  id: `r${n}`,
  object: "chat.completion.chunk",
  model: "fixture",
  created: 1,
  choices: [],
  usage: {
    prompt_tokens: tokens,
    completion_tokens: 1,
    total_tokens: tokens + 1,
  },
});

// What install.mjs leaves on Windows, made from the ZIP itself.
const installed = at("installed client");
async function installZip() {
  const checkout = join(import.meta.dir, "..");
  const archive = Bun.file(join(checkout, "dist/pi-hand-windows.zip"));
  assert.ok(await archive.exists(), "Run bun run release:windows first");
  const work = at("zip");
  mkdirSync(work);
  await new Bun.Archive(archive, { format: "zip" }).extract(work);
  const pi = "node_modules/@earendil-works/pi-coding-agent";
  const install = Bun.spawnSync(
    [
      required(Bun.which("node")),
      join(work, "pi-hand/install.mjs"),
      "--destination",
      installed,
      "--pi-root",
      join(checkout, pi),
    ],
    { env },
  );
  assert.equal(install.exitCode, 0, install.stderr.toString());
}
