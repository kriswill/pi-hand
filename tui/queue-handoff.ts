import { readStatus } from "../src/client-channel.ts";
import type { Client } from "./client.ts";
import { PiQueue } from "./pi-queue.ts";
import { QueueHold } from "./queue-hold.ts";
import type { Left, Queued } from "./pi-queue.ts";
import type { Event } from "./rpc.ts";
import type { WaitingItem, WaitingQueue } from "./waiting.ts";

type Host = {
  // The session and connection can take a prompt now.
  ready: () => boolean;
  // Show what Pi returned. The rest of the message says what it had sent.
  open: (sent: number) => void;
  notice: (text: string) => void;
  // The model has had some of these, and nothing tells which.
  doubt: (left: Left) => void;
  // The session changed. Close the list and return what was being typed in it.
  leave: () => { id: number; text: string } | undefined;
  // First one first.
  park: (session: string, left: ReadonlyArray<Left>) => void;
};
const runsCommand = (row: { text: string; foreign?: boolean }) =>
  !!row.foreign && row.text.startsWith("/");
const unheld = "pi-hand could not pause context changes";
const restarting = "waiting for pi-hand's extension in Pi";
const unsure = "Some may have been sent · review before resending";
const command = "An extension queued a prompt that starts with /";

// Prompts wait in Pi. When the user asks, take them all back with clear_queue,
// and later return what is left, one at a time and in order.
export class QueueHandoff {
  readonly pi = new PiQueue();
  // Asked for by the user, but not of Pi yet.
  private wanted = false;
  // Escape after asking Pi: everything goes straight back.
  private abandoned = false;
  // After a Stop, or once reviewed while Pi is idle, nothing goes back until a
  // prompt of the user's own starts a run.
  private halted = false;
  // The run being stopped has not ended yet.
  private aborting = false;
  // The last prompt the user sent, and whether Pi has begun a run with it.
  private own?: string;
  private began = false;
  private returning?: { id: string; item: WaitingItem; refused?: string };
  private retried?: WaitingItem;
  private refusal = "";
  // What the next session's queue did before the client knew that session.
  private ahead?: { readonly session: string; readonly events: Array<Event> };
  readonly hold: QueueHold;
  constructor(
    private readonly client: Client,
    private readonly owner: WaitingQueue,
    private readonly host: Host,
  ) {
    this.hold = new QueueHold(client);
  }
  get waiting() {
    return this.wanted || this.pi.asking;
  }
  // On the way out of Pi or back into it.
  get moving() {
    return this.pi.asking || !!this.returning;
  }
  // Some prompts are not in Pi, so a new one must go behind them.
  get holding() {
    return this.moving || this.owner.count > 0;
  }
  get total() {
    return this.owner.count + this.pi.count + (this.returning ? 1 : 0);
  }
  get reason() {
    if (!this.owner.count || this.returning) {
      return "";
    }
    if (this.hold.ended) {
      return restarting;
    }
    if (this.client.run.compacting) {
      return "Pi is compacting";
    }
    const { model } = this.client.session.state ?? {};
    return this.owner.first?.pictures.length &&
      model &&
      !model.input.includes("image")
      ? "this model takes no images"
      : this.refusal;
  }

  // A new prompt goes behind these, or nowhere while Pi is stopping: Pi would
  // put it behind those that a Stop leaves in its queue. After that it leads.
  get queues() {
    const early = this.aborting && this.pi.count > 0;
    const here = this.holding || early;
    return here && (this.aborting || !this.owner.blocked);
  }

