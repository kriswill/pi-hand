import { visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { existsSync } from "node:fs";
import type { Client } from "./client.ts";
import type { Item } from "./commands.ts";
import type { Drafts } from "./drafts.ts";
import { shortIds } from "./resume.ts";
import { oneLine, promptLine, relation, typedPrompt } from "./session-file.ts";
import type { Origin } from "./session-file.ts";
import { middle } from "./session-list.ts";
import type { SessionSync } from "./session-sync.ts";
import { branch, indent, rail } from "./view-style.ts";

type Place = { id: string; name?: string };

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
  // Whether Pi can copy this session now. If not, say why.
  private ready() {
    const { chat, session } = this.client;
    if (!this.sync.free()) {
      return false;
    }
    const file = session.state?.sessionFile;
    if (!file) {
      chat.note("Forking needs a saved session.", true);
    } else if (existsSync(file)) {
      return true;
    } else {
      chat.note("Nothing to fork yet. Send a message first.");
    }
    return false;
  }

  clone() {
    if (this.ready()) {
      this.start();
    }
  }
  open() {
    const { editor, menu, redraw } = this.client;
    if (!this.ready()) {
      return;
    }
    // Take the keys now, while Pi reads its file.
    const current = menu.choose("Loading prompts…");
    this.sync.askPrompts((messages) => {
      if (!current()) {
        return;
      }
      if (messages) {
        const prompts = messages.toReversed();
        const items: Array<Item> = [
          "Copy whole conversation",
          ...prompts.map(({ text }) => `Before: ${promptLine(text)}`),
        ].map((name) => ({ name, description: "", group: "Fork" }));
        menu.choose(
          "Fork · the original stays, files are shared",
          items,
          (_, item) => this.start(prompts[items.indexOf(item) - 1]?.entryId),
        );
        menu.change(editor.getText());
      } else {
        menu.choose("Could not list the prompts. Retry /fork.");
      }
      redraw();
    });
  }

  private start(entryId?: string) {
    const from = this.place();
    this.sync.replace(entryId ? { entryId } : "clone", (text) => {
      const { session } = this.client;
      const file = session.state?.sessionFile;
      session.origin = { ...from, copied: true };
      this.receipt(
        [
          ["Forked from ", from],
          ["Now in      ", this.place()],
        ],
        [
          ...(text === undefined ? [] : this.back(text)),
          ...(file && !existsSync(file)
            ? ["Not saved until you send a message."]
            : []),
        ],
      );
    });
  }
  // The prompt is the user's again. Whatever they typed meanwhile comes first.
  private back(returned: string) {
    const typed = typedPrompt(returned);
    // A template's text can look like a command. A skill's is one again.
    const mark = typed === returned && /^\s*([!/])/u.exec(typed)?.[1];
    const placed = this.drafts.restore({ text: mark ? `> ${typed}` : typed });
    this.drafts.held.returned();
    return [
      placed
        ? "Stopped before this prompt. Its text is back in the editor, pictures are not."
        : "Stopped before a prompt. Its text is held for /recover, pictures are not.",
      ...(mark
        ? [`It starts with ${mark}, so > keeps it from running as a command.`]
        : []),
    ];
  }

  resumed(origin?: Origin) {
    const more = origin ? ` · ${relation(origin).short}` : "";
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
