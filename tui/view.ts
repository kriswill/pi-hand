import { splitReceipt } from "../src/intent.ts";
import { textSource } from "./copy.ts";
import { IntentCalls } from "./intent.ts";
import { ModelReceipt } from "./edit-stage.ts";
import type { Outcome } from "./run.ts";

import { monochrome } from "./activity.ts";
import { parseSkillBlock } from "@earendil-works/pi-coding-agent";
import {
  Container,
  ScrollView,
  MouseRegion,
  styleText,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Component, TuiMouseEvent } from "@earendil-works/pi-tui";

import {
  palette,
  paint,
  clean,
  rail,
  branch,
  indent,
  lines,
} from "./view-style.ts";
import { transcriptImage } from "./view-images.ts";
import type { Picture } from "./view-images.ts";
import type { CopyControls, Mark, Drawing, Source } from "./copy.ts";
import { sections } from "./sections.ts";
import { Reply } from "./view-reply.ts";
import { toolCall, renderCalls } from "./view-tools.ts";
import type { Call } from "./view-tools.ts";
export { paint, clean, palette, lines } from "./view-style.ts";
export { image, transcriptImage } from "./view-images.ts";
export type { Picture } from "./view-images.ts";
function outputSource(name: string, text: string, details: unknown) {
  const receipt = name === "bash" ? splitReceipt(text, details) : undefined;
  return textSource("Output", receipt?.output ?? text);
}
function detailWidth(width: number) {
  return width >= 16 ? width - 3 : width;
}
class Block implements Component {
  rows = 0;
  previous = 0;
  constructor(
    readonly child: Component,
    private readonly owner: AbortSignal,
    readonly endsWithGap = false,
  ) {}
  render(width: number) {
    const frame = this.owner.aborted ? [] : this.child.render(width);
    this.rows = frame.length;
    return frame;
  }
  invalidate() {
    this.child.invalidate();
  }
  handleMouse(event: TuiMouseEvent) {
    return this.owner.aborted ? undefined : this.child.handleMouse?.(event);
  }
}

type Folding = (width: number, open: boolean, mark: Mark) => Array<string>;
export class ConversationViewport extends ScrollView {
  private pending?: { top: number; clamped: number };

  constructor(private chat: Conversation) {
    super(chat, { primary: true, follow: "end" });
  }

  override updateLayout(
    contentHeight: number,
    height: number,
    requestRender: () => void,
  ) {
    // The first pass can clamp the top to a temporary end. Carry the intended
    // row through that pass unless the reader has scrolled in the meantime.
    const top =
      this.pending?.clamped === this.scrollTop
        ? this.pending.top
        : this.scrollTop;
    const anchor = this.chat.commitLayout(
      this.isFollowingEnd ? undefined : top,
    );
    const resizing = height !== this.viewportHeight;
    super.updateLayout(contentHeight, height, requestRender);
    this.pending = undefined;
    if (anchor !== undefined) {
      this.scrollTo(anchor, { disableFollow: true });
      if (resizing && this.scrollTop !== anchor) {
        this.pending = { top: anchor, clamped: this.scrollTop };
      }
    }
    // Pi measures the transcript before assigning the scroll area. Request
    // a content render (not just a scroll repaint) when the allocation changes.
    this.chat.setViewportHeight(this.viewportHeight);
  }
}

export class Conversation extends Container {
  declare children: Array<Block>;
  private owner = new AbortController();
  private viewportRows?: number;
  private hasPictures = false;
  liveTail?: Component;
  copy?: CopyControls;

  override render(width: number) {
    const rows = super.render(width);
    const tail = this.liveTail?.render(width);
    return tail?.length ? rows.concat(tail) : rows;
  }

  private pendingReceipt?: ModelReceipt;
  private lastError?: { text: string; count: number };

  override addChild(child: Component, endsWithGap = false) {
    this.pendingReceipt = this.lastError = undefined;
    super.addChild(new Block(child, this.owner.signal, endsWithGap));
  }
  override removeChild(child: Component) {
    const block = this.children.find((b) => b.child === child);
    if (block) {
      super.removeChild(block);
    }
  }

  // Translate the old top row by block identity, not by matching text. Keep
  // its offset inside the block, clamping to the last row if it shrank.
  commitLayout(top?: number) {
    if (!this.hasPictures) {
      return;
    }
    let before = 0,
      after = 0,
      anchor: number | undefined;
    for (const block of this.children) {
      if (top !== undefined && top >= before && top < before + block.previous) {
        anchor = after + Math.min(top - before, Math.max(0, block.rows - 1));
      }
      before += block.previous;
      after += block.rows;
      block.previous = block.rows;
    }
    return anchor;
  }

  setViewportHeight(rows: number) {
    if (this.viewportRows === rows) {
      return;
    }
    this.viewportRows = rows;
    if (this.hasPictures) {
      this.redraw();
    }
  }

