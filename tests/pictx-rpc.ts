import { png } from "./context-rpc.ts";
import { messageText } from "./fixture.ts";
import { required } from "./required.ts";
import { response, reviewPrefix } from "../src/context/batch.ts";
// One isolated Pi process per turn. The loopback fixture is shared, so run turns serially.
import assert from "node:assert/strict";
import { connect, rpcTransport } from "../tui/rpc.ts";
import { saysNoneWaits } from "./waiting-question.ts";
import type { Event } from "../tui/rpc.ts";
import { pinFlag } from "../src/config/source.ts";
import { pinFor } from "./pins.ts";
import { fixture, pi, requests } from "./fixture.ts";
import type { BashCall } from "./fixture.ts";

type Options = {
  cwd: string;
  env: NodeJS.ProcessEnv;
  path: string;
  command?: string | Array<BashCall>;
  flags: Array<string>;
  message: string;
  stock?: boolean;
  inputs?: Array<number>;
  approve?: boolean;
  grant?: { id: string; revoke?: boolean };
  description?: string;
  image?: boolean;
};
function openTurn({ stock, cwd, env, path, flags }: Options) {
  const events: Array<Event> = [];
  const rpc = (stock ? rpcTransport : connect)(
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
        ...(stock ? [] : [pinFlag, pinFor(cwd, env)]),
        ...flags,
      ],
    },
    (e) => events.push(e),
  );
  return { events, rpc };
}
type Turn = ReturnType<typeof openTurn>;
function observations() {
  return {
    previews: new Array<string>(),
    timeouts: new Array<number | undefined>(),
    notes: new Array<string>(),
    errors: 0,
    dialogs: 0,
  };
}
type Report = ReturnType<typeof observations>;
function dialog(
  e: Extract<Event, { type: "extension_ui_request" }>,
  { approve = false, grant }: Options,
  rpc: Turn["rpc"],
  report: Report,
) {
  const { previews, timeouts, notes } = report;
  if (e.method === "input" || e.method === "confirm") {
    report.dialogs++;
  }
  if (e.method === "input") {
    previews.push(e.title);
    timeouts.push(e.timeout);
    const yes = approve || (grant && e.title.startsWith("Delegate ONE"));
    const reply = e.placeholder?.startsWith(reviewPrefix)
      ? response(e.placeholder, e.title)
      : "yes";
    rpc.send({
      type: "extension_ui_response",
      id: e.id,
      value: yes ? reply : "",
    });
  }
  if (e.method === "confirm") {
    rpc.send({
      type: "extension_ui_response",
      id: e.id,
      confirmed: approve,
    });
  }
  if (e.method === "notify") {
    notes.push(e.message);
  }
}
function settled(e: Event, options: Options, rpc: Turn["rpc"], report: Report) {
  if (
    e.type === "message_end" &&
    e.message.role === "assistant" &&
    e.message.stopReason === "error"
  ) {
    report.errors++;
  }
  if (e.type === "extension_ui_request" && !saysNoneWaits(e, rpc)) {
    dialog(e, options, rpc, report);
  }
  return (
    e.type === "agent_settled" ||
    (e.type === "response" &&
      e.success &&
      e.command === "prompt" &&
      e.data.disposition === "handled")
  );
}
function validate(e: Event) {
  if (e.type === "extension_error" || (e.type === "response" && !e.success)) {
    throw new Error(e.error);
  }
}
async function observe(
  { events, rpc }: Turn,
  options: Options,
  start: number,
  release: () => void,
) {
  const { grant } = options;
  const report = observations();
  const deadline = Date.now() + 8000;
  let action: string | undefined;
  for (;;) {
    if (grant && !action && requests.length > start) {
      action = rpc.send({
        type: "prompt",
        message: `/hand context grant exclude ${grant.id}`,
      });
    }
    assert.ok(Date.now() < deadline, "RPC timeout");
    const e = events.shift();
    if (!e) {
      await Bun.sleep(10);
      continue;
    }
    validate(e);
    if (e.type === "response" && e.id === action && grant) {
      if (grant.revoke) {
        grant.revoke = false;
        action = rpc.send({
          type: "prompt",
          message: "/hand context revoke",
        });
      } else {
        release();
      }
      continue;
    }
    if (settled(e, options, rpc, report)) {
      return report;
    }
  }
}
// Pi's own compaction, with the summary of the loopback provider.
export async function compactTurn(options: Omit<Options, "message">) {
  const { events, rpc } = openTurn({ ...options, message: "" });
  fixture.sequence = undefined;
  fixture.bashCall = undefined;
  const running = rpc.run();
  try {
    const id = rpc.send({ type: "compact" });
    const deadline = Date.now() + 8000;
    for (;;) {
      assert.ok(Date.now() < deadline, "RPC timeout");
      const e = events.shift();
      if (!e) {
        await Bun.sleep(10);
        continue;
      }
      validate(e);
      if (e.type === "extension_ui_request") {
        saysNoneWaits(e, rpc);
      }
      if (e.type === "response" && e.id === id) {
        return;
      }
    }
  } finally {
    rpc.close();
    await running;
  }
}
export async function rpcTurn(options: Options) {
  const { message, grant, command } = options;
  const turn = openTurn(options);
  const { rpc } = turn;
  const running = rpc.run();
  let release: () => void = ignoreRelease;
  if (grant) {
    fixture.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
  }
  try {
    const start = requests.length;
    const steps = configureTurn(options, start);
    const picture = {
      type: "image",
      mimeType: "image/png",
      data: png,
    } as const;
    const images = options.image ? [picture] : undefined;
    rpc.send({ type: "prompt", message, images });
    const report = await observe(turn, options, start, release);
    const calls = turnRequests(start, message, command ? steps + 1 : 1);
    return {
      ...report,
      get first() {
        return required(calls[0]);
      },
      get last() {
        return required(calls.at(-1));
      },
      calls,
      get output() {
        const last = calls.at(-1)?.messages.at(-1);
        return last ? messageText(last) : "";
      },
    };
  } finally {
    fixture.sequence = undefined;
    fixture.inputSequence = undefined;
    release();
    fixture.hold = undefined;
    rpc.close();
    await running;
  }
}

export function turns(
  cwd: string,
  env: NodeJS.ProcessEnv,
  flags: Array<string>,
) {
  return function run(
    path: string,
    command?: string,
    extras = flags,
    message = "MORE",
    approve = false,
    grant?: { id: string; revoke?: boolean },
  ) {
    return rpcTurn({
      cwd,
      env,
      path,
      command,
      flags: extras,
      message,
      approve,
      grant,
    });
  };
}

function turnRequests(start: number, message: string, expected: number) {
  const calls = requests.slice(start);
  if (message.startsWith("/")) {
    assert.equal(calls.length, 0);
  } else {
    assert.equal(calls.length, expected);
  }
  return calls;
}

function ignoreRelease() {}

function configureTurn(
  { inputs, command, description = "Inspect data" }: Options,
  start: number,
) {
  fixture.sequence = Array.isArray(command) ? command.slice() : undefined;
  fixture.bashCall =
    typeof command === "string" ? { command, description } : undefined;
  const steps = fixture.sequence?.length ?? inputs?.length ?? 1;
  fixture.inputSequence = inputs?.slice();
  fixture.repeat = start + steps;
  return steps;
}
