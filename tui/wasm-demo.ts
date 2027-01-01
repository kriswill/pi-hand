// Plays `--demo` in the next client: it reads what Pi says, and types what a user would. The
// client itself does not know. tui/showcase.ts holds the model's part.
import { StringDecoder } from "node:string_decoder";
import { field, objectJSON } from "../src/values.ts";
import { demoRate } from "./activity.ts";
import {
  again,
  cleanup,
  demoReview,
  followup,
  opening,
  repaired,
} from "./showcase.ts";

type Type = (keys: Uint8Array) => void;
type Scene = "loading" | "opening" | "repaired" | "cleanup" | "compacted" | "";
const encoder = new TextEncoder();
const list = (value: unknown): Array<unknown> =>
  Array.isArray(value) ? value : [];
const textOf = (message: unknown) =>
  list(field(message, "content"))
    .map((part) => field(part, "text"))
    .find((text) => typeof text === "string") ?? "";

/** Whether the user has pressed a key, and not only the terminal has said something: the
 * mouse, the focus and answers come the same way. */
export function pressed(input: string) {
  const own = input
    .replaceAll("\u001b", "␛")
    .replaceAll("\u0007", "␇")
    // Keys by the Kitty protocol, but not letting go of one.
    .replaceAll(/␛\[\d+(?::\d*)*(?:;\d*(?::[12])?(?:;[\d:]+)?)?u/gu, "k")
    .replaceAll(/␛[\]P_][^␇␛]*(?:␇|␛\\)/gu, "")
    .replaceAll(/␛\[[\d:;<>=?$ ]*[@-~]/gu, "");
  return own !== "";
}

/** Types lines, one key after the other. */
function typist(type: Type) {
  let next: NodeJS.Timeout | undefined;
  return {
    say(...lines: Array<string>) {
      const keys = lines.flatMap((line) => [...line.split(""), "\r"]);
      const more = () => {
        const key = keys.shift();
        if (key !== undefined) {
          // So long for a command to be done, or for a picture to be there.
          next = setTimeout(more, (key === "\r" ? 700 : 12) / demoRate);
          type(encoder.encode(key));
        }
      };
      // A question does not take keys that come at once: they were for something else.
      next = setTimeout(more, Math.max(900 / demoRate, 600));
    },
    stop: () => clearTimeout(next),
  };
}

export class Player {
  private readonly decoder = new StringDecoder("utf8");
  private readonly typist: ReturnType<typeof typist>;
  private rest = "";
  private scene: Scene = "loading";
  private review?: ReturnType<typeof demoReview>;
  constructor(type: Type) {
    this.typist = typist(type);
  }
  stop() {
    this.typist.stop();
    this.scene = "";
  }
  /** What the terminal has sent. */
  typed(input: Uint8Array) {
    if (pressed(Buffer.from(input).toString("latin1"))) {
      this.stop();
    }
  }
  /** Pi's output. What it says moves the story on. */
  hear(chunk: Uint8Array) {
    const text = this.rest + this.decoder.write(Buffer.from(chunk));
    const lines = text.split("\n");
    this.rest = lines.pop() ?? "";
    for (const line of lines.filter(Boolean)) {
      this.heard(objectJSON(line));
    }
  }
  private heard(record: object) {
    switch (field(record, "type")) {
      case "response":
        return this.ready(field(record, "command") === "get_commands");
      case "message_end":
        return this.said(field(record, "message"));
      case "compaction_end":
        return this.compacted(record);
      case "extension_ui_request":
        return this.asked(record);
      case "agent_settled":
        return this.settled(field(record, "aborted") === true);
      default:
        return undefined;
    }
  }
  private ready(all: boolean) {
    if (all && this.scene === "loading") {
      this.scene = "opening";
      this.typist.say("/image checks.png", opening);
    }
  }
  private said(message: unknown) {
    const text = String(textOf(message));
    const role = field(message, "role");
    if (role === "user" && text === again) {
      this.scene = "loading";
    } else if (role === "toolResult" && this.scene === "cleanup") {
      this.review?.observe(text);
    } else if (this.scene === "opening" && text.endsWith(repaired)) {
      this.scene = "repaired";
    }
  }
  private compacted(record: object) {
    const failed = field(record, "aborted") || field(record, "errorMessage");
    if (this.scene === "cleanup" && field(record, "result") && !failed) {
      this.scene = "compacted";
    }
  }
  /** Only ever says yes to the one edit that the demo itself has proposed. */
  private asked(request: object) {
    if (
      this.scene === "cleanup" &&
      field(request, "method") === "input" &&
      this.review?.accept(
        String(field(request, "title")),
        String(field(request, "placeholder")),
      )
    ) {
      this.typist.say("yes");
    }
  }
  private settled(aborted: boolean) {
    if (aborted) {
      this.stop();
    } else if (this.scene === "loading") {
      this.typist.say("/new");
    } else if (this.scene === "repaired") {
      this.review = demoReview();
      this.scene = "cleanup";
      this.typist.say(cleanup);
    } else if (this.scene === "compacted") {
      this.scene = "";
      this.typist.say("/image footer.png", followup);
    }
  }
}