  lastImageReply = "";
  private toggles: Array<(value: boolean) => void> = [];
  private expanded = false;
  private streaming = new Reply("");
  private partial = "";
  private stream = lines((width) =>
    this.partial
      ? [
          rail,
          ...this.streaming
            .render(width - 4)
            .map((line, i) => (i ? indent : branch) + line),
        ]
      : [],
  );
  private group?: { calls: Array<Call> };
  readonly intent?: IntentCalls;
  private calls = new Map<string, Call>();

  constructor(
    private redraw: () => void,
    private demo = false,
    simple = false,
  ) {
    super();
    if (simple) {
      this.intent = new IntentCalls((source) => this.copy?.forget(source));
    }
  }

  override clear() {
    this.owner.abort();
    this.owner = new AbortController();
    super.clear();
    this.copy?.clear();
    this.pendingReceipt = this.lastError = undefined;
    this.hasPictures = false;
    this.lastImageReply = "";
    this.intent?.close();
    this.calls.clear();
    this.toggles.length = 0;
    this.group = undefined;
    this.partial = "";
    this.streaming.setText("");
    this.expanded = false;
  }

  private block(draw: Drawing) {
    return (
      this.copy?.block(draw) ?? lines((width) => draw(width, () => {}).slice())
    );
  }
  private expandable(body: Folding, tool: boolean | "always" = false) {
    let open = this.expanded;
    this.toggles.push((value) => {
      open = value;
    });
    this.addChild(
      new MouseRegion(
        this.block((width, mark) =>
          body(
            tool && (open || tool === "always") && this.copy
              ? detailWidth(width)
              : width,
            open,
            mark,
          ),
        ),
        (event) => {
          if (event.type !== "click" || event.button !== "left") {
            return;
          }
          this.copy?.dismissPicker();
          open = !open;
          this.redraw();
          return { handled: true };
        },
      ),
    );
  }

  toggle() {
    this.copy?.dismissPicker();
    this.expanded = !this.expanded;
    this.toggles.forEach((set) => set(this.expanded));
    this.redraw();
  }

  user(text: string, self = false) {
    this.intent?.close();
    this.group = undefined;
    const spaced = this.children.at(-1)?.endsWithGap;
    const block = parseSkillBlock(text);
    const skill =
      block &&
      /^[\w.-]+$/.test(block.name) &&
      block.content.startsWith("References are relative to ")
        ? block
        : undefined;
    const render = (width: number, open: boolean) => {
      const display =
        skill && !open
          ? `/skill:${skill.name} ${skill.userMessage ?? ""}`
          : text;
      const rows = wrapTextWithAnsi(clean(display), width - 4).map(
        (line, i) => {
          const row = self
            ? paint("handoff", (i ? "   " : " ↻ ") + line)
            : (i ? "   " : ` ${paint("accent", "›")} `) + line;
          return monochrome
            ? row
            : styleText(
                row + " ".repeat(Math.max(0, width - visibleWidth(row))),
                { bg: palette.panel, fg: palette.text },
                "truecolor",
              );
        },
      );
      if (skill && !open) {
        rows.push(
          paint(
            "muted",
            truncateToWidth("   … click for skill instructions", width),
          ),
        );
      }
      return spaced ? rows : ["", ...rows];
    };
    if (skill) {
      this.expandable(render);
    } else {
      this.addChild(lines((width) => render(width, true)));
    }
  }

  delta(text: string) {
    if (!text) {
      return;
    }
    if (!this.partial) {
      this.addChild(this.stream);
    }
    this.partial += text;
    this.streaming.setText(clean(this.partial));
  }

  endDelta() {
    if (this.partial) {
      this.removeChild(this.stream);
    }
    this.partial = "";
    this.streaming.setText("");
  }

  prose(text: string, reply: string | null = text) {
    if (!text.trim()) {
      return;
    }
    this.group = undefined;
    const source = clean(text);
    if (source.includes("![")) {
      this.lastImageReply = source;
    }
    for (const section of sections(text, reply)) {
      const { draw, foldable } = section;
      if (foldable) {
        this.expandable(draw);
      } else {
        this.addChild(this.block((width, mark) => draw(width, true, mark)));
      }
    }
  }

  tool(
    id: string,
    name: string,
    args: { command?: unknown; description?: unknown },
  ) {
    const call = toolCall(name, args);
    if (this.intent && call.name === "bash") {
      return this.expandable(this.intent.add(id, call, args.description), true);
    }
    this.intent?.register(id, call);
    this.calls.set(id, call);
    if (call.name !== "bash") {
      this.group = undefined;
    }
    if (!this.group) {
      const calls: Array<Call> = [];
      this.group = { calls };
      this.expandable(
        (width, open, mark) => renderCalls(calls, width, open, mark),
        true,
      );
    }
    this.group.calls.push(call);
    if (call.name !== "bash") {
      this.group = undefined;
    }
  }

