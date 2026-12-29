import type { QueueControls } from "./queue-controls.ts";
import { present } from "../src/values.ts";
import type { Client, Controls } from "./client.ts";
import { isKeyRelease, isKeyRepeat, matchesKey } from "@earendil-works/pi-tui";
import { windowsPaste } from "./paste.ts";
import { pressed } from "./queue-layout.ts";
import { isCtrlQ, sendFollowUp } from "./follow-up.ts";
import { enableCtrlZ, enableUndoFloor, isCtrlZ } from "./input.ts";

export class Keys {
  constructor(
    private readonly client: Client,
    private readonly controls: Omit<Controls, "stats">,
    private readonly submit: (text: string, followUp?: boolean) => void,
    private readonly windows = process.platform === "win32",
    private readonly queue?: QueueControls,
    private readonly openContext: () => void = () => {},
  ) {}
  private readonly pairedPaste = windowsPaste();
  bind() {
    const { drafts, models } = this.controls;
    const { ui, editor, menu } = this.client;
    if (this.windows) {
      enableCtrlZ(ui);
      // Ahead of every other reader of the key, on every surface.
      const { inputGuard } = ui;
      ui.inputGuard = (data) => this.copy(data) || !!inputGuard?.(data);
    }
    // Windows and WSL.
    if (menu.followUpKey === "Ctrl+Q") {
      enableUndoFloor(ui);
    }
    editor.onChange = (text) => {
      this.queue?.changed();
      drafts.justStaged = false;
      models.cancelPicker();
      menu.change(text);
    };
    editor.onSubmit = (text) => {
      if (menu.choosing) {
        return;
      }
      menu.dismiss();
      this.submit(this.queue?.submitted(text) ?? text);
    };
    ui.setFocus(editor);
    ui.addInputListener((data) => this.handle(data));
    menu.play = (key) => this.handle(key) ?? editor.handleInput(key);
  }

  // On Windows, Ctrl+C copies selected text and does nothing else. Escape stops,
  // cancels and closes there.
  private copy(data: string) {
    if (!matchesKey(data, "ctrl+c")) {
      return false;
    }
    if (!isKeyRelease(data) && !isKeyRepeat(data)) {
      void this.client.ui.copyActiveSelectionToClipboard();
    }
    return true;
  }

  // A console interrupt can arrive instead of (or alongside) the raw key.
  listenForShutdown(shutdown: () => void) {
    process.once("SIGTERM", shutdown);
    const interrupt = this.windows ? () => this.copy("\u0003") : shutdown;
    if (this.windows) {
      process.on("SIGINT", interrupt);
    } else {
      process.once("SIGINT", interrupt);
    }
    return () => {
      process.off("SIGTERM", shutdown);
      process.off("SIGINT", interrupt);
    };
  }

  private followUpKey(data: string) {
    return isCtrlQ(data, this.client.menu.followUpKey);
  }
  private quitKey(data: string) {
    return (
      !this.windows &&
      (matchesKey(data, "ctrl+c") || matchesKey(data, "ctrl+d"))
    );
  }

