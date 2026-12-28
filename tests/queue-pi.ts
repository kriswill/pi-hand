import { host } from "./queue-fixture.ts";
import type { FollowUpKey } from "../tui/platform.ts";
import type { Event } from "../tui/rpc.ts";
import { isRecord } from "../src/values.ts";
import { state } from "./session-fixture.ts";
import { waitingTitle } from "../src/client-channel.ts";
import { pixel } from "./queue-panel-fixture.ts";

type Lane = "steering" | "followUp";
type Prompt = { id: string; message: string; lane: Lane; images: number };
type Waiting = { text: string; images: number };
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
  // What Pi shows, and what its loop really takes from.
  private lists: Record<Lane, Array<string>> = { steering: [], followUp: [] };
  private queues: Record<Lane, Array<Waiting>> = { steering: [], followUp: [] };
  // What reached the model, and every queue command the client wrote.
  readonly delivered: Array<string> = [];
  readonly commands: Array<unknown> = [];
  // Templates by the message that names them.
  readonly expand = new Map<string, string>();
  // What the bundled extension has noted, and the ID of its open question.
  // False: it does not hear the answer.
  waits = false;
  hears = true;
  private question = "";
  private asked = 0;
  // Messages that an extension handles without a run.
  readonly handles = new Set<string>();
  refusal?: string;
  // Refuse the next prompt only.
  once = false;
  // Out of the loop's own queue and not announced.
  private taken: Array<Waiting> = [];
  private busy = true;
  private handled = 0;
  constructor(
    private readonly sent: Array<unknown>,
    readonly emit: (event: Event) => void,
  ) {}
  get waiting() {
    const { steering, followUp } = this.queues;
    return [...steering, ...followUp].map(({ text }) => text);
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
  push(text: string, lane: Lane = "followUp", images = 0) {
    this.lists[lane].push(text);
    this.queues[lane].push({ text, images });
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
    const { steering, followUp } = this.queues;
    this.taken.push(...(steering.length ? steering : followUp).splice(0, 1));
  }
  announce() {
    for (const waiting of this.taken.splice(0)) {
      this.start(waiting);
    }
  }
  // Pi removes the first equal text from what it shows, queued or not.
  private start({ text, images }: Waiting) {
    const lane = this.lists.steering.includes(text) ? "steering" : "followUp";
    const at = this.lists[lane].indexOf(text);
    if (at >= 0) {
      this.lists[lane].splice(at, 1);
      this.update();
    }
    this.delivered.push(text);
    this.emit({
      type: "message_start",
      message: {
        role: "user",
        content: [
          { type: "text", text },
          ...Array.from({ length: images }, () => pixel),
        ],
        timestamp: 0,
      },
    });
  }
  // A run nobody typed for, as an extension can start one.
  begin(text?: string) {
    this.busy = true;
    this.emit({ type: "agent_start" });
    if (text !== undefined) {
      this.start({ text, images: 0 });
    }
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
  // The test emptied what the client had written.
  rewind() {
    this.handled = 0;
  }
  // One command at a time, or all.
  read(count = Infinity) {
    const end = this.handled + count;
    while (this.handled < Math.min(end, this.sent.length)) {
      const command = this.sent[this.handled++];
      const id = String(this.handled);
      if (isRecord(command) && "type" in command) {
        if (command.type === "extension_ui_response") {
          this.answered(command);
        } else if (command.type === "clear_queue") {
          this.commands.push("clear_queue");
          this.clear(id);
        } else if (command.type === "prompt") {
          this.accept(sentPrompt(id, command));
        }
      }
    }
  }
  // The bundled extension's side: one open question, which also confirms.
  private ask(noted: string, session: string) {
    this.question = `question-${++this.asked}`;
    this.emit({
      type: "extension_ui_request",
      id: this.question,
      method: "input",
      title: waitingTitle,
      placeholder: `${waitingTitle} ${noted} ${session}`,
    });
  }
  private answered(command: object) {
    const id = "id" in command ? command.id : undefined;
    const value = "value" in command ? String(command.value) : "";
    // Pi drops an answer to a question that is gone.
    if (id === this.question && this.hears) {
      this.waits = value === "waiting";
      this.ask(value, this.session);
    }
  }
  private session = state.data.sessionId;
  // Pi replaces the extension: the old instance ends, then a new one starts.
  end() {
    this.question = "";
    this.emit({
      type: "extension_ui_request",
      id: "over",
      method: "setStatus",
      statusKey: "pi-hand:over",
      statusText: "1",
    });
  }
  restart(session = this.session) {
    if (session !== this.session) {
      // Prompts that waited in Pi go with their session.
      this.lists = { steering: [], followUp: [] };
      this.queues = { steering: [], followUp: [] };
    }
    this.waits = true;
    this.session = session;
    this.ask("new", session);
  }
  // The same session file again: a new instance, and none of what waited.
  reopen() {
    this.lists = { steering: [], followUp: [] };
    this.queues = { steering: [], followUp: [] };
    this.restart();
  }
  private clear(id: string) {
    const data = this.lists;
    this.lists = { steering: [], followUp: [] };
    this.queues = { steering: [], followUp: [] };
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
      const error = this.refusal;
      this.refusal = this.once ? undefined : error;
      this.emit({ ...reply, success: false, error });
    } else if (this.handles.has(message)) {
      this.emit({ ...reply, success: true, data: { disposition: "handled" } });
    } else if (this.busy) {
      this.push(this.expand.get(message) ?? message, lane, images);
      this.emit({ ...reply, success: true, data: { disposition: "queued" } });
    } else {
      this.busy = true;
      this.emit({ ...reply, success: true, data: { disposition: "started" } });
      this.emit({ type: "agent_start" });
      this.start({ text: message, images });
      this.signal();
    }
  }
}

// The client with Pi's queue behind it, during a reply.
export function connected(
  cols = 92,
  followUp: FollowUpKey = "Alt+Enter",
  windows = false,
) {
  const h = host(cols, true, windows, followUp, false);
  const pi = new StandIn(h.sent, (event) => {
    h.events.receive(event);
    h.frame();
  });
  pi.restart();
  pi.read();
  // Tests count from here.
  h.sent.length = 0;
  pi.rewind();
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
