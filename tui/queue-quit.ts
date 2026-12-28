import {
  decodePrintableKey,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import type { OverlayHandle } from "@earendil-works/pi-tui";
import type { Client } from "./client.ts";
import type { Drafts } from "./drafts.ts";
import { paint } from "./view.ts";
import type { WaitingQueue } from "./waiting.ts";

// Shown until F6, so keys meant for the closed list reach nothing else.
export function interruptedNotice(ui: Client["ui"]) {
  const text = " F6 return · Queue interrupted";
  return ui.showOverlay(
    {
      invalidate() {},
      render: (width) => [paint("accent", truncateToWidth(text, width))],
    },
    { width: "100%", anchor: "top-center", nonCapturing: true },
  );
}

// Local only: never use an extension dialog, the prompt editor or RPC for consent.
export class QueueQuit {
  private readonly overlay: OverlayHandle;
  private readonly snapshot: ReadonlyArray<unknown>;
  private typed = "";
  private shown = "";
  constructor(
    private readonly client: Client,
    private readonly drafts: Drafts,
    private readonly owner: WaitingQueue,
  ) {
    this.snapshot = this.state();
    this.overlay = client.ui.showOverlay(
      { invalidate() {}, render: (w) => this.render(w) },
      { width: "100%", anchor: "top-center", nonCapturing: true },
    );
  }
  private state() {
    const { session, run, editor } = this.client;
    return [
      session.state?.sessionId,
      session.state?.sessionFile,
      session.switching,
      session.trustedSession,
      session.ready,
      session.shell.running,
      run.busy,
      this.drafts.pending,
      this.drafts.pictures.current,
      editor.getText(),
      this.owner.available,
      this.owner.version,
      this.owner.status,
    ];
  }
  current() {
    return (
      !this.client.dialog.active &&
      !this.client.session.closing &&
      this.state().every((value, i) => value === this.snapshot[i])
    );
  }
  hide() {
    this.overlay.hide();
  }
  private geometry() {
    const { columns, rows } = this.client.terminal;
    return `${columns}:${rows}`;
  }
  private render(width: number) {
    const lines = [
      "Queue unavailable",
      "Quit and lose unsent work?",
      `Type discard + Enter: ${this.typed}`,
      "Esc cancels",
    ];
    if (width < 30 || this.client.terminal.rows < lines.length) {
      this.shown = "";
      return [truncateToWidth("Esc cancels · enlarge to quit", width)];
    }
    this.shown = this.geometry();
    return lines;
  }
  input(data: string) {
    if (!this.current()) {
      return "changed";
    }
    if (isKeyRelease(data) || isKeyRepeat(data)) {
      return;
    }
    if (matchesKey(data, "escape")) {
      return "cancel";
    }
    if (this.shown !== this.geometry()) {
      this.typed = "";
      return;
    }
    if (matchesKey(data, "enter") && this.typed === "discard") {
      return "discard";
    }
    const letter = decodePrintableKey(data) ?? data;
    this.typed =
      letter.length === 1 && "discard".startsWith(this.typed + letter)
        ? this.typed + letter
        : "";
    this.client.redraw();
    return;
  }
}
