import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { existsSync } from "node:fs";
import type { Client } from "./client.ts";
import type { Item } from "./commands.ts";
import type { Drafts } from "./drafts.ts";
import { shortIds } from "./resume.ts";
import {
  oneLine,
  promptPictures,
  relation,
  typedPrompt,
} from "./session-file.ts";
import type { Origin } from "./session-file.ts";
import { middle } from "./session-list.ts";
import type { SessionSync } from "./session-sync.ts";
import { branch, indent, rail } from "./view-style.ts";

type Prompt = { entryId: string; pictures?: number };
type Place = { id: string; name?: string };
const title = "Fork · the original stays, files are shared";

// /fork, /clone and what the transcript says after them and after /resume.
export class Forks {
  constructor(
    private readonly client: Client,
    private readonly drafts: Drafts,
    private readonly sync: SessionSync,
  ) {}

  private place(): Place {
    const { config, session } = this.client;
    const { sessionId = "", sessionName } = session.state ?? {};
    return {
      id: shortIds(config.cwd)(sessionId),
      name: sessionName && oneLine(sessionName),
    };
  }
  // The file of a session that Pi can copy now.
  private source() {
    const { chat, session } = this.client;
    if (!this.sync.free()) {
      return;
    }
    const file = session.state?.sessionFile;
    if (!file) {
      chat.note("Forking needs a saved session.", true);
    } else if (existsSync(file)) {
      return file;
    } else {
      chat.note("Nothing to fork yet. Send a message first.");
    }
    return undefined;
  }

  clone() {
    if (this.source()) {
      this.start();
    }
  }
  open() {
    const { chat, editor, menu, redraw } = this.client;
    const file = this.source();
    if (!file) {
      return;
    }
    // Take the keys now, while Pi and the file are read.
    const current = menu.choose(title, [], () => {});
    const counted = promptPictures(file).catch(() => undefined);
    this.sync.askPrompts(async (messages) => {
      const pictures = await counted;
      if (!current()) {
        return;
      }
      if (!messages) {
        menu.dismiss();
        editor.setText("");
        chat.note("Could not list the prompts. Retry /fork.", true);
        return redraw();
      }
      const prompts = messages.toReversed();
      const items: Array<Item> = [
        "Copy whole conversation",
        ...prompts.map(({ text }) => `Before: ${typedPrompt(text)}`),
      ].map((name) => ({ name, description: "", group: "Fork" }));
      menu.choose(title, items, (_, item) => {
        const entryId = prompts[items.indexOf(item) - 1]?.entryId;
        this.start(
          entryId ? { entryId, pictures: pictures?.get(entryId) } : undefined,
        );
      });
      menu.change(editor.getText());
      redraw();
    });
  }

  private start(prompt?: Prompt) {
    const from = this.place();
    this.sync.replace(prompt ?? "clone", (text) =>
      this.forked(from, prompt, text),
    );
  }
  private forked(from: Place, prompt?: Prompt, text = "") {
    this.client.session.origin = { ...from, copied: true };
    this.receipt(
      [
        ["Forked from ", from],
        ["Now in      ", this.place()],
      ],
      prompt ? this.back(text, prompt.pictures) : [],
    );
  }
  // The prompt is the user's again. Whatever they typed meanwhile comes first.
  private back(text: string, pictures?: number) {
    const placed = this.drafts.restore({ text });
    this.drafts.held.returned();
    const notes = [
      placed
        ? "Stopped before this prompt. Edit it and press Enter."
        : "Stopped before a prompt that is held for /recover.",
    ];
    if (pictures === undefined) {
      notes.push(
        "If it had pictures, attach them again: Pi returns only text.",
      );
    } else if (pictures) {
      notes.push(
        `It had ${pictures === 1 ? "a picture" : `${pictures} pictures`}. Pi returns only text, so attach ${pictures === 1 ? "it" : "them"} again.`,
      );
    }
    return notes;
  }

  resumed(origin?: Origin) {
    const more = origin ? ` · ${relation(origin)}` : "";
    this.receipt([["Now in ", this.place(), more]]);
  }
  private receipt(
    places: Array<[label: string, place: Place, more?: string]>,
    notes: Array<string> = [],
  ) {
    this.client.chat.edit((width) => {
      const room = width - 4;
      const rows = places.map(([label, { id, name }, more = ""]) => {
        const head = label + id;
        const left = room - visibleWidth(head + more) - 3;
        return head + (name ? ` · ${middle(name, left)}` : "") + more;
      });
      return [
        rail,
        ...[...rows, ...notes]
          .flatMap((row) => wrapTextWithAnsi(row, room))
          .map((row, i) => (i ? indent : branch) + row),
      ];
    });
  }
}
