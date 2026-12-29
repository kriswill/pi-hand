// The prompts that wait while Pi works must be the same ones, in the same places, in both
// clients: after every step of long random conversations with a Pi that queues them. Run by
// scripts/blood-build.ts.
import assert from "node:assert/strict";
import type { JsonObject } from "../src/values.ts";
import { isRecord } from "../src/values.ts";
import { wire } from "../tui/client.ts";
import type { Attachment } from "../tui/attachments.ts";
import { QueueHandoff } from "../tui/queue-handoff.ts";
import type { Event } from "../tui/rpc.ts";
import { WaitingQueue } from "../tui/waiting.ts";
import type { QueueEdit, WaitingItem } from "../tui/waiting.ts";
import { testModel } from "./pi-fixture.ts";
import { RandomPi, texts } from "./native-queue-pi.ts";
import { pick, random } from "./native-random.ts";
import { state } from "./session-fixture.ts";

const [native] = process.argv.slice(2);
if (!native) {
  throw Error("usage: native-queue.ts NATIVE_CLIENT");
}
type Takes = "nothing" | "list" | "prompt";
const wording = (row: Pick<WaitingItem, "text" | "lane" | "pictures">) =>
  `${row.lane} ${row.pictures.map(({ picture }) => picture.data).join()} ${row.text}`;
let shots = 0;
const picture = (data: string): Attachment => ({
  picture: { type: "image", data, mimeType: "image/png" },
  id: ++shots,
  name: data,
});
// Keys in one order.
const sorted = (value: object) =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(value)
        .filter(([, x]) => x !== undefined)
        .toSorted(([a], [b]) => a.localeCompare(b)),
    ),
  );

const row = (x: WaitingItem) =>
  `#${x.id} ${x.foreign ? "foreign " : ""}${wording(x)} ${x.message ?? ""}`;

