import { shellPrefix, shellInk } from "./shell-prompt.ts";

import { getSelectListTheme } from "@earendil-works/pi-coding-agent";
import { Editor, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { TUI } from "@earendil-works/pi-tui";
import { paint } from "./view.ts";

// Editor padding is symmetric: leave at least half the width for the draft.
export function inlineMarker(width: number, marker: string) {
  return marker.length > 0 && width >= 4 * (marker.length + 3);
}

type PendingReload = () => { reason: string; hint?: string } | undefined;
export function makeEditor(
  ui: TUI,
  hint: () => string,
  pendingReload?: PendingReload,
) {
  return new HandEditor(ui, hint, pendingReload, "prompt");
}
export function makeDialogEditor(ui: TUI, hint: () => string) {
  return new HandEditor(ui, hint, undefined, "dialog");
}
class HandEditor extends Editor {
  constructor(
    ui: TUI,
    private readonly hint: () => string,
    private readonly pendingReload: PendingReload | undefined,
    private readonly mode: "prompt" | "dialog",
  ) {
    super(
      ui,
      { borderColor: (s) => paint("dim", s), selectList: getSelectListTheme() },
      { paddingX: 2 },
    );
  }
  marker = "";
  get shellMode() {
    return this.mode === "prompt"
      ? shellPrefix(this.getExpandedText())
      : undefined;
  }
  private firstVisible = true;
  protected override renderTopBorder(width: number, hidden: number) {
    this.firstVisible = hidden === 0;
    const pending = this.pendingReload?.();
    if (pending) {
      const { reason, hint } = pending;
      // Leave room for Pi's scroll count on a multiline draft.
      const reserve = hidden ? visibleWidth(`─ ↑ ${hidden} more ─`) : 2;
      for (const text of [
        `${reason} · reload pending ${hint ? "· " + hint : "until idle"}`,
        `${reason} · reload pending`,
        "reload pending",
        "reload",
        "↻",
      ]) {
        const left = width - visibleWidth(text) - 4;
        if (left >= reserve) {
          return (
            super.renderTopBorder(left, hidden) +
            paint("accent", ` ${text} `) +
            this.borderColor("──")
          );
        }
      }
    }
    return super.renderTopBorder(width, hidden);
  }

  override render(width: number) {
    const shell = this.shellMode;
    this.borderColor = shell ? shellInk : (s) => paint("dim", s);
    if (shell) {
      this.setPaddingX(0);
      const rows = super.render(width);
      if (this.firstVisible && rows[1]) {
        rows[1] = rows[1].replace(
          /^(\s*)(!!?)/,
          (_, space: string, bangs: string) => space + shellInk(bangs),
        );
      }
      return rows;
    }
    const label = inlineMarker(width, this.marker) ? this.marker + " " : "";
    this.setPaddingX(2 + label.length);
    const rows = super.render(width);
    if (width >= 8 && rows[1]?.startsWith("  ")) {
      const line = rows[1].slice(2 + label.length);
      rows[1] =
        paint("accent", "› " + label) +
        (this.getText()
          ? line
          : line.trimEnd() +
            paint(
              "muted",
              truncateToWidth(this.hint(), width - 4 - 2 * label.length),
            ));
    }
    return rows;
  }
}

export { attachment, imageBytes, maxImageBytes } from "../src/local-image.ts";
