import { interruptedNotice, QueueQuit } from "./queue-quit.ts";
import {
  getKeybindings,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
} from "@earendil-works/pi-tui";
import type { OverlayHandle } from "@earendil-works/pi-tui";
import type { Client } from "./client.ts";
import type { Drafts } from "./drafts.ts";
import { clickHint, queueBadge, shown, stops, unsent } from "./queue-badge.ts";
import { QueuePanel } from "./queue-panel.ts";
import { QueueReady } from "./queue-ready.ts";
import { pressed } from "./queue-layout.ts";
import type { Room } from "./queue-layout.ts";
import { QueueHandoff } from "./queue-handoff.ts";
import type { Event } from "./rpc.ts";
import type { WaitingQueue, Lane } from "./waiting.ts";

export class QueueControls {
  private panel?: QueuePanel;
  // Closed from one line with its edits. Its open transaction holds the queue.
  private kept?: QueuePanel;
  // Set by the screen that places the badge above the prompt.
  room = (_width: number): Room => ({ height: 0, below: 0 });
  private recovered?: Lane;
  private holdUp = false;
  // Up asked for the queue and may still be down. It must not also reach the
  // history, or a prompt already sent.
  private upDown = false;
  private fence = false;
  // The Escape used here may still be down. Older terminals never report its
  // release, so only that release or another key ends it, never a delay.
  private escapeDown = false;
  // For a question that arrives meanwhile and offers Escape as its own key.
  get escapeNote() {
    return this.escapeDown ? "Esc ignored until another key" : undefined;
  }
  private returning?: OverlayHandle;
  private interrupted?: { id: number; text: string };
  // The texts of a list that a question closed. The prompts here keep the old
  // ones, but drafts of a session that is left get these.
  private saved?: ReadonlyMap<number, string>;
  readonly handoff: QueueHandoff;
  private readonly now: QueueReady;
  // Prompts that only this client has. What Pi still holds is not at risk.
  get pending() {
    return !!(
      this.owner.count ||
      this.handoff.moving ||
      this.interrupted ||
      this.returning
    );
  }
  private quit?: QueueQuit;
  get open() {
    return !!this.panel;
  }
  // Escape closes the list, then stays inert until another key is pressed.
  get holdsEscape() {
    return this.open || this.fenced || this.handoff.waiting;
  }
  // Only Escape stops a job on Windows, so there a new press of it is enough.
  private get fenced() {
    return this.fence && (!this.windows || this.escapeDown);
  }
  blockExit() {
    if (!this.pending || this.client.session.closing) {
      return false;
    }
    if (
      this.returning ||
      this.panel ||
      this.quit ||
      this.client.dialog.active
    ) {
      return true;
    }
    if (this.now.reachable) {
      this.client.chat.note(
        "Open queued here · remove or withdraw waiting prompts first",
      );
    } else {
      this.quit = new QueueQuit(this.client, this.drafts, this.owner);
    }
    return true;
  }
  // Runs before every input listener, including for releases.
  private followHeld(data: string) {
    const escape = matchesKey(data, "escape");
    const over = isKeyRelease(data) ? escape : !escape && pressed(data);
    if (over && this.escapeDown) {
      this.escapeDown = false;
      this.client.redraw();
    }
    const up = matchesKey(data, "up");
    if (isKeyRelease(data) ? up : !up && pressed(data)) {
      this.upDown = false;
    }
  }
  private guard = (data: string) => {
    this.followHeld(data);
    if (this.quit) {
      this.escapeDown ||= matchesKey(data, "escape") && !isKeyRelease(data);
      this.quitKey(data);
      return true;
    }
    this.check();
    // Search would take the keyboard and close the list with its unsaved edits.
    if (this.panel && getKeybindings().matches(data, "tui.altScreen.search")) {
      this.panel.explain("Close the queue to search");
      this.client.redraw();
      return true;
    }
    if (!this.returning) {
      return false;
    }
    if (matchesKey(data, "f6") && !isKeyRelease(data) && !isKeyRepeat(data)) {
      this.returning.hide();
      this.returning = undefined;
      this.client.redraw();
    }
    return true;
  };
  private quitKey(data: string) {
    const decision = this.quit?.input(data);
    if (!decision) {
      return;
    }
    this.quit?.hide();
    this.quit = undefined;
    this.fence = true;
    if (decision === "discard") {
      this.shutdown();
    } else if (decision === "changed" && !this.client.session.closing) {
      this.protect();
    }
    this.client.redraw();
  }
  private protect() {
    this.returning = interruptedNotice(this.client.ui);
  }
  private notice = "";
  private raw?: string;
  // pi-tui trims submitted values. Restore only a matching literal from
  // this keypress, never a previous draft or an editor command.
  submitted(text: string) {
    const raw = this.raw;
    this.raw = undefined;
    return raw && raw.trim() === text && text && !/^[!/]/u.test(text)
      ? raw
      : text;
  }
  stop() {
    if (this.now.valid) {
      this.handoff.stop();
    }
  }
  constructor(
    private readonly client: Client,
    private readonly drafts: Drafts,
    readonly owner: WaitingQueue,
    private readonly shutdown: () => void,
    private readonly windows = process.platform === "win32",
  ) {
    this.now = new QueueReady(client, drafts, owner, windows);
    this.handoff = new QueueHandoff(client, owner, {
      windows,
      leave: () => this.left(),
      park: (session, rows) => drafts.park(session, rows),
      doubt: (row) => drafts.restore(row),
      claim: (id) => drafts.claim(id),
      ready: () => this.now.reachable,
      open: (sent) => this.returned(sent),
      notice: (text) => {
        this.notice = ` ${text}`;
      },
    });
    client.ui.inputGuard = this.guard;
    client.session.queue = this;
  }
  // No awaits between eligibility, withdrawal and installation into an empty editor.
  private up(data: string) {
    const { editor } = this.client;
    if (
      !matchesKey(data, "up") ||
      !getKeybindings().matches(data, "tui.editor.cursorUp") ||
      !this.now.available
    ) {
      return false;
    }
    if (this.upDown) {
      return true;
    }
    const { line, col } = editor.getCursor();
    if (this.holdUp && line === 0 && col === 0) {
      return true;
    }
    if (this.now.drafted || !this.handoff.total) {
      return false;
    }
    if (!isKeyRepeat(data)) {
      this.upDown = true;
      this.review();
    }
    return true;
  }
  // A list that was open already has everything. Otherwise some may be in Pi
  // or on the way there, and must come back first.
  private get here() {
    const { handoff, owner, kept, interrupted } = this;
    const elsewhere = handoff.moving || handoff.pi.count > 0;
    return owner.count > 0 && !!(kept || interrupted || !elsewhere);
  }
  // Opened while Pi is idle, the prompts wait for the user's next one.
  private rest() {
    if (!this.client.run.working) {
      this.handoff.stop();
    }
  }
  private review() {
    const { handoff } = this;
    this.rest();
    if (this.here) {
      this.recall();
    } else {
      this.notice = "";
      this.composer = this.now.composer;
      handoff.request();
    }
    this.client.redraw();
  }
  private clicked() {
    if (!this.now.available) {
      return;
    }
    if (this.here) {
      this.rest();
      this.show();
    } else {
      this.review();
    }
  }
  // The composer when the user asked. The list takes the keyboard, so it must
  // not open under someone who has started to write.
  private composer?: QueueReady["composer"];
  private get writing() {
    const { composer, now } = this;
    const { text, pictures } = now.composer;
    return text !== composer?.text || pictures !== composer.pictures;
  }
  // Pi returned its queue and nothing it lists is still on its way.
  private returned(sent: number) {
    const already = sent ? `${sent} already sent to the model` : "";
    if (!this.now.available || this.writing) {
      this.notice = " Queue unchanged · open it again when ready";
      return;
    }
    if (this.now.drafted) {
      this.show();
    } else {
      this.recall();
    }
    if (this.panel && already) {
      this.panel.explain(already);
    } else {
      this.notice = already && ` ${already}`;
    }
    this.client.redraw();
  }
  private recall() {
    const { editor } = this.client;
    const item = this.interrupted ? undefined : this.owner.withdraw();
    if (!item) {
      this.show();
      return;
    }
    this.saved = undefined;
    editor.setText(item.text);
    this.drafts.pictures.show(item.pictures);
    this.holdUp = true;
    this.recovered = item.lane;
    this.handoff.advance();
    this.client.redraw();
  }
  changed() {
    this.holdUp = false;
    if (!this.client.editor.getText()) {
      this.recovered = undefined;
    }
    this.notice = "";
  }
  // Enter would not give the prompt back.
  get takes() {
    const { handoff, now } = this;
    return now.reachable && (!handoff.queues || handoff.accepts);
  }
  // Pi's queue takes every prompt, except while earlier ones wait here.
  enqueue(text: string, followUp: boolean, message?: string) {
    const { handoff } = this;
    if (!this.now.valid || !handoff.queues) {
      return false;
    }
    handoff.retry();
    const { pictures } = this.drafts;
    const refused = handoff.accept({
      lane: followUp ? "followUp" : "steer",
      text,
      message,
      pictures: message === undefined ? pictures.current : [],
    });
    if (!refused) {
      if (message === undefined) {
        pictures.show();
      }
      if (followUp) {
        this.client.editor.forgetSent();
      }
    } else {
      this.client.editor.setText(text);
      this.notice = ` Not queued · ${refused}`;
    }
    handoff.advance();
    return true;
  }
  private begin() {
    const edit = this.owner.begin();
    return (
      edit &&
      new QueuePanel(this.client.ui, this.owner, edit, {
        valid: this.live,
        done: () => this.close(true),
        keep: this.keep,
        stop: this.explicitStop,
        room: (width) => this.room(width),
      })
    );
  }
  private show() {
    if (!this.now.available) {
      return;
    }
    const panel = this.kept ?? this.begin();
    if (!panel) {
      return;
    }
    this.kept?.reopen();
    this.kept = this.saved = undefined;
    this.notice = "";
    if (this.interrupted) {
      panel.restore(this.interrupted);
      this.interrupted = undefined;
    }
    this.panel = panel;
    this.client.ui.setFocus(panel);
    // Draw now. Until then a second click would still reach the live prompt
    // from the previous frame, taking the keyboard and closing the list.
    this.client.ui.renderNow();
  }
  private live = () =>
    this.now.valid && !this.client.dialog.active && !!this.panel?.focused;
  private close(apply = false) {
    const panel = this.panel;
    if (!panel) {
      return;
    }
    if (apply && this.live()) {
      if (!panel.edit.commit()) {
        this.notice = "Queue changed · not saved";
      }
    } else {
      this.interrupted = panel.interrupted();
      this.saved = panel.texts;
      panel.edit.abandon();
      this.notice = this.interrupted
        ? `Originals held · other edits lost${clickHint}recover typing`
        : "Queue held · staged edits discarded";
    }
    this.leave();
    this.handoff.retry();
    this.handoff.advance();
  }
  private keep = () => {
    if (this.live()) {
      this.kept = this.panel;
      const what = this.panel?.edited ? "Edit kept" : "Queue held";
      this.notice = `${what}${clickHint}open`;
      this.leave();
    }
  };
  private leave() {
    this.panel = undefined;
    // A dialog returns to the prompt itself. Nothing else may come back to a
    // closed panel, even if it was opened while the panel had the keyboard.
    if (!this.client.dialog.active) {
      this.client.ui.setFocus(this.client.editor);
    }
    this.fence = true;
    this.client.redraw();
  }
  // Before anything else sees the event. Its order carries the meaning.
  receive(e: Event) {
    this.handoff.receive(e);
  }
  // The panel's rows go to the drafts of the session they came from.
  private left() {
    const texts = (this.panel ?? this.kept)?.texts ?? this.saved;
    this.kept = this.interrupted = this.recovered = this.saved = undefined;
    if (this.panel) {
      this.leave();
      this.protect();
    }
    return texts;
  }
  observe(aborted: boolean | undefined) {
    this.handoff.follow();
    if (aborted) {
      this.handoff.stop();
    } else if (aborted === false) {
      this.owner.finish();
    }
    this.check();
    this.handoff.advance();
  }
  check() {
    if (this.quit && !this.quit.current()) {
      this.quitKey("");
    }
    if (this.panel && !this.live()) {
      this.close();
      this.protect();
    }
  }
  handle(data: string) {
    return !isKeyRelease(data) && (this.guard(data) || this.route(data));
  }
  private route(data: string) {
    const escape = matchesKey(data, "escape");
    if (this.panel) {
      this.escapeDown ||= escape;
      return this.panelKey(data);
    }
    if (escape && this.handoff.waiting && !this.client.dialog.active) {
      this.handoff.cancel();
      this.fence = this.escapeDown = true;
      this.client.redraw();
      return true;
    }
    if (escape) {
      return this.escape(data);
    }
    if (pressed(data)) {
      this.fence = false;
    }
    return this.promptKey(data);
  }
  // One physical Escape acts on one surface. After the queue has used it, or
  // while prompts wait here, a question or the running job needs a new press.
  private escape(data: string) {
    const { dialog, redraw } = this.client;
    if (dialog.active) {
      const ours = this.fence || this.pending;
      if (this.escapeDown || (ours && isKeyRepeat(data))) {
        return true;
      }
      this.fence = this.escapeDown = ours;
      return false;
    }
    if (!this.fenced) {
      return false;
    }
    this.escapeDown = true;
    if (this.now.working) {
      this.notice = stops(this.windows, this.kept);
      redraw();
    }
    return true;
  }
  private promptKey(data: string) {
    this.raw =
      this.handoff.holding && this.now.valid && matchesKey(data, "enter")
        ? this.client.editor.getExpandedText()
        : undefined;
    return this.up(data);
  }
  private explicitStop = () => {
    if (!this.live() || this.owner.blocked) {
      return;
    }
    this.handoff.stop();
    if (this.client.run.working) {
      this.client.session.compaction.abort(this.client);
    }
  };
  private panelKey(data: string) {
    if (!this.live()) {
      this.check();
      return true;
    }
    if (matchesKey(data, "ctrl+c")) {
      if (!isKeyRepeat(data) && this.client.run.working) {
        this.handoff.stop();
        this.client.session.compaction.abort(this.client);
      }
    } else if (
      !isKeyRepeat(data) ||
      (!matchesKey(data, "escape") && !matchesKey(data, "enter"))
    ) {
      this.panel?.key(data);
    }
    this.client.redraw();
    return true;
  }
  private text() {
    const { handoff, recovered, client, now } = this;
    if (!now.valid) {
      return;
    }
    return {
      count: handoff.label(now.open && !now.drafted, now.open),
      notice: handoff.waiting
        ? handoff.awaited
        : shown(this.notice, now.open, this.fenced && now.working) ||
          unsent(recovered, client.menu.followUpKey),
    };
  }
  readonly badge = queueBadge({
    panel: () => this.panel,
    room: (width) => this.room(width),
    text: () => this.text(),
    click: () => this.clicked(),
  });
}
