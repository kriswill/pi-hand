import { isDeepStrictEqual } from "node:util";
import type { JsonAgentSessionEvent } from "@earendil-works/pi-coding-agent";
import { readStatus } from "../src/client-channel.ts";
import type { Event } from "./rpc.ts";
import type { Lane, WaitingInput } from "./waiting.ts";

type Message = Extract<
  JsonAgentSessionEvent,
  { type: "message_start" }
>["message"];
// One prompt in Pi. Without an input, an extension queued it.
type Row = {
  readonly text: string;
  readonly lane: Lane;
  input?: Queued;
  // The ID of the prompt that brought it.
  sent?: string;
  // Pi no longer lists it, but may still send it.
  hidden?: boolean;
  // Announced, but Pi's list dropped an equal one and still shows this.
  gone?: boolean;
  // Nothing else can have taken this row.
  sure?: boolean;
  // Why nobody can tell what this row is. Pi sends each prompt once, with its
  // own pictures, so it is left alone.
  doubt?: string;
  // The new rows that one prompt with pictures may have got.
  rivals?: ReadonlyArray<Row>;
};
export type Queued = WaitingInput & { readonly id?: number };
const queued = ({ text, lane, input }: Row): Queued =>
  input ?? { text, lane, pictures: [], foreign: true };
// Nobody knows whether the model has seen it.
export type Left = Queued & { readonly uncertain?: boolean };
const doubtful = (input: Queued): Left => ({ ...input, uncertain: true });
const left = (sure?: boolean) => (row: Row) =>
  sure && !row.doubt ? queued(row) : doubtful(queued(row));
const unowned = "a picture may belong to either of two prompts";
const twins = "two equal prompts wait";
type Cleared = {
  // Everything Pi held, less what it has announced since.
  rows: Array<Row>;
  readonly total: number;
  // Pi had taken none of the rows that are left.
  sure: boolean;
};
type Asked = {
  id: string;
  refused?: string;
  // Since an update that left Pi's list empty. Only the reply tells whether
  // that was our clear or a prompt leaving the list.
  since?: Array<Event>;
  cleared?: Cleared;
};
// A prompt without a reply, and every row that Pi has added since.
type Sent = { readonly input: Queued; readonly fresh: Array<Row> };
const wording = ({ message, text }: Queued) => message ?? text;
const same = (row: Row, input: Queued) => row.text === wording(input);
// Which new row a queued prompt got. Pi lists each just before its reply, so
// take the newest. But two prompts can be listed before the first reply, and
// replies come in the order of the rows: leave one row for each of the others.
function choose({ input, fresh }: Sent, sending: Iterable<Sent>) {
  const rows = fresh.filter(
    (row) => row.lane === input.lane && !row.input && !row.gone,
  );
  const others = Array.from(sending, (sent) => sent.input).filter(
    ({ lane }) => lane === input.lane,
  );
  let mine = rows.filter((row) => same(row, input));
  let rivals = others.filter((other) => wording(other) === wording(input));
  if (!mine.length) {
    // A template or an input hook changed the text. Most of what has a message
    // is a command, which gets no row.
    const free = rows.filter((row) => !others.some((x) => same(row, x)));
    mine = free.length ? free : rows;
    rivals = others.filter(
      (other) =>
        other.message === undefined && !rows.some((row) => same(row, other)),
    );
  }
  return mine[Math.max(0, mine.length - 1 - rivals.length)];
}
type Update = Extract<Event, { type: "queue_update" }>;
const joined = (e: Extract<Event, { type: "response" }>) =>
  e.success && e.command === "prompt" && e.data.disposition === "queued";
const empties = (e: Event) =>
  e.type === "queue_update" && !e.steering.length && !e.followUp.length;

function contents(message: Message) {
  if (!("content" in message)) {
    return "";
  }
  const { content } = message;
  return typeof content === "string"
    ? content
    : content.map((part) => (part.type === "text" ? part.text : "")).join("");
}
const images = (message: Message) =>
  "content" in message && typeof message.content !== "string"
    ? message.content.flatMap((part) =>
        part.type === "image" ? part.data : [],
      )
    : [];
