import type { Client } from "./client.ts";
import { Attachments } from "./attachments.ts";
import { HeldKeys } from "./held-keys.ts";
import type { Attachment } from "./attachments.ts";
import { clipboardImage, pasteChoice } from "./paste.ts";
import { attachment } from "./input.ts";
import type { Picture } from "./view.ts";
import { localImageLinks } from "./artifacts.ts";
import { imagePath, imageProblem } from "../src/local-image.ts";
type Draft = {
  // Submitted, but the session changed before Pi replied.
  uncertain?: boolean;
  // Submitted locally, but never written to Pi.
  unsent?: boolean;
  text: string;
  pictures?: ReadonlyArray<Attachment>;
};

const parkedNote =
  "Drafts held in memory. Return to that session or use /recover parked to bring a draft here before exiting.";

export class Drafts {
  readonly pictures: Attachments;
  readonly held: HeldKeys;
  readonly paste: ReturnType<typeof pasteChoice>;
  // Drafts waiting for /recover: returned with an error, unconfirmed or never sent.
  private readonly rejected: Array<Draft> = [];
  private reading?: AbortController;
  private submitting?: Draft & {
    id: string;
    owner?: string;
    blocked?: boolean;
  };
  justStaged = false;
  constructor(private readonly client: Client) {
    const { editor, dialog, menu, chat } = client;
    this.pictures = new Attachments(editor);
    this.held = new HeldKeys(
      (text) => chat.note(text),
      () =>
        menu.followUpKey === "Ctrl+Q" &&
        editor.focused &&
        !dialog.active &&
        !menu.choosing,
    );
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

  sent(id: string, draft: Draft, command = false) {
    const { session } = this.client;
    session.commandPending = command;
    this.submitting = {
      id,
      ...draft,
      owner: command ? session.state?.sessionId : undefined,
    };
  }

  // The profile stopped this prompt before any request. Its reply still counts
  // as success for Pi, so remember to give the text and images back.
  returned() {
    if (this.submitting) {
      this.submitting.blocked = true;
    }
  }

  acknowledge(id: string | undefined, success: boolean) {
    if (!this.submitting || this.submitting.id !== id) {
      return;
    }
    if (!success || this.submitting.blocked) {
      this.client.devHandoff?.reset();
      const { owner } = this.submitting;
      if (owner && owner !== this.client.session.state?.sessionId) {
        this.parked.set(owner, [
          ...(this.parked.get(owner) ?? []),
          this.submitting,
        ]);
        this.client.chat.note(
          "Rejected command held in memory. Use /recover parked.",
        );
      } else if (this.restore(this.submitting)) {
        this.held.returned();
      }
    }
    this.client.session.commandPending = false;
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
  // The note waits for the history, and a busy session can be left before that.
  private get untold() {
    return !!this.notice && this.hasParked;
  }
  private unsent() {
    const work = this.rejected.splice(0);
    // A pending command may itself have switched sessions. Keep its receipt
    // bound to its original owner until Pi acknowledges it.
    if (this.submitting && !this.client.session.commandPending) {
      const { blocked, ...draft } = this.submitting;
      work.push({ ...draft, uncertain: !blocked });
      this.submitting = undefined;
    }
    return work;
  }
  changeSession(next: string, approved: boolean) {
    const { editor, session } = this.client;
    const previous = session.state?.sessionId;
    if (previous === undefined) {
      return;
    }
    const work = this.unsent();
    const text = editor.getExpandedText();
    if (!approved && (text || this.pictures.count)) {
      work.push({ text, pictures: this.pictures.current });
      editor.setText("");
    }
    editor.forgetSurface();
    if (work.length) {
      this.parked.set(previous, work);
    }
    const returning = this.parked.get(next);
    this.parked.delete(next);
    this.notice = work.length || this.untold ? parkedNote : undefined;
    if (returning) {
      this.rejected.push(...returning);
      this.notice =
        (this.notice ?? "") + " Use /recover for drafts held in this session.";
    }
    this.cancelPaste();
    if (!approved) {
      this.justStaged = false;
      this.pictures.show();
    }
  }

  // Prompts that waited in a session the client has left, first one first. The
  // draft that was in the composer still comes back before them.
  park(session: string, waiting: ReadonlyArray<Draft>) {
    const work = this.parked.get(session) ?? [];
    this.parked.set(session, [...waiting.toReversed(), ...work]);
    if (!this.notice?.startsWith(parkedNote)) {
      this.notice = parkedNote + (this.notice ?? "");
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
    const blocked =
      !!editor.getText() ||
      !!this.pictures.count ||
      !!this.reading ||
      this.paste.active;
    if (blocked) {
      this.rejected.push(draft);
      chat.note(
        "Draft held in memory until you exit. Use /recover with an empty editor." +
          (this.pictures.count
            ? " Staged images block recovery. /detach removes them; attach them again if needed."
            : ""),
      );
    } else {
      editor.setText(draft.text);
      this.pictures.show(draft.pictures);
      if (draft.pictures?.length) {
        chat.note("Draft: restored image attachments.");
      }
    }
    this.reportDelivery(draft);
    return !blocked;
  }
  private reportDelivery({ unsent, uncertain }: Draft) {
    const { chat } = this.client;
    if (unsent) {
      chat.note(
        "Not sent: the connection to Pi was closing. Copy the draft before pi-hand exits.",
        true,
      );
    } else if (uncertain) {
      chat.note(
        "Pi may already have accepted this submission. Check the original session before resending.",
        true,
      );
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
      chat.note("No held draft to recover.");
    }
  }
}
