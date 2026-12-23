import type { Client } from "./client.ts";
import { Attachments } from "./attachments.ts";
import type { Attachment } from "./attachments.ts";
import { clipboardImage, pasteChoice } from "./paste.ts";
import { attachment } from "./input.ts";
import type { Picture } from "./view.ts";
import { localImageLinks } from "./artifacts.ts";
import { imagePath, imageProblem } from "../src/local-image.ts";
type Draft = {
  uncertain?: boolean;
  text: string;
  pictures?: ReadonlyArray<Attachment>;
};

export class Drafts {
  readonly pictures: Attachments;
  readonly paste: ReturnType<typeof pasteChoice>;
  private readonly rejected: Array<Draft> = [];
  private reading?: AbortController;
  private submitting?: Draft & { id: string; unsent?: boolean };
  justStaged = false;
  constructor(private readonly client: Client) {
    this.pictures = new Attachments(client.editor);
    this.paste = pasteChoice(() => client.terminal);
  }

  get pending() {
    return !!this.submitting;
  }

  get pendingContext() {
    return this.submitting?.text.trim() === "/context";
  }

  get hasRejected() {
    return !!this.rejected.length;
  }

  get readingClipboard() {
    return !!this.reading;
  }

  sent(id: string, draft: Draft) {
    this.submitting = { id, ...draft };
  }

  // The profile stopped this prompt before any request. Its reply still counts
  // as success for Pi, so remember to give the text and images back.
  returned() {
    if (this.submitting) {
      this.submitting.unsent = true;
    }
  }

  acknowledge(id: string | undefined, success: boolean) {
    if (!this.submitting || this.submitting.id !== id) {
      return;
    }
    if (!success || this.submitting.unsent) {
      this.client.devHandoff?.reset();
      this.restore(this.submitting);
    }
    this.submitting = undefined;
  }

  private readonly parked = new Map<string, Array<Draft>>();
  private notice?: string;
  reportSwitch() {
    if (this.notice) {
      this.client.chat.note(this.notice);
      this.notice = undefined;
    }
  }
  get hasParked() {
    return this.parked.size > 0;
  }
  changeSession(next: string, approved: boolean) {
    const { editor, session } = this.client;
    const previous = session.state?.sessionId;
    if (previous === undefined) {
      return;
    }
    const work = this.rejected.splice(0);
    if (this.submitting) {
      work.push({ ...this.submitting, uncertain: true });
    }
    const text = editor.getExpandedText();
    if (!approved && (text || this.pictures.count)) {
      work.push({ text, pictures: this.pictures.current });
      editor.setText("");
    }
    if (work.length) {
      this.parked.set(previous, work);
    }
    const returning = this.parked.get(next);
    this.parked.delete(next);
    this.notice = work.length
      ? "Drafts held in memory. Return to that session or use /recover parked to bring a draft here before exiting."
      : undefined;
    if (returning) {
      this.rejected.push(...returning);
      this.notice =
        (this.notice ?? "") + " Use /recover for unsent work in this session.";
    }
    this.cancelPaste();
    this.submitting = undefined;
    if (!approved) {
      this.justStaged = false;
      this.pictures.show();
    }
  }

  private stage(pic: Picture, name: string) {
    this.pictures.add(pic, name);
    this.justStaged = true;
  }
  stagePath = (path: string) => {
    const { chat } = this.client;
    let pic: Picture;
    try {
      pic = attachment(imagePath(this.client.config.cwd, path));
    } catch (error) {
      chat.note(imageProblem(error, path), true);
      return;
    }
    try {
      this.stage(pic, path);
    } catch (error) {
      chat.note(
        error instanceof Error ? error.message : "Could not attach image.",
        true,
      );
    }
  };

  private preview = (path: string) => {
    const { ui, chat } = this.client;
    if (
      !this.paste.preview(path, (file) => {
        try {
          const pic = attachment(file);
          chat.note(`Local preview only: ${file}`);
          chat.picture(pic);
          ui.scrollToBottom();
        } catch (error) {
          chat.note(imageProblem(error, path), true);
        }
      })
    ) {
      chat.note("Choose a shorter path without control characters.", true);
    }
  };