  request() {
    if (this.pi.asking) {
      this.abandoned = false;
      return;
    }
    if (
      this.pi.entries.some((row) =>
        runsCommand({ ...row, foreign: !row.input }),
      )
    ) {
      this.host.notice(`${command} · returning it would run it`);
      return;
    }
    this.wanted = true;
    this.advance();
  }
  cancel() {
    this.wanted = false;
    this.abandoned = this.pi.asking;
    this.host.notice("Queue unchanged");
    this.tell();
  }
  stop() {
    this.halted = true;
    this.aborting = this.client.run.busy;
    this.owner.stop();
  }
  private release() {
    this.halted = this.began = false;
    this.owner.resume();
    this.retry();
  }
  // What waited in one session may not go to another, and a prompt without a
  // reply may have been sent already. The user decides, from that session's
  // drafts.
  follow() {
    const { owner, client, pi, returning } = this;
    const id = client.session.state?.sessionId;
    const from = owner.sessionId;
    if (!id || id === from) {
      return;
    }
    // Before the first session there was nothing to leave behind.
    if (!from) {
      owner.leave(id);
      this.arrive(id);
      return;
    }
    const typed = this.host.leave();
    const left = [
      ...pi.leave(),
      ...(returning ? [{ ...returning.item, uncertain: true }] : []),
      ...owner
        .leave(id)
        .map((row) =>
          row.id === typed?.id ? { ...row, text: typed.text } : row,
        ),
    ];
    this.wanted = this.abandoned = this.aborting = false;
    this.returning = this.own = undefined;
    this.release();
    this.arrive(id);
    if (left.length) {
      this.host.park(from, left);
    }
  }
  private arrive(id: string) {
    const { ahead } = this;
    this.ahead = undefined;
    for (const e of ahead?.session === id ? ahead.events : []) {
      this.pi.receive(e);
    }
  }
  // Pi is in another session already. The extension there says so before
  // anything can run, and the client may ask Pi more than once to verify it.
  private get elsewhere() {
    const { session } = this.hold;
    return session === this.owner.sessionId ? undefined : session;
  }
  // Say what the prompts wait for: the user, a reason, or only their turn.
  label(free: boolean) {
    const { owner, reason, total } = this;
    const { count } = owner;
    if (count && owner.editing) {
      return ` [${count} queued here] · held · Recover`;
    }
    if (count ? owner.blocked && !this.hold.ended : this.stranded) {
      // Some may be back in Pi already.
      const queued =
        total > count ? `[${total} queued]` : `[${count} queued here]`;
      return ` ${queued} · wait for your next prompt${free ? " · ↑ review" : ""}`;
    }
    if (reason) {
      return ` [${count} queued here] · held · ${reason}`;
    }
    return total ? ` [${total} queued]${free ? " ↑ review" : ""}` : "";
  }
  // Pi keeps its queue after a Stop, and sends it along with the next prompt.
  private get stranded() {
    return this.pi.count > 0 && !this.client.run.busy && !this.moving;
  }
  // Deliberately opening or closing the list, or sending more, tries again.
  retry() {
    this.refusal = "";
    this.retried = undefined;
  }
  sent(id: string, input: Queued) {
    this.own = id;
    this.pi.sent(id, input);
  }

  receive(e: Event) {
    // Replies still belong to what this client sent. Nothing here needs deltas.
    const session = this.elsewhere;
    if (this.ahead?.session !== session) {
      this.ahead = session ? { session, events: [] } : undefined;
    }
    if (e.type === "response" || !this.ahead) {
      this.pi.receive(e);
    } else if (e.type !== "message_update") {
      this.ahead.events.push(e);
    }
    this.track(e);
  }
  private track(e: Event) {
    switch (e.type) {
      case "agent_start":
        if (this.began || !this.halted) {
          this.release();
        }
        break;
      case "agent_settled":
        this.aborting = this.began = false;
        break;
      case "compaction_end":
        this.retry();
        break;
      case "response":
        this.answered(e);
        break;
      case "extension_ui_request":
        // The profile stopped it before any request, yet Pi reports success.
        if (
          this.returning &&
          e.method === "setStatus" &&
          readStatus(e.statusKey, e.statusText)?.kind === "unsent"
        ) {
          this.returning.refused = "stopped before it was sent";
        }
        break;
      default:
        break;
    }
  }
  // What a Stop left here follows the user's next prompt, never leads it.
  private answered(e: Extract<Event, { type: "response" }>) {
    if (e.id && e.id === this.returning?.id) {
      this.returned(e.success ? undefined : e.error);
      return;
    }
    if (!e.id || e.id !== this.own) {
      return;
    }
    this.own = undefined;
    const how =
      e.success && e.command === "prompt" ? e.data.disposition : undefined;
    this.began = how === "started";
    // It joined a run that an extension had started.
    if (how === "queued" && !this.aborting) {
      this.release();
    }
  }
  private returned(error?: string) {
    const { returning } = this;
    this.returning = undefined;
    const refused = error ?? returning?.refused;
    if (!returning || refused === undefined) {
      this.retried = undefined;
      return;
    }
    const { item } = returning;
    this.owner.putBack(item);
    // Its compaction may have ended before the refusal arrived.
    if (/compaction/iu.test(refused) && this.retried !== item) {
      this.retried = item;
    } else {
      this.refusal = refused;
    }
  }

