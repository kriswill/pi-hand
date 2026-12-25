import type { JsonAgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { readStatus } from "../src/client-channel.ts";
import type { Event } from "./rpc.ts";
import type { Lane, WaitingInput } from "./waiting.ts";

type Message = Extract<
  JsonAgentSessionEvent,
  { type: "message_start" }
>["message"];
type Lists = {
  readonly steering: ReadonlyArray<string>;
  readonly followUp: ReadonlyArray<string>;
};
// One prompt on Pi's own list. Without an input, an extension queued it.
type Listed = { readonly text: string; readonly lane: Lane; input?: Queued };
export type Queued = WaitingInput & { readonly id?: number };
// Nobody knows whether the model has seen it.
export type Left = WaitingInput & { readonly uncertain?: boolean };
const doubtful = (input: WaitingInput): Left => ({ ...input, uncertain: true });
type Cleared = {
  rows: Array<Listed>;
  // Announced after the list was emptied, so Pi had already taken them.
  announced: Array<string>;
  // The next announcement belongs to a prompt that left the list before.
  owed: boolean;
  sure: boolean;
};
type Asked = { id: string; reply?: Lists; refused?: string; cleared?: Cleared };

function contents(message: Message) {
  if (!("content" in message)) {
    return "";
  }
  const { content } = message;
  return typeof content === "string"
    ? content
    : content.map((part) => (part.type === "text" ? part.text : "")).join("");
}
// Pi appends at the end and removes the first of equal texts. Match from the
// side that did not change, so equal prompts keep their own images and wording.
function follow(
  known: Array<Listed>,
  texts: ReadonlyArray<string>,
  lane: Lane,
) {
  const left = known.filter((row) => row.lane === lane);
  const grew = texts.length > left.length;
  const find = (text: string): Listed => {
    const same = (row: Listed) => row.text === text;
    const i = grew ? left.findIndex(same) : left.findLastIndex(same);
    return (i < 0 ? undefined : left.splice(i, 1)[0]) ?? { text, lane };
  };
  return grew ? texts.map(find) : texts.toReversed().map(find).toReversed();
}
const matched = (known: Array<Listed>, { steering, followUp }: Lists) => [
  ...follow(known, steering, "steer"),
  ...follow(known, followUp, "followUp"),
];
// Pi may add notes about resized images below the text it announces.
function announces(text: string, row: Listed) {
  const pictures = !row.input || row.input.pictures.length > 0;
  return pictures && text.startsWith(`${row.text}\n\n`);
}
// Steering goes first, as it does in Pi.
function withoutAnnounced(rows: Array<Listed>, announced: Array<string>) {
  const left = [...rows];
  for (const text of announced) {
    const exact = left.findIndex((row) => row.text === text);
    const i = exact < 0 ? left.findIndex((row) => announces(text, row)) : exact;
    if (i >= 0) {
      left.splice(i, 1);
    }
  }
  return left;
}

// The bundled extension reports this from Pi's context hook: after every
// announcement of the turn, before its request.
const saysAnnounced = (e: Extract<Event, { type: "extension_ui_request" }>) =>
  e.method === "setStatus" &&
  readStatus(e.statusKey, e.statusText)?.kind === "announced";

// What Pi holds, read from its one ordered stream of events, and which moments
// are safe. Pi takes prompts out of its queue right after turn_end, after
// agent_end and as a run starts, but lists each until it announces it. In that
// stretch a prompt that clear_queue returns may be sent anyway.
export class PiQueue {
  private listed: Array<Listed> = [];
  private certain = true;
  private idle = true;
  // Between agent_end and either the next agent_start or agent_settled.
  private between = false;
  // The first message of a run started from idle was never on the list.
  private opening = false;
  private delisted = false;
  private asked?: Asked;
  private sending?: { id: string; input: Queued; fresh: Array<Listed> };

  get count() {
    return this.listed.length;
  }
  get entries(): ReadonlyArray<Listed> {
    return this.listed;
  }
  // Nothing Pi has taken is still unannounced.
  get safe() {
    return this.certain;
  }
  get asking() {
    return !!this.asked;
  }

  sent(id: string, input: Queued) {
    this.sending = { id, input, fresh: [] };
  }
  ask(id: string) {
    this.asked = { id };
  }
  // Once, and only when every prompt Pi took has been announced.
  collect():
    { rows: Array<Queued>; sent: number; refused?: string } | undefined {
    const { reply, refused, cleared } = this.asked ?? {};
    if (refused !== undefined) {
      this.asked = undefined;
      return { rows: [], sent: 0, refused };
    }
    if (!reply || !(cleared?.sure ?? this.certain)) {
      return;
    }
    return this.release(reply, cleared);
  }
  // That queue is gone. Pi had returned some prompts for certain. The model may
  // have seen any other, and an extension's text is not the user's to keep.
  leave() {
    const { reply, cleared } = this.asked ?? {};
    const sure = cleared?.sure ?? this.certain;
    const back = reply ? this.release(reply, cleared).rows : [];
    const lost = [...(reply ? [] : (cleared?.rows ?? [])), ...this.listed];
    this.asked = this.sending = undefined;
    this.listed = [];
    return [
      ...lost.flatMap(({ input }) => input ?? []).map(doubtful),
      ...back.map((row) => (sure ? row : doubtful(row))),
    ];
  }
  private release(reply: Lists, cleared?: Cleared) {
    this.asked = undefined;
    const all = matched(cleared?.rows ?? [], reply);
    const left = withoutAnnounced(all, cleared?.announced ?? []);
    return {
      rows: left.map(
        ({ text, lane, input }): Queued =>
          input ?? { text, lane, pictures: [], foreign: true },
      ),
      sent: all.length - left.length,
    };
  }

  receive(e: Event) {
    switch (e.type) {
      case "agent_start":
        this.opening = this.idle;
        this.idle = this.certain = this.between = false;
        break;
      case "turn_end":
        this.certain = false;
        break;
      // Pi may go on with a waiting prompt. It takes that one before the next
      // agent_start, which a slow extension can delay.
      case "agent_end":
        this.between = true;
        this.certain = false;
        break;
      case "compaction_start":
      case "compaction_end":
        this.compaction(e.type === "compaction_start");
        break;
      case "agent_settled":
        this.idle = true;
        this.between = false;
        this.settle();
        break;
      case "message_start":
        this.started(e.message);
        break;
      case "queue_update":
        this.update(e);
        break;
      case "extension_ui_request":
        if (saysAnnounced(e)) {
          this.settle();
        }
        break;
      case "response":
        this.answer(e);
        break;
      default:
        break;
    }
  }
  // Between runs, Pi takes nothing until the compaction is over. In mid-run it
  // may hold a prompt that it has not announced.
  private compaction(starts: boolean) {
    if (this.between && starts) {
      this.settle();
    } else if (this.between) {
      this.certain = false;
    }
  }
  private settle() {
    this.certain = true;
    this.opening = this.delisted = false;
    if (this.asked?.cleared) {
      this.asked.cleared.sure = true;
    }
  }
  private started(message: Message) {
    if (message.role === "assistant") {
      this.settle();
      return;
    }
    if (message.role === "system") {
      return;
    }
    const { opening } = this;
    this.opening = false;
    if (message.role === "user") {
      if (!opening) {
        this.announced(message);
      }
      this.delisted = false;
    }
  }
  private announced(message: Message) {
    const cleared = this.asked?.cleared;
    if (cleared?.owed) {
      cleared.owed = false;
    } else if (cleared && !cleared.sure) {
      cleared.announced.push(contents(message));
    }
  }
  private update(lists: Lists) {
    const before = this.listed;
    this.listed = matched(before, lists);
    const { sending, asked } = this;
    sending?.fresh.push(...this.listed.filter((row) => !before.includes(row)));
    // Of the updates that leave nothing, the last one before the reply is ours.
    if (asked && !asked.reply && !this.listed.length) {
      asked.cleared = {
        rows: before,
        announced: [],
        owed: this.delisted,
        sure: this.certain,
      };
    } else if (asked?.cleared && this.listed.length < before.length) {
      asked.cleared.owed = true;
    }
    this.delisted ||= this.listed.length < before.length;
  }
  private answer(e: Extract<Event, { type: "response" }>) {
    if (this.asked && e.id === this.asked.id) {
      if (!e.success) {
        this.asked.refused = e.error;
      } else if (e.command === "clear_queue") {
        this.asked.reply = e.data;
        this.delisted = false;
      }
    } else if (this.sending && e.id === this.sending.id) {
      this.acknowledge(e);
    }
  }
  // Pi lists a prompt just before it acknowledges it. A template or an input
  // hook may have changed the text, so fall back to the newest in that lane.
  private acknowledge(e: Extract<Event, { type: "response" }>) {
    const { sending } = this;
    this.sending = undefined;
    if (
      !sending ||
      !e.success ||
      e.command !== "prompt" ||
      e.data.disposition !== "queued"
    ) {
      return;
    }
    const { input } = sending;
    const lane = sending.fresh.filter((row) => row.lane === input.lane);
    const row =
      lane.findLast(({ text }) => text === (input.message ?? input.text)) ??
      lane.at(-1);
    if (row) {
      row.input = input;
    }
  }
}
