import { host } from "./queue-fixture.ts";
import type { FollowUpKey } from "../tui/platform.ts";
import type { Event } from "../tui/rpc.ts";
import { isRecord } from "../src/values.ts";

type Lane = "steering" | "followUp";
type Prompt = { id: string; message: string; lane: Lane; images: number };
const assistant = {
  role: "assistant" as const,
  content: [],
  api: "openai-completions" as const,
  provider: "synthetic",
  model: "fixture",
  usage: {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: "stop" as const,
  timestamp: 0,
};
function sentPrompt(id: string, command: object): Prompt {
  const message = "message" in command ? command.message : undefined;
  const lane =
    "streamingBehavior" in command ? command.streamingBehavior : undefined;
  const images = "images" in command ? command.images : undefined;
  return {
    id,
    message: String(message),
    lane: lane === "steer" ? "steering" : "followUp",
    images: Array.isArray(images) ? images.length : 0,
  };
}

// Pi's queue in the order agent-loop.js and agent-session.js emit events. Each
// step is separate, so a test can stop between any two of them.
class StandIn {
  readonly lists: Record<Lane, Array<string>> = { steering: [], followUp: [] };
  // What reached the model, and every queue command the client wrote.
  readonly delivered: Array<string> = [];
  readonly commands: Array<unknown> = [];
  // Templates by the message that names them.
  readonly expand = new Map<string, string>();
  refusal?: string;
  // Out of the loop's own queue, not announced and still listed.
  private taken: Array<string> = [];
  private busy = true;
  private handled = 0;
  constructor(
    private readonly sent: Array<unknown>,
    readonly emit: (event: Event) => void,
  ) {}
  get waiting() {
    return [...this.lists.steering, ...this.lists.followUp];
  }
  private update() {
    const { steering, followUp } = this.lists;
    this.emit({
      type: "queue_update",
      steering: [...steering],
      followUp: [...followUp],
    });
  }
  // An extension's prompt arrives this way too, without any command.
  push(text: string, lane: Lane = "followUp") {
    this.lists[lane].push(text);
    this.update();
  }
  signal() {
    this.emit({
      type: "extension_ui_request",
      id: "signal",
      method: "setStatus",
      statusKey: "pi-hand:announced",
      statusText: "1",
    });
  }
  reply() {
    this.emit({ type: "message_start", message: assistant });
  }
  // The turn ends and the loop takes the next prompt without saying so.
  take() {
    this.emit({ type: "turn_end", message: assistant, toolResults: [] });
    this.taken.push(...this.waiting.slice(0, 1));
  }
  announce() {
    for (const text of this.taken.splice(0)) {
      this.start(text);
    }
  }
  private start(text: string) {
    const lane = this.lists.steering.includes(text) ? "steering" : "followUp";
    const at = this.lists[lane].indexOf(text);
    if (at >= 0) {
      this.lists[lane].splice(at, 1);
      this.update();
    }
    this.delivered.push(text);
    this.emit({
      type: "message_start",
      message: { role: "user", content: text, timestamp: 0 },
    });
  }
  // A run nobody typed for, as an extension can start one.
  begin() {
    this.busy = true;
    this.emit({ type: "agent_start" });
    this.signal();
  }
  settle(aborted = false) {
    this.busy = false;
    this.emit({ type: "agent_settled", aborted });
    this.read();
  }
  // Run to the end, delivering whatever waits here.
  finish() {
    for (this.take(); this.taken.length; this.take()) {
      this.announce();
      this.signal();
      this.read();
      this.reply();
    }
    this.settle();
  }
  // Handle what the client wrote. Until then it is still in the pipe.
  read() {
    while (this.handled < this.sent.length) {
      const command = this.sent[this.handled++];
      const id = String(this.handled);
      if (isRecord(command) && "type" in command) {
        if (command.type === "clear_queue") {
          this.commands.push("clear_queue");
          this.clear(id);
        } else if (command.type === "prompt") {
          this.accept(sentPrompt(id, command));
        }
      }
    }
  }
  private clear(id: string) {
    const data = { ...this.lists };
    this.lists.steering = [];
    this.lists.followUp = [];
    this.update();
    this.emit({
      type: "response",
      command: "clear_queue",
      id,
      success: true,
      data,
    });
  }
  private accept({ id, message, lane, images }: Prompt) {
    this.commands.push([message, lane, images]);
    const reply = { type: "response", command: "prompt", id } as const;
    if (this.refusal !== undefined) {
      this.emit({ ...reply, success: false, error: this.refusal });
    } else if (this.busy) {
      this.push(this.expand.get(message) ?? message, lane);
      this.emit({ ...reply, success: true, data: { disposition: "queued" } });
    } else {
      this.busy = true;
      this.emit({ ...reply, success: true, data: { disposition: "started" } });
      this.emit({ type: "agent_start" });
      this.start(message);
      this.signal();
    }
  }
}

// The client with Pi's queue behind it, during a reply.
export function connected(cols = 92, followUp: FollowUpKey = "Alt+Enter") {
  const h = host(cols, true, false, followUp, false);
  const pi = new StandIn(h.sent, (event) => {
    h.events.receive(event);
    h.frame();
  });
  pi.emit({ type: "agent_start" });
  pi.signal();
  return {
    ...h,
    pi,
    // As a user types, with Pi answering at once.
    type(...keys: Array<string>) {
      for (const key of keys) {
        h.key(key);
        pi.read();
      }
    },
    screen: () => h.frame().join("\n"),
  };
}
