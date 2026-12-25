import { readStatus } from "../src/client-channel.ts";
import type { Client } from "./client.ts";
import { PiQueue } from "./pi-queue.ts";
import type { Queued } from "./pi-queue.ts";
import type { Event } from "./rpc.ts";
import type { WaitingItem, WaitingQueue } from "./waiting.ts";

type Host = {
  // The session and connection can take a prompt now.
  ready: () => boolean;
  // Show what Pi returned. The rest of the message says what it had sent.
  open: (sent: number) => void;
  notice: (text: string) => void;
};
const runsCommand = (row: { text: string; foreign?: boolean }) =>
  !!row.foreign && row.text.startsWith("/");
const command = "An extension queued a prompt that starts with /";

// Prompts wait in Pi. When the user asks, take them all back with clear_queue,
// and later return what is left, one at a time and in order.
export class QueueHandoff {
  readonly pi = new PiQueue();
  // Asked for by the user, but not of Pi yet.
  private wanted = false;
  // Escape after asking Pi: everything goes straight back.
  private abandoned = false;
  // Stopped while Pi's reply was on its way.
  private halted = false;
  private returning?: { id: string; item: WaitingItem; refused?: string };
  private retried?: WaitingItem;
  private refusal = "";
  constructor(
    private readonly client: Client,
    private readonly owner: WaitingQueue,
    private readonly host: Host,
  ) {}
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
    return this.client.run.compacting ? "Pi is compacting" : this.refusal;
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
  }
  stop() {
    this.halted ||= this.pi.asking;
  }
  // What was taken from one session may not go to another, and a prompt without
  // a reply may have been sent already.
  follow() {
    const { owner, client, pi } = this;
    const id = client.session.state?.sessionId;
    if (!id || id === owner.sessionId) {
      return;
    }
    // Before the first session there was nothing to leave behind.
    if (owner.sessionId) {
      if (this.returning) {
        client.chat.note(
          "Pi may already have accepted a queued prompt. Check the original session before resending.",
          true,
        );
      }
      const taken = pi.surrender();
      if (taken.length) {
        owner.load(taken, false);
      }
      this.wanted = this.abandoned = this.halted = false;
      this.returning = undefined;
      pi.forget();
    }
    if (owner.count) {
      owner.revoke();
    } else {
      owner.adopt(id);
    }
  }
  // Held prompts say so. The rest will go, or already wait in Pi.
  label(free: boolean) {
    const { owner, reason, total } = this;
    if (owner.count && (owner.paused || reason)) {
      return ` [${owner.count} queued here] · held · ${owner.paused ? "Recover" : reason}`;
    }
    const hint = free ? " ↑ review" : "";
    return total ? ` [${total} queued]${hint}` : "";
  }
  // Deliberately opening or closing the list, or sending more, tries again.
  retry() {
    this.refusal = "";
    this.retried = undefined;
  }
  sent(id: string, input: Queued) {
    this.pi.sent(id, input);
  }

  receive(e: Event) {
    this.pi.receive(e);
    if (e.type === "agent_start") {
      this.owner.resume();
    } else if (e.type === "compaction_end") {
      this.retry();
    } else if (e.type === "response" && e.id === this.returning?.id) {
      this.returned(e.success ? undefined : e.error);
    } else if (
      this.returning &&
      e.type === "extension_ui_request" &&
      e.method === "setStatus" &&
      readStatus(e.statusKey, e.statusText)?.kind === "unsent"
    ) {
      // The profile stopped it before any request, yet Pi reports success.
      this.returning.refused = "stopped before it was sent";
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

  // Runs after every event and after the list closes.
  advance() {
    this.collect();
    if (this.wanted) {
      this.ask();
    } else if (!this.pi.asking) {
      this.giveBack();
    }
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
    if (!this.pi.safe) {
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
    const { abandoned, halted } = this;
    this.abandoned = this.halted = false;
    if (taken.refused !== undefined) {
      this.host.notice(`Queue unchanged · ${taken.refused}`);
      return;
    }
    this.owner.load(taken.rows, this.client.run.busy);
    if (halted) {
      this.owner.stop();
    }
    if (!this.owner.count) {
      this.host.notice("Nothing left to review · already sent");
    } else if (!abandoned) {
      this.host.open(taken.sent);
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
