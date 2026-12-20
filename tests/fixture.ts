import { field } from "../src/values.ts";
function isRequest(value: unknown): value is RequestBody {
  const messages = field(value, "messages");
  const tools = field(value, "tools");
  return (
    Array.isArray(messages) &&
    messages.every((m) => typeof field(m, "role") === "string") &&
    (tools === undefined ||
      (Array.isArray(tools) &&
        tools.every(
          (t) => typeof field(field(t, "function"), "name") === "string",
        )))
  );
}
import { setTimeout as sleep } from "node:timers/promises";
import { writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { devPi, installed } from "../tui/platform.ts";

// Bun prepends node_modules/.bin, which contains the pinned SDK CLI. Test the host by default.
const hostPath = (process.env.PATH ?? "")
  .split(delimiter)
  .filter((dir) => !dir.endsWith("node_modules/.bin"))
  .join(delimiter);
export const pi =
  process.env.PI_HAND_TEST_BIN ??
  devPi ??
  (installed
    ? process.execPath
    : (Bun.which("pi", { PATH: hostPath }) ??
      (process.platform !== "win32"
        ? Bun.which("pi", { PATH: join(import.meta.dir, "../scripts/bun-bin") })
        : undefined)));
if (!pi) {
  throw new Error(
    "Install Pi on PATH or set PI_HAND_TEST_BIN to its absolute path.",
  );
}
if (!installed) {
  console.log(`Testing ${pi}`);
}

export type RequestBody = {
  messages: Array<{ role: string; content: string }>;
  tools?: Array<{
    function: { name: string; parameters: { required: Array<string> } };
  }>;
};
export const requests: Array<RequestBody> = [];
export type BashCall = {
  sessionTitle?: string;
  command: string;
  description?: string;
  timeout?: number;
};
export const fixture: {
  hold?: Promise<void>;
  rejectAt?: number;
  bashCall?: BashCall;
  sequence?: Array<BashCall>;
  repeat?: number;
  summaryDelay?: number;
  overflows?: number;
  failOnce?: number | "overflow";
  nextInput?: number;
  inputSequence?: Array<number>;
  truncate?: boolean;
  reply?: string;
  summaryReply?: string;
  intro?: string;
  demo?: (body: RequestBody) => Response;
  usage?: boolean;
} = {};
const serve =
  typeof Bun === "undefined"
    ? (await import("./node-loopback.ts")).loopback
    : Bun.serve;
export const server = await serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req: Request) {
    if (
      req.method !== "POST" ||
      new URL(req.url).pathname !== "/v1/chat/completions"
    ) {
      return new Response(null, { status: 404 });
    }
    const body: unknown = await req.json();
    if (!isRequest(body)) {
      throw Error("Invalid fixture request");
    }
    if (fixture.demo) {
      return fixture.demo(body);
    }
    requests.push(body);
    if (fixture.hold) {
      await fixture.hold;
    }
    if (fixture.summaryDelay && !body.tools?.length) {
      await sleep(fixture.summaryDelay);
    }
    return failure(body) ?? stream(chunksFor(body));
  },
});
function failure(body: RequestBody) {
  if (fixture.overflows && body.tools?.length) {
    fixture.overflows--;
    fixture.failOnce = "overflow";
  }
  if (requests.length === fixture.rejectAt) {
    fixture.failOnce = 400;
  }
  if (fixture.failOnce) {
    const status = fixture.failOnce;
    fixture.failOnce = undefined;
    if (status === "overflow") {
      return Response.json(
        {
          error: {
            message:
              "This model's maximum context length is 4096 tokens. You requested 4200 tokens.",
            code: "context_length_exceeded",
          },
        },
        { status: 400 },
      );
    }
    return Response.json(
      { error: { message: "Synthetic failure" } },
      { status },
    );
  }
}
function chunksFor(body: RequestBody) {
  const command = fixture.sequence
    ? fixture.sequence.shift()
    : fixture.bashCall;
  const call = command && requests.length <= (fixture.repeat ?? 1);
  const tool = {
    index: 0,
    id: `call_fixture_${requests.length}`,
    type: "function",
    function: { name: "bash", arguments: JSON.stringify(command) },
  };
  const reply =
    !body.tools?.length && fixture.summaryReply
      ? fixture.summaryReply
      : fixture.reply;
  const chunks = [
    {
      delta: {
        role: "assistant",
        ...(call
          ? { content: fixture.intro, tool_calls: [tool] }
          : { content: reply ?? "OK" }),
      },
      finish_reason: null,
    },
    {
      delta: {},
      finish_reason: call ? "tool_calls" : fixture.truncate ? "length" : "stop",
    },
  ].map((choice) =>
    JSON.stringify({
      id: "test",
      object: "chat.completion.chunk",
      model: "fixture",
      created: 1,
      choices: [{ index: 0, ...choice }],
    }),
  );
  return chunks;
}
function stream(chunks: Array<string>) {
  const input = fixture.inputSequence?.shift() ?? fixture.nextInput ?? 100;
  fixture.nextInput = undefined;
  if (fixture.usage) {
    chunks.push(
      JSON.stringify({
        id: "test",
        object: "chat.completion.chunk",
        model: "fixture",
        choices: [],
        usage: {
          prompt_tokens: input,
          completion_tokens: 12,
          total_tokens: input + 12,
          prompt_tokens_details: { cached_tokens: 70 },
          completion_tokens_details: { reasoning_tokens: 4 },
        },
      }),
    );
  }
  return new Response(
    [...chunks, "[DONE]"].map((c) => `data: ${c}\n\n`).join(""),
    {
      headers: { "Content-Type": "text/event-stream" },
    },
  );
}

export async function configure(
  agent: string,
  priced = false,
  contextWindow = 100_000,
  midSystem = false,
) {
  await writeFile(
    join(agent, "models.json"),
    JSON.stringify({
      providers: {
        localtest: {
          baseUrl: `http://127.0.0.1:${server.port}/v1`,
          api: "openai-completions",
          apiKey: "fixture-only",
          models: [
            {
              id: "fixture",
              ...(midSystem
                ? { compat: { supportsMidConvoSystemMessages: true } }
                : null),
              input: ["text", "image"],
              contextWindow,
              maxTokens: 1000,
              ...(priced
                ? { cost: { input: 2, output: 5, cacheRead: 1, cacheWrite: 3 } }
                : null),
            },
          ],
        },
      },
    }),
  );
}