class Conversation {
  readonly ops: Array<JsonObject> = [];
  readonly seen: Array<string> = [];
  private readonly client;
  private readonly owner = new WaitingQueue();
  private readonly handoff: QueueHandoff;
  private readonly pi: RandomPi;
  private edit?: QueueEdit;
  private done: Array<string> = [];
  private takes: Takes = "prompt";
  private doubted = false;
  private ready = true;
  private ids = 0;
  private prompts = 0;
  constructor(
    odd: boolean,
    private readonly windows: boolean,
  ) {
    const app = wire(
      { cwd: process.cwd(), bin: "unused", args: ["--no-session"], env: {} },
      {
        send: (v) => {
          const id = "id" in v ? undefined : `queue-${++this.ids}`;
          const line = { ...(id ? { id } : null), ...v };
          this.done.push(`> ${sorted(line)}`);
          this.pi.write(line);
          return id ?? "answer";
        },
        close() {},
        async run() {},
      },
      {
        boot: {
          reloadStarted: 0,
          reloadId: undefined,
          incoming: undefined,
        },
        scripted: true,
        windows,
        followUp: "Alt+Enter",
      },
    );
    this.client = app.client;
    this.client.session.state = { ...state.data, sessionId: "s1" };
    this.pi = new RandomPi((e) => this.receive(e), odd);
    this.handoff = new QueueHandoff(this.client, this.owner, {
      windows,
      ready: () => this.ready,
      open: (sent) => this.open(sent),
      notice: (text) => this.done.push(`notice ${text}`),
      doubt: (row) => {
        this.doubted = true;
        this.done.push(`doubt ${wording(row)}`);
      },
      leave: () => {
        this.edit = undefined;
        this.done.push("moved");
        return this.written;
      },
      park: (session, left) => {
        this.done.push(`park ${session}`);
        for (const row of left) {
          this.done.push(
            `- ${!!row.uncertain} ${row.sent ?? ""} ${wording(row)}`,
          );
        }
      },
      claim: (id) => this.done.push(`claim ${id}`),
    });
  }
  private written = new Map<number, string>();
  private open(sent: number) {
    if (this.takes === "nothing" || (this.takes === "prompt" && this.doubted)) {
      this.done.push("notice Queue unchanged · open it again when ready");
      return;
    }
    const item = this.takes === "prompt" ? this.owner.withdraw() : undefined;
    if (item) {
      this.done.push(`recalled ${wording(item)}`);
      if (sent) {
        this.done.push(`notice ${sent} already sent to the model`);
      }
      return;
    }
    this.edit = this.owner.begin() ?? this.edit;
    this.done.push(`opened ${sent}`);
  }
  private world(): JsonObject {
    const { run, session } = this.client;
    return {
      session: session.state?.sessionId ?? "",
      ready: this.ready,
      busy: run.busy,
      compacting: run.compacting,
      command: session.commandPending,
      images: session.state?.model?.input.includes("image") ?? true,
      windows: this.windows,
      takes: this.takes,
    };
  }
  // Does the same in both, and notes what can be seen of it here.
  private op(name: string, more: JsonObject, act: () => void) {
    this.doubted = false;
    this.done = [];
    this.ops.push({ op: name, ...more, world: this.world() });
    act();
    this.look(name);
  }
  private look(name: string) {
    const { handoff: h, owner } = this;
    const { waiting, moving, holding, queues, accepts } = h;
    const flags = [waiting, moving, holding, queues, accepts, h.pi.safe];
    this.seen.push(
      [
        name,
        `${flags.join(" ")} ${h.total} ${owner.count} ${owner.status}`,
        `${h.awaited.trim()}|${h.label(true, true).trim()}|${h.label(false, false).trim()}`,
        ...(owner.first ? [row(owner.first)] : []),
        ...(this.edit
          ? [`edit ${this.edit.changes}`, ...this.edit.rows.map(row)]
          : []),
        ...this.done,
      ].join("\n"),
    );
  }
  private receive(e: Event) {
    const { run } = this.client;
    this.op("event", { line: JSON.stringify(e) }, () => {
      if (!this.handoff.hold.receive(e)) {
        this.handoff.receive(e);
      }
    });
    if (
      e.type === "agent_start" ||
      e.type === "agent_settled" ||
      e.type === "compaction_start" ||
      e.type === "compaction_end"
    ) {
      run.event(e);
    } else if (e.type === "response" && e.command === "compact") {
      run.compact(false);
    }
    this.follow();
    if (e.type === "agent_settled") {
      if (e.aborted) {
        this.op("stop", {}, () => this.handoff.stop());
      } else {
        this.op("finish", {}, () => this.owner.finish());
      }
    }
    this.advance();
  }
  private follow() {
    const rows = this.edit?.rows ?? [];
    this.written = new Map(rows.map(({ id }) => [id, `typed ${id}`]));
    const typed = rows.map(({ id }) => `${id}`);
    this.op("follow", { typed }, () => this.handoff.follow());
  }
  private advance() {
    this.op("advance", {}, () => this.handoff.advance());
  }
  private input() {
    const plain = random(8) > 0;
    return {
      text: plain ? pick(texts.filter((x) => !x.startsWith("/"))) : "/t",
      lane: random(2) ? ("steer" as const) : ("followUp" as const),
      message: plain ? undefined : "/template now",
      pictures:
        plain && !random(3)
          ? Array.from({ length: 1 + random(2) }, () => pick(["P", "Q"]))
          : [],
    };
  }
  private send() {
    const { text, lane, message, pictures } = this.input();
    const more = { text, lane, message: message ?? "", pictures };
    const prompt = { text, lane, message, pictures: pictures.map(picture) };
    if (this.handoff.queues) {
      this.op("retry", {}, () => this.handoff.retry());
      this.op("append", more, () => {
        this.done.push(`took ${this.handoff.accept(prompt) ?? "true"}`);
      });
      this.advance();
      return;
    }
    const id = `own-${++this.prompts}`;
    this.op("sent", { ...more, id }, () => this.handoff.sent(id, prompt));
    this.pi.write({
      id,
      type: "prompt",
      message: message ?? text,
      images: pictures.map((data) => ({ data })),
      streamingBehavior: lane,
    });
  }
  private readonly deeds = [
    { times: 7, act: () => this.send() },
    { times: 5, act: () => this.review() },
    { times: 1, act: () => this.cancel() },
    { times: 1, act: () => this.op("stop", {}, () => this.handoff.stop()) },
    {
      times: 1,
      act: () => {
        this.ready = !this.ready;
        this.advance();
      },
    },
    {
      times: 1,
      act: () => {
        this.takes = random(3) ? "prompt" : random(2) ? "list" : "nothing";
      },
    },
    { times: 1, act: () => this.choose() },
    { times: 1, act: () => this.compact() },
    {
      times: 1,
      act: () => {
        const { session } = this.client;
        session.commandPending = !session.commandPending;
      },
    },
    {
      times: 1,
      act: () =>
        this.pi.move(random(2) ? this.pi.session : pick(["s1", "s2", "s3"])),
    },
    { times: 1, act: () => this.learn() },
  ].flatMap(({ times, act }) => Array.from({ length: times }, () => act));
  // What the user and the client do.
  private act() {
    if (this.edit) {
      this.change(this.edit);
    } else {
      this.deeds[random(this.deeds.length)]?.();
    }
  }
  private compact() {
    const { run } = this.client;
    if (!run.working && !this.handoff.moving) {
      run.compact(true);
      this.pi.write({ id: "compact", type: "compact" });
    }
  }
  private review() {
    const { handoff, owner } = this;
    if (owner.count && !handoff.moving && !handoff.pi.count) {
      this.op("begin", {}, () => {
        this.edit = owner.begin();
      });
    } else {
      this.op("request", {}, () => handoff.request());
    }
  }
  private cancel() {
    if (this.handoff.waiting) {
      this.op("cancel", {}, () => this.handoff.cancel());
    }
  }
  private choose() {
    const { state: known } = this.client.session;
    if (known) {
      const input: Array<"text" | "image"> = ["text"];
      if (random(3)) {
        input.push("image");
      }
      known.model = testModel({ input });
    }
  }
  private learn() {
    const { state: known } = this.client.session;
    if (known) {
      this.client.session.state = { ...known, sessionId: this.pi.session };
    }
    this.follow();
    this.advance();
  }
  private change(edit: QueueEdit) {
    const id = 1 + random(6);
    const chance = random(9);
    if (chance === 0) {
      this.op("undo", {}, () => edit.undo());
    } else if (chance === 1) {
      const text = pick([...texts, " ", "a\tb", "new"]);
      this.op("rewrite", { id, text }, () =>
        this.done.push(`took ${edit.edit(id, text)}`),
      );
    } else if (chance === 2) {
      this.op("remove", { id }, () =>
        this.done.push(`took ${edit.remove(id)}`),
      );
    } else if (chance < 5) {
      const to = random(5);
      this.op("shift", { id, to }, () =>
        this.done.push(`took ${edit.move(id, to)}`),
      );
    } else if (chance < 7) {
      this.edit = undefined;
      this.op("commit", {}, () => edit.commit());
      this.op("retry", {}, () => this.handoff.retry());
      this.advance();
    } else if (chance === 7) {
      this.edit = undefined;
      this.op("abandon", {}, () => edit.abandon());
    } else {
      this.send();
    }
  }
  play(steps: number) {
    this.learn();
    if (random(8)) {
      this.pi.ask("new");
    }
    for (let i = 0; i < steps; i++) {
      if (random(3)) {
        this.pi.step();
      } else {
        this.act();
      }
    }
    return this;
  }
}