  // Runs after the list closes and after most events. `Events` returns early for
  // some, such as a stale reply, so the next event has to do.
  advance() {
    this.collect();
    if (this.wanted) {
      this.ask();
    } else if (!this.pi.asking) {
      this.giveBack();
    }
    this.tell();
  }
  // From before Pi's queue is emptied until nothing is held or on its way.
  private tell() {
    this.hold.tell(this.wanted || this.holding);
  }
  // After a Stop, only the user's next prompt lets the doubtful ones out.
  private leaveIt(why: string) {
    this.wanted = false;
    this.host.notice(
      this.halted && this.pi.doubt
        ? `${why} · sent after your next prompt`
        : `Queue unchanged · ${why}`,
    );
  }
  private ask() {
    if (this.returning || !this.host.ready()) {
      return;
    }
    if (!this.pi.count) {
      this.wanted = false;
      if (this.owner.count) {
        this.host.open(0);
      } else {
        this.host.notice("Nothing left to review · already sent");
      }
      return;
    }
    const why = this.pi.doubt ?? (this.hold.session ? undefined : unheld);
    if (why) {
      this.leaveIt(why);
      return;
    }
    if (this.hold.blocks || !this.pi.safe) {
      return;
    }
    this.wanted = false;
    const id = this.client.api.send({ type: "clear_queue" });
    if (id) {
      this.pi.ask(id);
    }
  }
  private collect() {
    const taken = this.pi.collect();
    if (!taken) {
      return;
    }
    const { abandoned } = this;
    this.abandoned = false;
    if (taken.refused !== undefined) {
      this.host.notice(`Queue unchanged · ${taken.refused}`);
      return;
    }
    const unclear = taken.rows.filter((row) => row.uncertain);
    unclear.forEach(this.host.doubt);
    const rows = taken.rows.filter((row) => !row.uncertain);
    this.owner.load(rows, this.client.run.busy);
    if (this.halted) {
      this.owner.stop();
    }
    if (!this.owner.count) {
      this.host.notice("Nothing left to review · already sent");
    } else if (!abandoned) {
      this.host.open(taken.sent);
    }
    if (unclear.length) {
      this.host.notice(unsure);
    }
  }
  private giveBack() {
    const { owner, client } = this;
    const item = owner.first;
    if (
      !item ||
      this.returning ||
      owner.paused ||
      this.reason ||
      this.hold.blocks ||
      !this.host.ready()
    ) {
      return;
    }
    if (runsCommand(item)) {
      this.refusal = "starts with / and would run as a command";
      return;
    }
    const id = client.api.send({
      type: "prompt",
      message: item.message ?? item.text,
      images: item.pictures.length
        ? item.pictures.map(({ picture }) => picture)
        : undefined,
      streamingBehavior: item.lane,
    });
    // No ID means nothing was written, so it is still ours.
    if (id) {
      owner.take();
      this.returning = { id, item };
      this.pi.sent(id, item);
    }
  }
}