const shots = ({ input }: Row) =>
  input?.pictures.map(({ picture }) => picture.data) ?? [];
// It may have a picture.
const able = (row: Row) => !row.input || !!shots(row).length;
// Only for a text that did not just leave Pi's list. Pi adds notes about resized
// pictures below it. A pasted note looks the same, but then the pictures differ.
const find = (rows: ReadonlyArray<Row>, text: string, sent: Array<string>) =>
  rows
    .filter((row) =>
      row.text === text
        ? !row.input || isDeepStrictEqual(shots(row), sent)
        : able(row) && text.startsWith(`${row.text}\n\n`),
    )
    .toSorted((a, b) => b.text.length - a.text.length)[0] ??
  rows.find((row) => row.text === text);
// Which of the rows with one text was announced. If Pi changed the pictures, it
// is the first in its lane. With different ones in both lanes, or after an
// earlier doubt, nothing tells. Nor does a picture that waits in both lanes, if
// a different one waits too: which lane went decides about that one.
function tell(rows: ReadonlyArray<Row>, message: Message) {
  const sent = images(message);
  const some = rows.filter(able);
  const alike = rows.filter((row) => isDeepStrictEqual(shots(row), sent));
  const [exact] = alike;
  if (exact && exact.text === contents(message)) {
    const sure =
      !sent.length ||
      alike.every(({ lane }) => lane === exact.lane) ||
      some.every((other) => alike.includes(other));
    return { row: exact, sure };
  }
  const row = some[0] ?? rows[0];
  const sure = some.every(
    (other) =>
      isDeepStrictEqual(shots(other), shots(some[0] ?? other)) ||
      (other.lane === row?.lane && !some.some(({ doubt }) => doubt)),
  );
  return { row, sure };
}

// Whether another row leaves open what this one was.
const doubts =
  ({ text, rivals }: Row) =>
  (other: Row) =>
    !!other.doubt && (other.text === text || !!rivals?.includes(other));

// The bundled extension reports this from Pi's context hook: after every
// announcement of the turn, before its request.
const saysAnnounced = (e: Extract<Event, { type: "extension_ui_request" }>) =>
  e.method === "setStatus" &&
  readStatus(e.statusKey, e.statusText)?.kind === "announced";

// Everything that PiQueue reads. A new case in `follow` does not compile until
// it is here, and an entry without a case does not either.
const followed = [
  "agent_start",
  "turn_end",
  "agent_end",
  "compaction_start",
  "compaction_end",
  "agent_settled",
  "message_start",
  "queue_update",
  "extension_ui_request",
  "response",
] as const;
type Followed = Extract<Event, { type: (typeof followed)[number] }>;
const types = new Set<string>(followed);
const follows = (e: Event): e is Followed => types.has(e.type);
// Whether an event can change anything here. The rest need not be kept.
export function matters(e: Event) {
  if (e.type === "extension_ui_request") {
    return saysAnnounced(e);
  }
  if (e.type === "response") {
    return e.command === "prompt" || e.command === "clear_queue";
  }
  return follows(e);
}

// What Pi holds, read from its one ordered stream of events, and which moments
// are safe. Pi takes prompts out of its queue right after turn_end, after
// agent_end and as a run starts, but announces each only later. In that stretch
// a prompt that clear_queue returns may be sent anyway.
//
// Pi's list is not its queue. For every user message, also one that was never
// queued, Pi removes the first equal text from the list. So leaving the list
// only hides a row here. Its own announcement removes it.
export class PiQueue {
  // Steering first, as Pi sends them.
  private rows: Array<Row> = [];
  private certain = true;
  private idle = true;
  // Between agent_end and either the next agent_start or agent_settled.
  private between = false;
  // The first message of a run started from idle was never in the queue.
  private opening = false;
  // Hidden since the last user message, so the next one announces its text: Pi
  // takes that from its list just before it adds any note.
  private leaving?: Row;
  private asked?: Asked;
  // Announced, or an equal one was that is still among the rows.
  private suspects: Array<Row> = [];
  // By ID, until the reply. A command can go out while a returned prompt has
  // no reply yet.
  private readonly sending = new Map<string, Sent>();

