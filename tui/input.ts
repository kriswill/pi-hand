import { shellPrefix, shellInk } from "./shell-prompt.ts";

import { getSelectListTheme } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  getKeybindings,
  isKeyRepeat,
  matchesKey,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { TUI, TuiMouseEvent } from "@earendil-works/pi-tui";
import { paint } from "./view.ts";

// Editor padding is symmetric: leave at least half the width for the draft.
export function inlineMarker(width: number, marker: string) {
  return marker.length > 0 && width >= 4 * (marker.length + 3);
}

// Native Windows screens, where Ctrl+Minus zooms the terminal instead of undoing.
const ctrlZ = new WeakSet<TUI>();
export function enableCtrlZ(ui: TUI) {
  ctrlZ.add(ui);
}
// Windows and WSL screens, where undo stops at text pi-hand put in the editor.
const floors = new WeakSet<TUI>();
export function enableUndoFloor(ui: TUI) {
  floors.add(ui);
}
export function isCtrlZ(data: string) {
  return matchesKey(data, "ctrl+z");
}

// These keys change the text only by taking another from ↑ history.
const recalls = (data: string) =>
  getKeybindings().matches(data, "tui.editor.cursorUp") ||
  getKeybindings().matches(data, "tui.editor.cursorDown");

const isPaste = (data: string) =>
  data.includes("\u001b[200~") || data.includes("\u001b[201~");

type PendingReload = () => { reason: string; hint?: string } | undefined;
export function makeEditor(
  ui: TUI,
  hint: () => string,
  pendingReload?: PendingReload,
) {
  return new HandEditor(ui, hint, pendingReload, "prompt");
}
export function makeDialogEditor(ui: TUI, hint: () => string, undoKey = true) {
  return new HandEditor(ui, hint, undefined, "dialog", undoKey);
}
class HandEditor extends Editor {
  constructor(
    ui: TUI,
    private readonly hint: () => string,
    private readonly pendingReload: PendingReload | undefined,
    private readonly mode: "prompt" | "dialog",
    private readonly undoKey = true,
  ) {
    super(
      ui,
      { borderColor: (s) => paint("dim", s), selectList: getSelectListTheme() },
      { paddingX: 2 },
    );
  }
  marker = "";
  private get undoesCtrlZ() {
    return this.undoKey && ctrlZ.has(this.tui);
  }
  private get hasFloor() {
    return this.undoKey && floors.has(this.tui);
  }
  // Only the focused editor gets keys. One press is one undo: a held key could
  // otherwise run on from removing a picture into the text.
  override handleInput(data: string) {
    const { draft } = this;
    const before = this.getExpandedText();
    if (!this.undoesCtrlZ || !isCtrlZ(data)) {
      super.handleInput(data);
    } else if (!isKeyRepeat(data)) {
      super.handleInput("\u001f");
    }
    const after = this.getExpandedText();
    if (
      draft === this.draft &&
      before &&
      (!after || (after !== before && recalls(data)))
    ) {
      this.begin(before);
    }
    this.onInput?.(after !== before && !recalls(data) && !isPaste(data));
  }
  // After each key or click: whether the user typed, or only moved the cursor.
  onInput?: (typed: boolean) => void;
  override handleMouse(event: TuiMouseEvent) {
    const result = super.handleMouse(event);
    this.onInput?.(false);
    return result;
  }
  // Replace the text between `start` and the cursor, and a closing quote after
  // it. setText would lose large pastes.
  replace(start: number, text: string, closing: boolean) {
    const { onChange } = this;
    const { line, col } = this.getCursor();
    this.onChange = undefined;
    try {
      if (closing && this.getLines()[line]?.[col] === '"') {
        super.handleInput("\u001b[3~");
      }
      for (let i = col; i > start && this.getCursor().col > start; i--) {
        super.handleInput("\u007f");
      }
    } finally {
      this.onChange = onChange;
    }
    this.insertTextAtCursor(text);
  }
  private loading?: string;
  override getText() {
    return this.loading ?? super.getText();
  }
  // On Windows and WSL, undo starts at text pi-hand puts here: a returned prompt,
  // a recovered draft or an emptied picker is not the operator's edit. pi-tui
  // records a step only when setText changes the text, so clear undo first, then
  // report the text as already present while it loads. Listeners hear one change.
  override setText(text: string) {
    this.begin(this.getExpandedText());
    if (!this.hasFloor) {
      super.setText(text);
      return;
    }
    const { onChange } = this;
    this.onChange = undefined;
    try {
      super.setText(text);
      const loaded = super.getText();
      super.setText("");
      this.forgetSent();
      this.loading = loaded;
      this.onChange = onChange;
      super.setText(loaded);
    } finally {
      this.loading = undefined;
      this.onChange = onChange;
    }
  }
  // Tab completion is the operator's edit, so it stays undoable.
  complete(text: string) {
    super.setText(text);
  }
  // An empty editor passing to another session starts without old undo steps.
  // Newer text typed during the switch keeps its own.
  forgetSurface() {
    this.forgetSent();
  }
  // Counts drafts: the next one begins when the text is emptied or replaced.
  draft = 0;
  private last = { text: "", draft: 0 };
  private begin(text: string) {
    this.last = { text, draft: this.draft++ };
  }
  // The same draft again, after an Enter that could not send it.
  putBack(text: string) {
    const { last, draft } = this;
    this.setText(text);
    this.draft = last.text.trim() === text.trim() ? last.draft : draft;
  }
  // setText leaves a sent draft in undo, without its pictures. pi-tui forgets
  // undo only on submit, so submit the already empty editor to nobody.
  forgetSent() {
    if (this.getText() || !getKeybindings().matches("\r", "tui.input.submit")) {
      return;
    }
    const submit = this.onSubmit;
    this.onSubmit = undefined;
    try {
      this.handleInput("\r");
    } finally {
      this.onSubmit = submit;
    }
  }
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
