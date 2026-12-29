// A Pi that queues prompts, for native-queue.ts. It does what agent-loop.js and
// agent-session.js do, in their order, but stops at random between any two steps.
import { waitingTitle } from "../src/client-channel.ts";
import { isRecord } from "../src/values.ts";
import type { Event } from "../tui/rpc.ts";
import { pick, random } from "./native-random.ts";

type Lane = "steering" | "followUp";
type Waiting = { text: string; images: Array<string> };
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
export const texts = ["a", "a", "b", "a\n\nb", "/x", "c c", "é🙂", " a"];
const sources = (command: object) =>
  "images" in command && Array.isArray(command.images)
    ? command.images.map((image: unknown) =>
        isRecord(image) && "data" in image ? String(image.data) : "",
      )
    : [];

export class RandomPi {
  session = "s1";
  private lists: Record<Lane, Array<string>> = { steering: [], followUp: [] };
  private queues: Record<Lane, Array<Waiting>> = { steering: [], followUp: [] };
  private taken: Array<Waiting> = [];
  private busy = false;
  private between = false;
  private compacting = false;
  private question = "";
  private asked = 0;
  private readonly inbox: Array<object> = [];
  // `odd`: now and then an event that no Pi would send at that moment.
  constructor(
    private readonly emit: (e: Event) => void,
    private readonly odd: boolean,
  ) {}
  write(command: object) {
    this.inbox.push(command);
  }
  private update() {
    const { steering, followUp } = this.lists;
    this.emit({
      type: "queue_update",
      steering: [...steering],
      followUp: [...followUp],
    });
  }
  private push(text: string, lane: Lane, images: Array<string>) {
    this.lists[lane].push(text);
    this.queues[lane].push({ text, images });
    this.update();
  }
  private status(key: "announced" | "over" | "unsent") {
    this.emit({
      type: "extension_ui_request",
      id: key,
      method: "setStatus",
      statusKey: `pi-hand:${key}`,
      statusText: "1",
    });
  }
  private start({ text, images }: Waiting) {
    const lane = this.lists.steering.includes(text) ? "steering" : "followUp";
    const at = this.lists[lane].indexOf(text);
    if (at >= 0) {
      this.lists[lane].splice(at, 1);
      this.update();
    }
    const resized = images.length > 0 && random(3) === 0;
    this.emit({
      type: "message_start",
      message: {
        role: "user",
        content: [
          { type: "text", text: resized ? `${text}\n\n[resized]` : text },
          ...(resized ? images.map((data) => `${data}-small`) : images).map(
            (data) => ({ type: "image" as const, data, mimeType: "image/png" }),
          ),
        ],
        timestamp: 0,
      },
    });
  }
  private take() {
    const { steering, followUp } = this.queues;
    this.taken.push(...(steering.length ? steering : followUp).splice(0, 1));
  }
  ask(noted: string) {
    this.question = `question-${++this.asked}`;
    this.emit({
      type: "extension_ui_request",
      id: this.question,
      method: "input",
      title: waitingTitle,
      placeholder: `${waitingTitle} ${noted} ${this.session}`,
    });
  }
  // The same session again, or another. What waited is gone.
  move(session: string) {
    this.status("over");
    this.question = "";
    this.lists = { steering: [], followUp: [] };
    this.queues = { steering: [], followUp: [] };
    this.taken = [];
    this.session = session;
    if (random(4)) {
      this.ask("new");
    }
  }
  step() {
    const command = random(2) ? this.inbox.shift() : undefined;
    if (command) {
      this.read(command);
    } else if (this.odd && random(12) === 0) {
      this.strange();
    } else {
      this.work();
    }
  }
  private work() {
    if (this.taken.length && random(2)) {
      for (const waiting of this.taken.splice(0)) {
        this.start(waiting);
      }
      return;
    }
    const steps = this.busy ? this.during : this.idle;
    steps[random(steps.length)]?.();
  }
  private readonly always = [
    () => this.compact(),
    () =>
      this.push(
        pick(texts),
        random(2) ? "steering" : "followUp",
        random(5) ? [] : ["P"],
      ),
  ];
  private readonly idle = [
    ...this.always,
    () => this.begin(),
    ...Array.from({ length: 9 }, () => () => {}),
  ];
  private readonly during = [
    ...this.always,
    ...Array.from({ length: 5 }, () => () => this.turn()),
    ...Array.from({ length: 2 }, () => () => this.end()),
    () => this.status("announced"),
    () => this.speak(),
    () => {},
  ];
  // Pi says nothing before it has announced what it took.
  private speak() {
    if (!this.taken.length) {
      this.emit({ type: "message_start", message: assistant });
    }
  }
  private begin() {
    this.busy = true;
    this.emit({ type: "agent_start" });
    this.take();
  }
  private turn() {
    this.emit({ type: "turn_end", message: assistant, toolResults: [] });
    this.take();
  }
  private end() {
    if (this.taken.length) {
      return;
    }
    if (this.between || random(2)) {
      this.between = this.busy = false;
      this.emit({ type: "agent_settled", aborted: random(4) === 0 });
      return;
    }
    this.between = true;
    this.emit({ type: "agent_end", messages: [], willRetry: false });
    if (random(2)) {
      this.take();
      this.between = false;
      this.emit({ type: "agent_start" });
    }
  }
  private compact() {
    this.compacting = !this.compacting;
    if (this.compacting) {
      this.emit({ type: "compaction_start", reason: "threshold" });
    } else {
      this.emit({
        type: "compaction_end",
        reason: "threshold",
        result: undefined,
        aborted: false,
        willRetry: false,
      });
    }
  }
  private strange() {
    switch (random(5)) {
      case 0:
        return this.status("unsent");
      case 1:
        return this.emit({
          type: "response",
          command: "prompt",
          id: `queue-${random(6)}`,
          success: true,
          data: { disposition: "queued" },
        });
      case 2:
        return this.emit({
          type: "queue_update",
          steering: Array.from({ length: random(3) }, () => pick(texts)),
          followUp: Array.from({ length: random(3) }, () => pick(texts)),
        });
      case 3:
        return this.emit({ type: "agent_start" });
      default:
        return this.start({
          text: pick(texts),
          images: random(2) ? [] : ["Q"],
        });
    }
  }
  private read(command: object) {
    const id = "id" in command ? String(command.id) : "";
    const type = "type" in command ? command.type : "";
    if (type === "compact") {
      this.summarize(id);
    } else {
      this.obey(id, type, command);
    }
  }
  private obey(id: string, type: unknown, command: object) {
    if (type === "extension_ui_response") {
      if (id === this.question && random(12)) {
        this.ask("value" in command ? String(command.value) : "");
      }
    } else if (type === "clear_queue") {
      this.clear(id);
    } else if (type === "prompt") {
      const lane =
        "streamingBehavior" in command && command.streamingBehavior === "steer"
          ? "steering"
          : "followUp";
      const text = "message" in command ? String(command.message) : "";
      this.accept(id, text, lane, sources(command));
    }
  }
  // Now and then Pi refuses it without any event.
  private summarize(id: string) {
    if (random(4)) {
      this.compact();
      this.compact();
    }
    this.emit({
      type: "response",
      command: "compact",
      id,
      success: false,
      error: "Nothing to compact",
    });
  }
  private clear(id: string) {
    if (random(8) === 0) {
      return this.emit({
        type: "response",
        command: "clear_queue",
        id,
        success: false,
        error: "Not now",
      });
    }
    const data = this.lists;
    this.lists = { steering: [], followUp: [] };
    this.queues = { steering: [], followUp: [] };
    this.update();
    return this.emit({
      type: "response",
      command: "clear_queue",
      id,
      success: true,
      data,
    });
  }
  private accept(id: string, text: string, lane: Lane, images: Array<string>) {
    const reply = { type: "response", command: "prompt", id } as const;
    const chance = random(14);
    if (chance < 2) {
      const error = chance ? "Refused" : "Wait for the Compaction to end";
      this.emit({ ...reply, success: false, error });
    } else if (chance === 2) {
      this.status("unsent");
      this.emit({ ...reply, success: true, data: { disposition: "handled" } });
    } else if (this.busy) {
      // An input hook can change it, and queue one of its own.
      if (random(9) === 0) {
        this.push(text, lane, []);
      }
      const said =
        text.startsWith("/") || !random(9) ? `${text} expanded` : text;
      this.push(said, lane, images);
      this.emit({ ...reply, success: true, data: { disposition: "queued" } });
    } else {
      this.emit({ ...reply, success: true, data: { disposition: "started" } });
      this.busy = true;
      this.emit({ type: "agent_start" });
      this.start({ text, images });
    }
  }
}