  handle(data: string) {
    if (pressed(data) && !isKeyRelease(data)) {
      this.client.menu.waiting = undefined;
    }
    if (this.controls.drafts.held.blocks(data) || this.queue?.handle(data)) {
      return { consume: true };
    }
    return this.ordinary(data);
  }
  private ordinary(data: string) {
    const { restart } = this.controls;
    const { redraw, session } = this.client;
    const eligible = this.pasteEligible();
    if (this.pairedPaste(data, eligible)) {
      data = "\u0016";
    }
    // Pi filters releases for focused components only, after global listeners.
    if (isKeyRelease(data) || this.client.presentation.intercept(data)) {
      return { consume: true };
    }
    const holding = restart.heldDraft();
    if (holding) {
      // Let Pi process cell-size replies after global input listeners.
      if (data.startsWith("\u001b[6;") && data.endsWith("t")) {
        return;
      }
      if (!this.quitKey(data) || holding.text) {
        // Like Enter, it only marks where a held submission ended.
        holding.capture(this.followUpKey(data) ? "\r" : data, this.windows);
        redraw();
        return { consume: true };
      }
      if (session.closing) {
        restart.restarting = undefined;
      }
    }
    if (session.closing) {
      return { consume: true };
    }
    return this.dispatch(data, eligible);
  }
  private dispatch(data: string, eligible: boolean) {
    const { dialog } = this.client;
    const { drafts } = this.controls;
    // Always ours on Windows and WSL, even when there is nothing to queue.
    if (this.followUpKey(data)) {
      sendFollowUp(this.client, drafts, this.submit, data);
    } else if (dialog.active) {
      if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
        if (!matchesKey(data, "escape") || !dialog.escape()) {
          dialog.cancel();
        }
      } else if (dialog.readable()) {
        return;
      }
    } else if (!this.handlePaste(data, eligible)) {
      if (drafts.readingClipboard || !this.route(data)) {
        return;
      }
    }
    return { consume: true };
  }

  private handlePaste(data: string, eligible: boolean) {
    const { drafts, models } = this.controls;
    const { redraw, editor, menu, session } = this.client;
    if (drafts.paste.active) {
      drafts.paste.handle(data, drafts.stagePath, (raw) =>
        editor.insertTextAtCursor(raw),
      );
      redraw();
    } else if (drafts.readingClipboard) {
      return this.clipboardKey(data);
    } else if (
      eligible &&
      (matchesKey(data, "ctrl+v") ||
        (process.platform === "win32" && matchesKey(data, "alt+v")))
    ) {
      menu.dismiss();
      models.cancelPicker();
      void drafts.fromClipboard();
      redraw();
    } else if (
      session.ready &&
      !menu.choosing &&
      !/^\s*[!/]/.test(editor.getText()) &&
      drafts.paste.offer(data)
    ) {
      menu.dismiss();
      models.cancelPicker();
      redraw();
    } else if (this.removeKey(data)) {
      drafts.pictures.remove(present(drafts.pictures.current.at(-1)).id);
      drafts.justStaged = false;
      redraw();
    } else {
      return false;
    }
    return true;
  }

  private route(data: string) {
    // The filter shares the prompt editor. Undo there would reveal its draft.
    if (this.client.menu.choosing && this.windows && isCtrlZ(data)) {
      return true;
    }
    return (
      this.cancelShell(data) || this.contextKey(data) || this.shortcut(data)
    );
  }
  private contextKey(data: string) {
    if (!matchesKey(data, "f7")) {
      return false;
    }
    if (!isKeyRepeat(data)) {
      this.openContext();
    }
    return true;
  }
  private undoKey(data: string) {
    return (
      matchesKey(data, "ctrl+-") ||
      data === "\u001f" ||
      (this.windows && isCtrlZ(data) && !isKeyRepeat(data))
    );
  }
  private cancelShell(data: string) {
    if (
      !this.client.session.shell.running ||
      this.client.menu.active ||
      this.client.editor.isShowingAutocomplete() ||
      !(matchesKey(data, "escape") || matchesKey(data, "ctrl+c"))
    ) {
      return false;
    }
    this.client.api.send({ type: "abort_bash" });
    return true;
  }
  private shortcut(data: string) {
    const { models } = this.controls;
    const { redraw, editor, menu } = this.client;
    if (matchesKey(data, "escape") && models.cancelPicker()) {
      return true;
    } else if (
      menu.handle(
        data,
        editor.getText(),
        (text) => (text ? editor.complete(text) : editor.setText(text)),
        this.submit,
      )
    ) {
      redraw();
    } else if (
      menu.choosing &&
      (matchesKey(data, "alt+enter") || matchesKey(data, "ctrl+d"))
    ) {
      menu.dismiss();
      editor.setText("");
      redraw();
    } else {
      return this.runShortcut(data);
    }
    return true;
  }
  private stop() {
    const { run, session } = this.client;
    this.controls.playback.cancel();
    if (!run.working) {
      return false;
    }
    this.queue?.stop();
    session.compaction.abort(this.client);
    return true;
  }
  private interrupt() {
    const { editor, redraw } = this.client;
    if (!this.stop()) {
      const text = editor.getExpandedText();
      if (text) {
        // Private !! commands stay out of the history here too.
        if (!text.trimStart().startsWith("!!")) {
          editor.addToHistory(text);
        }
        editor.setText("");
        // Still on screen, it would invite a second Ctrl+C, which exits.
        redraw();
      } else {
        this.controls.exit();
      }
    }
  }
  private runShortcut(data: string) {
    const { exit } = this.controls;
    const { editor, chat, run } = this.client;
    if (matchesKey(data, "ctrl+o")) {
      if (!isKeyRepeat(data)) {
        chat.toggle();
      }
    } else if (matchesKey(data, "ctrl+d") && !editor.getText()) {
      // Consume empty EOF even when it is not a quit shortcut.
      if (!this.windows) {
        exit();
      }
    } else if (matchesKey(data, "ctrl+c")) {
      this.interrupt();
    } else if (
      matchesKey(data, "escape") &&
      (run.working || this.windows) &&
      !editor.isShowingAutocomplete()
    ) {
      return this.stop();
    } else if (matchesKey(data, "alt+enter")) {
      const draft = editor.getExpandedText();
      editor.setText("");
      this.submit(draft, true);
    } else {
      return;
    }
    return true;
  }
  private pasteEligible() {
    const { session, dialog, menu, editor } = this.client;
    const { drafts } = this.controls;
    const eligible =
      session.ready &&
      !session.closing &&
      !dialog.active &&
      !drafts.paste.active &&
      !drafts.readingClipboard &&
      !menu.choosing &&
      !/^\s*[!/]/.test(editor.getText());
    return eligible;
  }

  private clipboardKey(data: string) {
    if (
      this.windows &&
      matchesKey(data, "ctrl+d") &&
      !this.client.editor.getText()
    ) {
      return true;
    }
    const { drafts } = this.controls;
    const { redraw } = this.client;
    if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
      drafts.cancelPaste();
      redraw();
    } else if (
      !matchesKey(data, "enter") &&
      !matchesKey(data, "alt+enter") &&
      !matchesKey(data, "ctrl+v")
    ) {
      return false;
    }
    return true;
  }

  private removeKey(data: string) {
    const { drafts } = this.controls;
    const { editor, menu } = this.client;
    return (
      drafts.pictures.count &&
      !menu.choosing &&
      ((matchesKey(data, "backspace") &&
        !editor.getCursor().line &&
        !editor.getCursor().col) ||
        (drafts.justStaged && this.undoKey(data)))
    );
  }
}