const all = Array.from({ length: 1500 }, (_, i) =>
  new Conversation(i % 3 === 0, i % 5 === 0).play(40 + random(120)),
);
const run = Bun.spawn([native, "--check-lists"], {
  stdin: new Blob([
    all
      .map(({ ops }) =>
        JSON.stringify({
          ask: "queue",
          ops: ops.map((op) => JSON.stringify(op)),
        }),
      )
      .join("\n"),
    "\n",
  ]),
  stdout: "pipe",
  stderr: "inherit",
});
const lines = (await new Response(run.stdout).text()).trimEnd().split("\n");
assert.equal(await run.exited, 0);
assert.equal(lines.length, all.length);
// What went to Pi, with the keys in the same order.
const tidy = (step: string) =>
  step
    .split("\n")
    .map((line) => {
      if (!line.startsWith("> ")) {
        return line;
      }
      const value: unknown = JSON.parse(line.slice(2));
      return isRecord(value) ? `> ${sorted(value)}` : line;
    })
    .join("\n");
let steps = 0;
for (const [i, { ops, seen }] of all.entries()) {
  const answer: unknown = JSON.parse(lines[i] ?? "");
  assert.ok(Array.isArray(answer));
  const got = answer.map((x) => tidy(String(x)));
  const n = seen.findIndex((expected, at) => got[at] !== expected);
  if (n >= 0) {
    const before = ops.slice(Math.max(0, n - 8), n + 1);
    throw Error(
      `Conversation ${i}, step ${n}\n${before.map((x) => JSON.stringify(x)).join("\n")}\nTYPESCRIPT\n${seen[n]}\nNATIVE\n${got[n]}`,
    );
  }
  steps += seen.length;
}
const everything = all.flatMap(({ seen }) => seen).join("\n");
const times = (kind: string) => everything.split(`\n${kind}`).length - 1;
// A comparison of nothing proves nothing.
const kinds = [
  '> {"id":"queue-',
  "opened ",
  "recalled ",
  "doubt ",
  "park ",
  "claim ",
  "moved",
  "notice ",
];
for (const kind of kinds) {
  assert.ok(times(kind) > 20, `${kind}: ${times(kind)}`);
}
console.log(
  `Queue: ${steps} steps of ${all.length} conversations are alike in both clients.`,
);
process.exit(0);
