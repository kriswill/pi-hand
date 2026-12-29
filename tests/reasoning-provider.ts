// A loopback provider that signs its reasoning, as Anthropic does. It keeps each
// request as sent, so that a reply can be compared byte for byte.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { field, isRecord } from "../src/values.ts";

type Text = { type: "text"; text: string };
type Thinking = { type: "thinking"; thinking: string; signature: string };
type Call = { type: "tool_use"; id: string; name: "bash"; input: object };
export type Reply = Array<Text | Thinking | Call>;
export type Sent = { role: string; content: unknown };

export const text = (value: string): Text => ({ type: "text", text: value });
export const thinking = (value: string): Thinking => ({
  type: "thinking",
  thinking: value,
  signature: Buffer.from(`signed ${value}`).toString("base64"),
});
export const bash = (id: string, command: string): Call => ({
  type: "tool_use",
  id,
  name: "bash",
  input: { command, description: `Run ${id}` },
});

const event = (type: string, data: object) =>
  `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
function delta(block: Reply[number]) {
  if (block.type === "text") {
    return [{ type: "text_delta", text: block.text }];
  }
  return block.type === "thinking"
    ? [
        { type: "thinking_delta", thinking: block.thinking },
        { type: "signature_delta", signature: block.signature },
      ]
    : [{ type: "input_json_delta", partial_json: JSON.stringify(block.input) }];
}
function empty(block: Reply[number]) {
  if (block.type === "text") {
    return { ...block, text: "" };
  }
  return block.type === "thinking"
    ? { ...block, thinking: "", signature: "" }
    : { ...block, input: {} };
}
function stream(reply: Reply) {
  const stop = reply.some((b) => b.type === "tool_use")
    ? "tool_use"
    : "end_turn";
  return [
    event("message_start", {
      message: {
        id: "msg_fixture",
        type: "message",
        role: "assistant",
        model: "fixture",
        content: [],
        stop_reason: null,
        usage: { input_tokens: 100, output_tokens: 1 },
      },
    }),
    ...reply.flatMap((block, index) => [
      event("content_block_start", { index, content_block: empty(block) }),
      ...delta(block).map((d) =>
        event("content_block_delta", { index, delta: d }),
      ),
      event("content_block_stop", { index }),
    ]),
    event("message_delta", {
      delta: { stop_reason: stop, stop_sequence: null },
      usage: { output_tokens: 12 },
    }),
    event("message_stop", {}),
  ].join("");
}
function messagesOf(body: unknown): Array<Sent> {
  const list = field(body, "messages");
  if (!Array.isArray(list)) {
    throw Error("Invalid fixture request");
  }
  return list.map((m: unknown) => {
    const role = field(m, "role");
    if (!isRecord(m) || typeof role !== "string") {
      throw Error("Invalid fixture message");
    }
    return { role, content: field(m, "content") };
  });
}
export function provider() {
  const requests: Array<Array<Sent>> = [];
  const replies: Array<Reply> = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (new URL(req.url).pathname !== "/v1/messages") {
        return new Response(null, { status: 404 });
      }
      const body: unknown = await req.json();
      requests.push(messagesOf(body));
      const tools = field(body, "tools");
      const reply = Array.isArray(tools) && tools.length > 0;
      return new Response(
        stream(
          reply ? (replies.shift() ?? [text("OK")]) : [text("SUMMARY_FIXTURE")],
        ),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  });
  const configure = (agent: string) =>
    writeFile(
      join(agent, "models.json"),
      JSON.stringify({
        providers: {
          localtest: {
            baseUrl: `http://127.0.0.1:${server.port}`,
            api: "anthropic-messages",
            apiKey: "fixture-only",
            models: [
              {
                id: "fixture",
                reasoning: true,
                input: ["text", "image"],
                contextWindow: 100_000,
                maxTokens: 4000,
              },
            ],
          },
        },
      }),
    );
  return { requests, replies, configure, stop: () => server.stop(true) };
}
