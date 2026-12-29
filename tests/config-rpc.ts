import assert from "node:assert/strict";
import { chmodSync } from "node:fs";
import { join } from "node:path";
import { home, pinned, scratch } from "./dev-receipts-workspace.ts";
import { fixture, requests } from "./fixture.ts";
import { required } from "./required.ts";
import type { Files } from "../src/config/source.ts";
import { rpcTransport } from "../tui/rpc.ts";
import { saysNoneWaits } from "./waiting-question.ts";
import type { Event } from "../tui/rpc.ts";

const checkout = join(home, "checkout"),
  agent = join(home, "agent");
const env = {
  HOME: home,
  PATH: process.env.PATH,
  TMPDIR: scratch,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const call = (command: string) => ({ command, description: "Check the quay" });

type Turn = {
  calls?: Array<string>;
  approve?: Array<boolean>;
  // Runs while the approval is open, before it is answered.
  asked?: () => void;
  during?: (steer: (text: string) => void) => void;
};
const finished = (e: Event, id?: string) =>
  e.type === "agent_settled" ||
  (e.type === "response" &&
    e.id === id &&
    (!e.success ||
      (e.command === "prompt" && e.data.disposition === "handled")));
// Collects one prompt's dialogs and notices until Pi settles or refuses it.
async function converse(
  events: Array<Event>,
  rpc: ReturnType<typeof rpcTransport>,
  text: string,
  { calls = [], approve = [], asked, during }: Turn,
) {
  const from = requests.length,
    limit = Date.now() + 10_000;
  const seen = {
    dialogs: new Array<string>(),
    notes: new Array<string>(),
    returned: false,
  };
  fixture.sequence = calls.map(call);
  fixture.repeat = from + calls.length;
  const id = rpc.send({ type: "prompt", message: text });
  for (let done = false; !done;) {
    assert.ok(Date.now() < limit, `Timed out: ${text}`);
    const e = events.shift();
    if (!e) {
      await Bun.sleep(5);
      continue;
    }
    if (e.type === "extension_error") {
      throw Error(e.error);
    }
    if (e.type === "tool_execution_start") {
      during?.((message) =>
        rpc.send({ type: "prompt", message, streamingBehavior: "steer" }),
      );
      during = undefined;
    }
    if (e.type === "extension_ui_request" && !saysNoneWaits(e, rpc)) {
      if (e.method === "select") {
        asked?.();
      }
      dialog(e, rpc, approve, seen);
    }
    done = finished(e, id);
  }
  return { ...seen, calls: requests.slice(from) };
}
function dialog(
  e: Extract<Event, { type: "extension_ui_request" }>,
  rpc: ReturnType<typeof rpcTransport>,
  approve: Array<boolean>,
  seen: { dialogs: Array<string>; notes: Array<string>; returned: boolean },
) {
  if (e.method === "notify") {
    seen.notes.push(e.message);
  } else if (e.method === "setStatus" && e.statusKey === "pi-hand:unsent") {
    seen.returned = true;
  } else if (e.method === "select") {
    assert.match(e.title, /^Use this project’s pi-hand settings\?/u);
    assert.match(required(e.options[0]), /^No.*still be sent/u);
    assert.match(required(e.options[1]), /^Yes/u);
    seen.dialogs.push(e.title);
    rpc.send({
      type: "extension_ui_response",
      id: e.id,
      value: required(e.options[approve.shift() ? 1 : 0]),
    });
  } else if (e.method === "confirm" || e.method === "input") {
    seen.dialogs.push(e.method === "confirm" ? e.message : e.title);
    const yes = approve.shift() === true;
    rpc.send({
      type: "extension_ui_response",
      id: e.id,
      ...(e.method === "confirm"
        ? { confirmed: yes }
        : { value: yes ? "yes" : "" }),
    });
  }
}
type Send = (text: string, turn?: Turn) => ReturnType<typeof converse>;
let sessions = 0;
async function session(
  files: Files,
  steps: (send: Send, path: string, stream: Stream) => Promise<void>,
  extra: Array<string> = [],
  counters = true,
) {
  const events: Array<Event> = [];
  const path = join(home, `session-${sessions++}.jsonl`);
  const flags = ["", "-client", "-review-v1", "-confirm-edits"];
  if (counters) {
    flags.push("-telemetry");
  }
  const rpc = rpcTransport(
    {
      cwd: checkout,
      env,
      bin: join(checkout, "scripts/bun-bin/pi"),
      args: [
        "--no-extensions",
        "--no-mcp",
        "--session",
        path,
        "--provider",
        "localtest",
        "--model",
        "fixture",
        "-e",
        join(checkout, "scripts/dev-profile.ts"),
        ...flags.map((name) => `--standalone-hand${name}`),
        "--standalone-hand-settings",
        pinned(files),
        ...extra,
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  try {
    await steps((text, turn = {}) => converse(events, rpc, text, turn), path, {
      events,
      rpc,
    });
  } finally {
    fixture.sequence = undefined;
    rpc.close();
    await running;
  }
}
type Stream = { events: Array<Event>; rpc: ReturnType<typeof rpcTransport> };
export async function until(
  { events }: Stream,
  done: (event: Event) => boolean,
) {
  const limit = Date.now() + 10_000;
  while (Date.now() < limit) {
    const event = events.shift();
    if (!event) {
      await Bun.sleep(5);
    } else if (
      event.type === "extension_error" ||
      (event.type === "response" && !event.success)
    ) {
      throw Error(event.error);
    } else if (done(event)) {
      return;
    }
  }
  throw Error("Timed out waiting for configuration RPC events");
}
const question = (e: Event) =>
  e.type === "extension_ui_request" &&
  (e.method === "select" || e.method === "confirm")
    ? e.id
    : undefined;
// Yes covers the shown contents. If they cannot be used, nothing may be sent.
export async function unusableApproval(
  pin: Files,
  state: string,
  write: (introduction: string) => void,
) {
  await session(pin, async (send) => {
    const refused = async (why: RegExp, asked: () => void) => {
      const r = await send("Check the tide.", { approve: [true], asked });
      assert.deepEqual(
        [r.dialogs.length, r.calls.length, r.returned],
        [1, 0, true],
      );
      assert.match(r.notes.join("\n"), why);
    };
    write("Unsaved approval.");
    await refused(/Could not save the approval.*Nothing was sent/u, () =>
      chmodSync(state, 0o777),
    );
    chmodSync(state, 0o700);
    await refused(/changed while the dialog was open.*Nothing was sent/u, () =>
      write("Changed wording."),
    );
    const sent = await send("Check the tide.", { approve: [true] });
    assert.deepEqual([sent.dialogs.length, sent.calls.length], [1, 1]);
    const text = JSON.stringify(sent.calls[0]?.messages);
    assert.match(text, /Changed wording\./u);
    assert.doesNotMatch(text, /Unsaved approval\./u);
  });
}
// Submit a second RPC while the first answer is outstanding. A dismissed
// prompt must be returned, not silently sent or folded into the next one.
export async function overlappingApproval(pin: Files) {
  await session(pin, async (send, _path, stream) => {
    const { events, rpc } = stream,
      start = requests.length;
    const first = rpc.send({ type: "prompt", message: "First draft." });
    let open: string | undefined;
    await until(stream, (e) => {
      open = question(e);
      return open !== undefined;
    });
    const second = rpc.send({ type: "prompt", message: "Second draft." });
    // Leave the first dialog unanswered. A second one would open well within this.
    await Bun.sleep(1000);
    assert.deepEqual(events.map(question).filter(Boolean), []);
    rpc.send({
      type: "extension_ui_response",
      id: required(open),
      cancelled: true,
    });
    const replies: Array<string> = [];
    let returned = 0,
      questions = 1;
    await until(stream, (e) => {
      if (e.type === "extension_ui_request") {
        if (e.method === "setStatus" && e.statusKey === "pi-hand:unsent") {
          returned++;
        }
        if (question(e)) {
          questions++;
          if (e.method === "select") {
            rpc.send({
              type: "extension_ui_response",
              id: e.id,
              value: required(e.options[1]),
            });
          }
        }
      }
      if (e.type === "response" && e.success && e.command === "prompt") {
        replies.push(`${e.id}:${e.data.disposition}`);
      }
      return e.type === "agent_settled";
    });
    assert.deepEqual([questions, returned], [2, 1]);
    assert.deepEqual(replies, [`${first}:handled`, `${second}:started`]);
    const messages = JSON.stringify(requests.slice(start));
    assert.doesNotMatch(messages, /First draft/u);
    assert.match(messages, /Second draft/u);
    assert.equal(requests.length, start + 1);
    const retry = await send("First draft.");
    assert.equal(retry.calls.length, 1);
    assert.match(
      JSON.stringify(retry.calls[0]?.messages),
      /Second draft.*First draft/u,
    );
  });
}
export { agent, checkout, converse, env, session };
