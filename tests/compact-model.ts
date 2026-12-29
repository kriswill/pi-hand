// The loopback model for compactions: when it refuses, fails or waits, and
// what it was sent.
import { fixture } from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";

export const summaries: Array<string> = [];
export const prompts: Array<{ wire: string; last: string }> = [];
const usual = {
  // How full it says it is.
  tokens: 60_000,
  // The next summary fails.
  fails: false,
  // Too long for it, as long as this text is in the conversation.
  overflow: "",
};
export const model = { ...usual };
const gates: { summary?: Promise<void>; reply?: Promise<void> } = {};
export function hold(what: keyof typeof gates) {
  const { promise, resolve } = Promise.withResolvers<void>();
  gates[what] = promise;
  return () => {
    gates[what] = undefined;
    resolve();
  };
}
export function reset() {
  summaries.length = prompts.length = 0;
  Object.assign(model, usual);
  gates.summary = gates.reply = undefined;
}
// How often this was the newest prompt of a request.
export const sent = (text: string) =>
  prompts.filter(({ last }) => last.includes(text)).length;

const refusal = (message: string, code?: string) =>
  Response.json({ error: { message, code } }, { status: 400 });
const chunk = (more: object) =>
  `data: ${JSON.stringify({
    id: "test",
    object: "chat.completion.chunk",
    model: "fixture",
    created: 1,
    ...more,
  })}\n\n`;
function reply(content: string, tokens: number) {
  const choice = (delta: object, finish_reason: string | null) =>
    chunk({ choices: [{ index: 0, delta, finish_reason }] });
  const usage = {
    prompt_tokens: tokens,
    completion_tokens: 1,
    total_tokens: tokens + 1,
  };
  return new Response(
    choice({ role: "assistant", content }, null) +
      choice({}, "stop") +
      chunk({ choices: [], usage }) +
      "data: [DONE]\n\n",
    { headers: { "Content-Type": "text/event-stream" } },
  );
}
fixture.demo = async ({ messages, tools }: RequestBody) => {
  const talk = messages.filter(({ role }) => role !== "system");
  const wire = JSON.stringify(talk);
  // Pi asks for a summary without offering tools.
  if (!tools?.length) {
    summaries.push(wire);
    await gates.summary;
    return model.fails
      ? refusal("Synthetic summary failure")
      : reply("SUMMARY_MARK", 100);
  }
  const last = JSON.stringify(talk.findLast(({ role }) => role === "user"));
  prompts.push({ wire, last });
  const { tokens, overflow } = model;
  const words = `REPLY-${prompts.length}`;
  await gates.reply;
  return overflow && wire.includes(overflow)
    ? refusal(
        "This model's maximum context length is 4096 tokens. You requested 4200 tokens.",
        "context_length_exceeded",
      )
    : reply(words, tokens);
};