  get count() {
    return this.entries.length;
  }
  get entries(): ReadonlyArray<Row> {
    return this.rows.filter((row) => !row.gone);
  }
  // Nothing Pi has taken is still unannounced, and no row still waits for the
  // reply that tells whose picture it has.
  get safe() {
    const open = Array.from(this.sending.values()).some(
      ({ input, fresh }) => input.pictures.length && fresh.length,
    );
    return this.certain && !open;
  }
  get doubt() {
    return this.entries.find((row) => row.doubt)?.doubt;
  }
  get asking() {
    return !!this.asked;
  }

  sent(id: string, input: Queued) {
    this.sending.set(id, { input, fresh: [] });
  }
  ask(id: string) {
    this.asked = { id };
  }
  // Once, and only when every prompt Pi took has been announced.
  collect(): { rows: Array<Left>; sent: number; refused?: string } | undefined {
    const { refused, cleared } = this.asked ?? {};
    if (refused !== undefined) {
      this.asked = undefined;
      return { rows: [], sent: 0, refused };
    }
    if (!cleared?.sure) {
      return;
    }
    this.asked = undefined;
    const { rows, total } = cleared;
    const all = [...this.suspects.splice(0), ...rows];
    return { rows: all.map(left(true)), sent: total - rows.length };
  }
  // The session that gave this reply is gone, and so is what it had queued.
  missed(e: Extract<Event, { type: "response" }>): Array<Left> {
    const { id = "" } = e;
    if (this.asked?.id === id) {
      this.catchUp(this.asked);
      this.asked = undefined;
    }
    const sent = this.sending.get(id);
    this.sending.delete(id);
    return sent && joined(e) ? [doubtful(sent.input)] : [];
  }
  owns(id: string) {
    return this.rows.some((row) => row.sent === id);
  }
  // That queue is gone. Pi had returned some prompts for certain. The model may
  // have seen any other, and an extension's text is not the user's to keep.
  // What has no reply yet may have reached the next session.
  leave(): Array<Left> {
    const { asked } = this;
    const { sure, rows = [] } = asked?.cleared ?? {};
    const lost = [...this.suspects.splice(0), ...this.entries]
      .flatMap((row) => row.input ?? [])
      .map(doubtful);
    const open = asked && !asked.cleared && asked.refused === undefined;
    this.asked = open ? { id: asked.id } : undefined;
    this.leaving = undefined;
    // Pi replies right after the update that lists a prompt. So one without a
    // reply is not among the rows seen here, whatever their text.
    for (const { fresh } of this.sending.values()) {
      fresh.length = 0;
    }
    this.rows = [];
    return [...lost, ...rows.map(left(sure))];
  }