  result(
    id: string,
    text: string,
    failed: boolean,
    question = false,
    details?: unknown,
    name = "bash",
  ) {
    if (this.intent?.result(id, name, text, failed, details)) {
      return;
    }
    const call = this.calls.get(id);
    if (!call || this.intent?.rejects(id, name, call)) {
      if (this.intent) {
        this.note("Unmatched tool result · input unavailable", true);
        return;
      }
      this.note(text || "Tool result", failed);
      return;
    }
    if (call.name === "question" && !question) {
      call.name = "bash";
      call.label = "bash";
    }
    call.output = clean(text);
    call.outputCopy = outputSource(name, text, details);
    call.failed = failed;
    this.calls.delete(id);
  }

  picture(pic: Picture) {
    this.group = undefined;
    this.hasPictures = true;
    const image = transcriptImage(pic, this.demo, () => this.viewportRows);
    const source: Source = { kind: "Image", value: pic };
    this.addChild(
      this.copy?.block((width, mark) => {
        mark(0, source);
        return [rail, ...image.render(width)];
      }) ?? image,
    );
  }

  edit(render: Drawing) {
    this.group = undefined;
    this.addChild(this.block(render));
  }

  /** A command that the user ran. Its copy buttons are there even if it is folded. */
  ran(draw: Folding) {
    this.group = undefined;
    this.expandable(draw, "always");
  }

  modelEdit(receipt: ModelReceipt) {
    this.group = undefined;
    this.addChild(receipt);
    this.pendingReceipt = receipt;
  }

  modelSaved(text: string) {
    const last = this.pendingReceipt;
    if (last && !last.notice) {
      last.notice = text;
      return;
    }
    // Equal token counts or unavailable measurements produce no edit event.
    const receipt = new ModelReceipt();
    receipt.notice = text;
    this.modelEdit(receipt);
  }

  retryEnded(text: string) {
    // Pi repeats the final failed attempt in auto_retry_end.
    if (this.lastError?.text !== text) {
      this.note(text, true);
    }
  }

  note(text: string, error = false) {
    this.group = undefined;
    if (error) {
      if (this.lastError?.text === text) {
        this.lastError.count++;
        return;
      }
      const entry = { text, count: 1 };
      const message = (monochrome ? "! " : "") + clean(text);
      this.addChild(
        lines((width) => {
          const count =
            entry.count > 1 ? paint("muted", ` · ×${entry.count}`) : "";
          const rows = wrapTextWithAnsi(
            paint("error", message) + count,
            width - 4,
          );
          return [rail, ...rows.map((line, i) => (i ? indent : branch) + line)];
        }),
      );
      this.lastError = entry;
      return;
    }
    this.addChild(
      lines((width) =>
        wrapTextWithAnsi(clean(text), width - 2).map((line) =>
          paint("muted", ` ${line}`),
        ),
      ),
    );
  }

  reloaded(restored: boolean, elapsedMs: number) {
    this.group = undefined;
    const timing =
      Number.isFinite(elapsedMs) && elapsedMs >= 0
        ? ` in ${(elapsedMs / 1000).toFixed(1)}s`
        : "";
    const label = restored ? "Session restored" : "Reloaded TypeScript";
    this.addChild(
      lines((width) => {
        const icon =
          (restored ? paint("dim", " ╰─ ") : "    ") + paint("success", "♻️");
        const full = ` ${label}${timing}`;
        const short = ` ${restored ? "Restored" : "Reloaded"}${timing}`;
        return [
          restored ? rail : "",
          truncateToWidth(
            icon +
              paint("muted", visibleWidth(icon + full) <= width ? full : short),
            width,
          ),
          "",
        ];
      }),
      true,
    );
  }

  finish(outcome: Outcome, elapsed: number) {
    this.endDelta();
    this.intent?.close(
      outcome === "interrupted"
        ? "Interrupted · no completed result"
        : undefined,
    );
    this.group = undefined;
    for (const call of this.calls.values()) {
      call.failed = true;
      call.output = "No completed result";
    }
    this.calls.clear();
    const label = {
      completed: "Worked for",
      failed: "Failed after",
      interrupted: "Interrupted after",
      truncated: "Reply cut short after",
    }[outcome];
    const mark =
      outcome === "completed"
        ? paint("success", "✓")
        : outcome === "interrupted"
          ? paint("warning", "■")
          : paint("error", "✗");
    const duration =
      elapsed < 60
        ? `${elapsed.toFixed(1)}s`
        : `${Math.floor(elapsed / 60)}m ${String(Math.floor(elapsed % 60)).padStart(2, "0")}s`;
    this.addChild(
      lines((width) => [
        rail,
        truncateToWidth(
          paint("dim", " ╰─ ") + mark + paint("muted", ` ${label} ${duration}`),
          width,
        ),
      ]),
    );
  }
}
