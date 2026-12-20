import type { Client } from "./client.ts";
import { Attachments } from "./attachments.ts";
import type { Attachment } from "./attachments.ts";
import { clipboardImage, pasteChoice } from "./paste.ts";
import { attachment } from "./input.ts";
import type { Picture } from "./view.ts";
import { localImageLinks } from "./artifacts.ts";
import { resolve } from "node:path";
type Draft = { text: string; pictures?: ReadonlyArray<Attachment> };

export class Drafts {
  readonly pictures: Attachments;
  readonly paste: ReturnType<typeof pasteChoice>;
  private readonly rejected: Array<Draft> = [];
  private reading?: AbortController;
  private submitting?: Draft & { id: string };
  justStaged = false;
  constructor(private readonly client: Client) {
    this.pictures = new Attachments(client.editor);
    this.paste = pasteChoice(() => client.terminal);
  }

  get pending() {
    return !!this.submitting;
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

  acknowledge(id: string | undefined, success: boolean) {
    if (!this.submitting || this.submitting.id !== id) {
      return;
    }
    if (!success) {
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
  changeSession(next: string) {
    const { editor, session } = this.client;
    const previous = session.state?.sessionId;
    if (previous === undefined) {
      return;
    }
    const work = this.rejected.splice(0);
    if (this.submitting) {
      work.push(this.submitting);
    }
    const text = editor.getExpandedText();
    if (text || this.pictures.count) {
      work.push({ text, pictures: this.pictures.current });
      editor.setText("");
    }
    if (work.length) {
      this.parked.set(previous, work);
    }
    const returning = this.parked.get(next);
    this.parked.delete(next);
    this.notice = work.length
      ? "Unsent work held in memory. Return to the previous session before exiting to recover it."
      : undefined;
    if (returning) {
      this.rejected.push(...returning);
      this.notice =
        (this.notice ?? "") + " Use /recover for unsent work in this session.";
    }
    this.cancelPaste();
    this.submitting = undefined;
    this.justStaged = false;
    this.pictures.show();
  }

  private stage(pic: Picture, name: string) {
    this.pictures.add(pic, name);
    this.justStaged = true;
  }
  stagePath = (path: string) => {
    const { chat } = this.client;
    try {
      this.stage(attachment(path), path);
    } catch (error) {
      chat.note(String(error), true);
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
          chat.note(String(error), true);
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
        chat.note("Rejected draft: restored image attachments.");
      }
      return true;
    }
  }

  showPreview(path: string) {
    const { config, chat, menu } = this.client;
    if (path) {
      this.preview(resolve(config.cwd, path));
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

  recover() {
    const { chat } = this.client;
    const draft = this.rejected.pop();
    if (draft) {
      this.restore(draft);
    } else {
      chat.note("No rejected draft to recover.");
    }
  }
}