  receive(e: Event) {
    const { asked } = this;
    if (!asked || asked.cleared) {
      this.follow(e);
    } else if (e.type === "response" && e.id === asked.id) {
      this.replied(asked, e);
    } else if (empties(e)) {
      // The one before was not our clear, so a prompt had left the list.
      this.catchUp(asked);
      asked.since = [e];
    } else if (asked.since) {
      asked.since.push(e);
    } else {
      this.follow(e);
    }
  }
  private catchUp(asked: Asked) {
    const { since = [] } = asked;
    asked.since = undefined;
    for (const e of since) {
      this.follow(e);
    }
  }
  private replied(asked: Asked, e: Extract<Event, { type: "response" }>) {
    if (e.success) {
      const { entries: rows, certain } = this;
      asked.cleared = { rows: [...rows], total: rows.length, sure: certain };
      this.rows = [];
      asked.since?.shift();
    } else {
      asked.refused = e.error;
    }
    this.catchUp(asked);
  }
  private follow(e: Event) {
    if (follows(e)) {
      this.apply(e);
    }
  }
  private apply(e: Followed) {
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
        this.status(e);
        break;
      case "response":
        this.acknowledge(e);
        break;
      default:
        e satisfies never;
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
  private status(e: Extract<Event, { type: "extension_ui_request" }>) {
    if (saysAnnounced(e)) {
      this.settle();
    }
  }
  private settle() {
    this.certain = true;
    this.opening = false;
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
      this.leaving = undefined;
    }
  }
  private went(equal: ReadonlyArray<Row>, message: Message) {
    const { row, sure } = tell(equal, message);
    if (row) {
      row.gone = true;
    }
    if (row && (!sure || row.rivals)) {
      this.suspects.push(row);
    }
    for (const other of sure ? [] : equal.filter(able)) {
      other.doubt = twins;
    }
    return row;
  }
  // Pi has taken this one. It may have done so before our clear.
  private announced(message: Message) {
    const cleared = this.asked?.cleared;
    const unsure = cleared && !cleared.sure ? cleared.rows : [];
    const unlisted = this.entries.filter((row) => row.hidden);
    // The one that left the list may only have the same text.
    const known = [...unsure, ...unlisted];
    const like =
      this.leaving ?? find(known, contents(message), images(message));
    const equal = [...known, ...this.entries].filter(
      ({ text }) => text === like?.text,
    );
    const row = this.went(equal, message);
    if (cleared) {
      cleared.rows = cleared.rows.filter((other) => other !== row);
    }
    this.rows = this.rows.filter((other) => !other.gone || !other.hidden);
    const rest = [...(cleared?.rows ?? []), ...this.entries];
    this.suspects = this.suspects.filter((row) => rest.some(doubts(row)));
  }
  // Pi adds at the end of a lane, and removes the first of equal texts. After it
  // opens the same session again, its list starts anew and can be as long.
  private update(e: Update) {
    const before = this.rows;
    const listed = before.filter((row) => !row.hidden);
    const steering = this.lane("steer", e.steering);
    this.rows = [...steering, ...this.lane("followUp", e.followUp)];
    // A prompt that Pi announces next is all that such an update changes.
    const [gone, ...more] = listed.filter((row) => row.hidden);
    if (gone && !more.length && this.rows.length === before.length) {
      this.leaving = gone;
    }
  }
  private lane(lane: Lane, texts: ReadonlyArray<string>) {
    const rows = this.rows.filter((row) => row.lane === lane);
    const listed = rows.filter((row) => !row.hidden);
    const stays = ({ text }: Row, i: number) => text === texts[i];
    while (!listed.every(stays)) {
      const gone = listed.find((row, i) => !stays(row, i));
      const i = listed.findIndex(({ text }) => text === gone?.text);
      for (const row of listed.splice(i, 1)) {
        row.hidden = true;
      }
    }
    const fresh = texts
      .slice(listed.length)
      .map((text): Row => ({ text, lane }));
    for (const sent of this.sending.values()) {
      sent.fresh.push(...fresh);
    }
    return [...rows, ...fresh];
  }
  // Only a new row without a rival is certainly this prompt's. An input hook may
  // have changed its text, and queued an equal one itself.
  private own({ input, fresh }: Sent) {
    const rows = fresh.filter((row) => row.lane === input.lane && !row.sure);
    for (const row of rows) {
      if (rows.length === 1) {
        row.sure = true;
      } else if (input.pictures.length) {
        row.doubt = unowned;
        row.rivals = rows;
      }
    }
  }
  // Pi lists every prompt that it queues. If no row is new, its list started anew
  // and the last text there is this prompt's, not that of an older equal one.
  private anew({ input, fresh }: Sent) {
    const old = this.rows.findLast(
      (row) => row.lane === input.lane && !row.hidden,
    );
    if (!old || fresh.some(({ lane }) => lane === input.lane)) {
      return;
    }
    const row: Row = { text: old.text, lane: old.lane };
    old.hidden = true;
    this.leaving = undefined;
    this.rows = this.rows.toSpliced(this.rows.indexOf(old) + 1, 0, row);
    fresh.push(row);
  }
  // Any other answer than "queued" means that Pi added no row for it.
  private acknowledge(e: Extract<Event, { type: "response" }>) {
    const { id = "" } = e;
    const sent = this.sending.get(id);
    this.sending.delete(id);
    if (sent && joined(e)) {
      this.anew(sent);
      this.own(sent);
      const row = choose(sent, this.sending.values());
      if (row) {
        row.input = sent.input;
        row.sent = id;
      }
    }
  }
}
