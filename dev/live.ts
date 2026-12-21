import { guestHeight } from "./geometry.ts";
import { capture } from "./screenshot.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { objectJSON } from "../src/values.ts";
import { question, answer } from "../src/question.ts";
import { frame } from "./present.ts";
import type { terminalDriver } from "../tests/terminal-driver.ts";
import type { Annotation } from "./bubble.ts";

type UI = ExtensionContext["ui"];
type Terminal = ReturnType<typeof terminalDriver>;
const key = "pi-hand:drive-frame";
async function dimensions(ui: UI, previous: string, signal?: AbortSignal) {
  const raw = await ui.input("pi-hand:drive-size", previous, {
    signal,
    timeout: previous ? undefined : 3000,
  });
  if (!raw) {
    return;
  }
  const { w, h } = objectJSON(raw);
  if (
    typeof w !== "number" ||
    typeof h !== "number" ||
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < 34 ||
    h < 14 ||
    w > 200 ||
    h > guestHeight(w)
  ) {
    throw Error("Invalid guest dimensions");
  }
  return { w, h };
}
export async function initialSize(
  action: string,
  arg: unknown,
  ui: UI,
  signal?: AbortSignal,
) {
  if (action !== "present" || arg !== true) {
    return arg;
  }
  const size = await dimensions(ui, "", signal);
  if (!size) {
    throw Error("Preview unavailable");
  }
  return [size.w, size.h];
}
export class Live {
  private readonly watcher = new AbortController();
  private following = false;
  private label = "Walkthrough";
  private note?: Annotation;
  constructor(
    private ui: UI,
    private t: Terminal,
    private auto: boolean,
  ) {
    this.resume();
  }
  resume() {
    if (this.auto && !this.following && !this.watcher.signal.aborted) {
      this.following = true;
      void this.follow()
        .catch(() => this.fixed())
        .finally(() => {
          this.following = false;
        });
    }
  }
  async spotlight(
    label: string,
    point: readonly [number, number],
    signal?: AbortSignal,
  ) {
    const { cols, rows } = this.t.view.vt.snapshot();
    this.show(label, point);
    await Bun.sleep(650);
    signal?.throwIfAborted();
    const now = this.t.view.vt.snapshot();
    if (now.cols !== cols || now.rows !== rows) {
      throw Error("Preview resized. Check the click target again.");
    }
  }
  fixed() {
    this.watcher.abort();
  }
  stop() {
    this.fixed();
    this.ui.setStatus(key, undefined);
  }
  show(label: string, point?: readonly [number, number], note?: Annotation) {
    this.label = label;
    this.note = note;
    this.ui.setStatus(key, frame(this.t.view, label, point, note));
  }
  private async follow() {
    const { signal } = this.watcher;
    while (!signal.aborted) {
      const { cols, rows } = this.t.view.vt.snapshot();
      const size = await dimensions(
        this.ui,
        JSON.stringify({ w: cols, h: rows }),
        signal,
      );
      if (!size || signal.aborted) {
        return;
      }
      this.t.resize(size.w, size.h);
      await Bun.sleep(120);
      if (!signal.aborted) {
        this.show(this.label, undefined, this.note);
      }
    }
  }
  async screenshot(which: unknown, signal?: AbortSignal) {
    if (which !== "presentation" && which !== "question") {
      throw Error("Use true, presentation or question");
    }
    const raw = await this.ui.input("pi-hand:drive-capture", which, {
      timeout: 3000,
      signal,
    });
    if (!raw) {
      throw Error("No visible presentation or saved question at this size");
    }
    return capture(raw);
  }
  async ask(arg: unknown, signal?: AbortSignal) {
    const prompt = question(arg);
    try {
      const value = await this.ui.input(
        "pi-hand:drive-ask",
        JSON.stringify(prompt.choices.length ? prompt : { text: prompt.text }),
        { timeout: 120_000, signal },
      );
      return {
        text:
          value === undefined
            ? "Feedback skipped."
            : `User feedback: ${answer(value, prompt.choices)}`,
        image: undefined,
      };
    } finally {
      this.ui.setStatus("pi-hand:drive-answer", undefined);
    }
  }
}
