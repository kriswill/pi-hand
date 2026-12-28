import { pinFlag } from "../src/config/source.ts";
import { pinFor } from "./pins.ts";
import { required } from "./required.ts";
// Real Pi RPC, disposable session and a loopback-only provider.
import assert from "node:assert/strict";
import { connect } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { pi } from "./fixture.ts";

type Input = {
  text: string;
  image?: boolean;
  during?: boolean;
  queue?: "steer" | "followUp";
};
export const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
type Rpc = ReturnType<typeof connect>;
async function enqueue(rpc: Rpc, e: Event, { queue, during }: Input) {
  if (
    queue &&
    e.type === (during ? "compaction_start" : "tool_execution_start")
  ) {
    if (during) {
      await Bun.sleep(90);
    }
    rpc.send({
      type: "prompt",
      message: "QUEUED_" + queue,
      streamingBehavior: queue,
    });
  }
}
function record(e: Event, notes: Array<string>, rpc: Rpc, confirm: boolean) {
  if (e.type === "response" && !e.success) {
    throw new Error(e.error);
  }
  if (
    e.type === "message_end" &&
    e.message.role === "assistant" &&
    e.message.stopReason === "error"
  ) {
    notes.push("model error");
  }
  if (e.type === "extension_error") {
    throw new Error(e.error);
  }
  if (e.type === "extension_ui_request") {
    if (e.method === "notify") {
      notes.push(e.message);
    }
    if (e.method === "confirm") {
      rpc.send({
        type: "extension_ui_response",
        id: e.id,
        confirmed: confirm,
      });
    }
  }
  if (e.type === "compaction_end") {
    notes.push(`compacted ${e.reason} retry=${e.willRetry} ok=${!!e.result}`);
  }
}
export function promptFor(rpc: Rpc, events: Array<Event>) {
  return async function prompt(input: string | Input, confirm = false) {
    const request = normalize(input);
    const { text } = request;
    const id = send(rpc, request);
    const limit = Date.now() + 8000;
    const notes: Array<string> = [];
    let acknowledged = false,
      done = false;
    while (Date.now() < limit) {
      const e = events.shift();
      if (!e) {
        await Bun.sleep(10);
        continue;
      }
      await enqueue(rpc, e, request);
      record(e, notes, rpc, confirm);
      if (e.type === "agent_settled") {
        done = true;
      }
      if (e.type === "response" && e.success && e.id === id) {
        // Failed RPC responses throw above, including manual compaction.
        if (e.command === "compact") {
          assert.ok(e.data.summary.includes("SUMMARY_FIXTURE"));
          return notes.join("\n");
        }
        assert.equal(e.command, "prompt");
        acknowledged = true;
        if (text.startsWith("/")) {
          assert.equal(e.data.disposition, "handled");
          done = true;
        }
      }
      if (done && acknowledged) {
        return notes.join("\n");
      }
    }
    throw new Error(`Timed out: ${text.slice(0, 40)}`);
  };
}
export function createClient(
  cwd: string,
  env: NodeJS.ProcessEnv,
  probe: string,
) {
  return async function client(
    path: string,
    test: (
      prompt: (text: string | Input, confirm?: boolean) => Promise<string>,
    ) => Promise<void>,
    guarded = false,
    extra: Array<string> = [],
  ) {
    const events: Array<Event> = [];
    const rpc = connect(
      {
        bin: required(pi),
        cwd,
        env,
        args: [
          "--no-extensions",
          "--no-mcp",
          "--provider",
          "localtest",
          "--model",
          "fixture",
          "--session",
          path,
          "-e",
          probe,
          ...(guarded ? ["--hand-pictx"] : []),
          "--hand-telemetry",
          pinFlag,
          pinFor(cwd, env),
          ...extra,
        ],
      },
      (e) => events.push(e),
    );
    const running = rpc.run();
    try {
      await test(promptFor(rpc, events));
    } finally {
      rpc.close();
      await running;
    }
  };
}

function send(rpc: Rpc, { text, image }: Input) {
  return text === "/compact"
    ? rpc.send({ type: "compact" })
    : rpc.send({
        type: "prompt",
        message: text,
        images: image
          ? [{ type: "image", mimeType: "image/png", data: png }]
          : undefined,
      });
}
function normalize(input: string | Input): Input {
  return typeof input === "string" ? { text: input } : input;
}