  async fromClipboard() {
    const { redraw, chat, dialog, session } = this.client;
    const request = (this.reading = new AbortController());
    const original = session.state?.sessionId;
    try {
      const pic = await clipboardImage(request.signal);
      if (
        request === this.reading &&
        session.ready &&
        !session.closing &&
        !dialog.active &&
        original === session.state?.sessionId
      ) {
        try {
          this.stage(pic, "clipboard");
        } catch (error) {
          chat.note(String(error), true);
        }
      }
    } catch {
      if (request === this.reading) {
        chat.note(
          "No supported clipboard image (up to 10 MiB). Try /image PATH.",
          true,
        );
      }
    } finally {
      if (request === this.reading) {
        this.reading = undefined;
        redraw();
      }
    }
  }

  cancelPaste() {
    this.paste.cancel();
    this.reading?.abort();
    this.reading = undefined;
  }

  releaseStaged(staged: Draft["pictures"]) {
    if (staged && this.pictures.current === staged) {
      this.pictures.show();
    }
  }
  restore(draft: Draft) {
    const { chat, editor } = this.client;
    if (
      editor.getText() ||
      this.pictures.count ||
      this.reading ||
      this.paste.active
    ) {
      this.rejected.push(draft);
      chat.note(
        "Rejected draft saved. Use /recover with an empty editor and no staged image.",
      );
      return false;
    } else {
      editor.setText(draft.text);
      this.pictures.show(draft.pictures);
      if (draft.pictures?.length) {
        chat.note("Draft: restored image attachments.");
      }
      if (draft.uncertain) {
        chat.note(
          "Pi may already have accepted this submission. Check the original session before resending.",
          true,
        );
      }
      return true;
    }
  }

  showPreview(path: string) {
    const { config, chat, menu } = this.client;
    if (path) {
      this.preview(imagePath(config.cwd, path));
    } else {
      const links = localImageLinks(chat.lastImageReply, config.cwd);
      if (!links.length) {
        chat.note("No local image links. Use /preview PATH.");
      } else {
        menu.choose(
          "Local preview only",
          links.map((name) => ({ name, description: "", group: "Image" })),
          this.preview,
        );
      }
    }
  }

  detach(arg: string) {
    const { chat } = this.client;
    if (!arg) {
      this.pictures.show();
    } else if (
      !/^#?\d+$/.test(arg) ||
      !this.pictures.remove(Number(arg.replace("#", "")))
    ) {
      chat.note(
        "Use /detach N with a staged image number or /detach for all.",
        true,
      );
    }
  }

  private recoverParked() {
    const { chat, editor } = this.client;
    if (
      editor.getText() ||
      this.pictures.count ||
      this.reading ||
      this.paste.active
    ) {
      chat.note(
        "Clear the editor and staged images before importing a parked draft.",
      );
      return;
    }
    const entry = Array.from(this.parked.entries()).at(-1);
    const draft = entry?.[1].at(-1);
    if (!entry || !draft) {
      chat.note("No parked draft to recover.");
      return;
    }
    if (this.restore(draft)) {
      entry[1].pop();
      if (!entry[1].length) {
        this.parked.delete(entry[0]);
      }
      chat.note(
        "Imported a draft from another session. Review before submitting.",
      );
    }
  }
  recover(arg = "") {
    if (arg === "parked") {
      return this.recoverParked();
    }
    if (arg === "discard-all-parked") {
      this.parked.clear();
      return this.client.chat.note(
        "Cleared parked drafts from other sessions.",
      );
    }
    if (arg) {
      return this.client.chat.note(
        "Use /recover, /recover parked or /recover discard-all-parked.",
        true,
      );
    }
    const { chat } = this.client;
    const draft = this.rejected.pop();
    if (draft) {
      this.restore(draft);
    } else {
      chat.note("No rejected draft to recover.");
    }
  }
}
