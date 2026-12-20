import type { Outcome } from "./run.ts";
import { padPreview, pngPreview } from "./bitmap.ts";
import { accent, monochrome } from "./activity.ts";
import {
  getMarkdownTheme,
  parseSkillBlock,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  ScrollView,
  getCapabilities,
  getCellDimensions,
  getImageDimensions,
  imageFallback,
  Image,
  Markdown,
  Marked,
  MouseRegion,
  rgbColor,
  stripTerminalSequences,
  styleText,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Component, TuiMouseEvent } from "@earendil-works/pi-tui";

export const palette = {
  dim: rgbColor(88, 88, 88),
  muted: rgbColor(160, 160, 160),
  accent: rgbColor(...accent),
  success: rgbColor(48, 220, 125),
  handoff: rgbColor(98, 205, 227),
  error: rgbColor(255, 92, 95),
  text: rgbColor(204, 204, 204),
};
export function paint(key: keyof typeof palette, text: string) {
  return monochrome ? text : styleText(text, { fg: palette[key] }, "truecolor");
}
export function clean(text: string) {
  return stripTerminalSequences(text).replaceAll(/(?!\n)\p{Cc}/gu, " ");
}
const rail = paint("dim", " │");
const branch = paint("dim", " ├─ ");
const indent = rail + "  ";
export type Picture = { type: "image"; data: string; mimeType: string };
export function image(
  pic: Picture,
  maxHeightCells = 6,
  demo = false,
  maxWidthCells = 64,
): Component {
  const size = getImageDimensions(pic.data, pic.mimeType);
  const theme = { fallbackColor: (text: string) => paint("muted", text) };
  if (!size?.widthPx || !size.heightPx) {
    return lines((width) => [
      truncateToWidth(paint("muted", imageFallback(pic.mimeType)), width),
    ]);
  }
  const fallback = new Image(
    pic.data,
    pic.mimeType,
    theme,
    { maxHeightCells, maxWidthCells },
    size,
  );
  let last = "",
    frame: ReadonlyArray<string> = [];
  const native: Component = {
    invalidate() {
      last = "";
      fallback.invalidate();
    },
    render(width) {
      const protocol = getCapabilities().images;
      if (!protocol) {
        return fallback.render(width);
      }
      const cell = getCellDimensions();
      const key = `${protocol}:${width}:${cell.widthPx}:${cell.heightPx}`;
      if (key === last) {
        return frame;
      }
      const cols = Math.max(1, Math.min(width - 2, maxWidthCells));
      const scale = Math.min(
        1,
        (cols * cell.widthPx) / size.widthPx,
        (maxHeightCells * cell.heightPx) / size.heightPx,
      );
      // A cell-rounded-up destination would stretch a small bitmap. Reserve
      // whole cells in Pi's layout, but omit Kitty's sizing controls at 1:1.
      const columns = Math.ceil(size.widthPx / cell.widthPx),
        rows = Math.ceil(size.heightPx / cell.heightPx);
      const bottom = rows * cell.heightPx - size.heightPx;
      const needsPad =
        protocol === "kitty" && scale === 1 && rows > 1 && bottom > 0;
      const data =
        needsPad && pic.mimeType === "image/png"
          ? padPreview(pic.data, size.widthPx, size.heightPx, bottom)
          : needsPad
            ? undefined
            : pic.data;
      // If padding is unavailable, fit within complete source rows instead.
      const exact = scale === 1 && !!data;
      const component = exact
        ? new Image(
            data,
            pic.mimeType,
            theme,
            { maxWidthCells: columns, maxHeightCells: rows },
            { widthPx: columns * cell.widthPx, heightPx: rows * cell.heightPx },
          )
        : new Image(
            pic.data,
            pic.mimeType,
            theme,
            {
              maxWidthCells,
              maxHeightCells: Math.max(
                1,
                Math.min(
                  maxHeightCells,
                  Math.floor(size.heightPx / cell.heightPx),
                ),
              ),
            },
            size,
          );
      frame = component.render(width).map((line) => {
        if (line.startsWith("\u001b_G")) {
          // On very thin images let Kitty infer the sub-cell axis instead of
          // forcing the shorter side to occupy at least one complete cell.
          return line.replace(/,c=(\d+),r=(\d+)/, (_, c, r) => {
            if (exact) {
              return "";
            }
            if (Number(c) * cell.widthPx > size.widthPx) {
              return `,r=${r}`;
            }
            if (Number(r) * cell.heightPx > size.heightPx) {
              return `,c=${c}`;
            }
            return `,c=${c},r=${r}`;
          });
        }
        if (line.includes("\u001b]1337;")) {
          return line.replace(
            /;width=\d+;/,
            `;width=${Math.max(1, Math.floor(size.widthPx * scale))}px;`,
          );
        }
        return line ? fallback.render(width)[0]! : line;
      });
      last = key;
      return frame;
    },
  };
  if (
    (demo || (process.platform === "win32" && process.env.WT_SESSION)) &&
    !monochrome &&
    pic.mimeType === "image/png" &&
    !getCapabilities().images &&
    getCapabilities().trueColor
  ) {
    return pngPreview(pic.data, maxHeightCells, native, maxWidthCells);
  }
  return native;
}

export function transcriptImage(
  pic: Picture,
  demo = false,
  viewportRows?: () => number | undefined,
): Component {
  let preview: Component | undefined;
  let height = 0;
  return {
    invalidate: () => preview?.invalidate(),
    render(width) {
      if (width < 6) {
        return [];
      }
      // Leave room for a caption or status line. Pi fits the aspect ratio
      // within the remaining text column and caches by width, not height.
      const allocated = viewportRows?.();
      const rows = allocated === undefined ? 15 : Math.max(1, allocated - 1);
      if (!preview || rows !== height) {
        height = rows;
        preview = image(pic, rows, demo, Infinity);
      }
      return preview.render(width - 4).map((row) => indent + row);
    },
  };
}

export function lines(render: (width: number) => Array<string>): Component {
  return {
    render: (width) => (width < 6 ? [] : render(width)),
    invalidate() {},
  };
}

// Pi caches rendered Markdown by text and width. Reuse the styled copy during
// activity frames, without mutating Pi's rows or changing Markdown layout.
class Reply extends Markdown {
  private previous?: ReadonlyArray<string>;
  private styled: ReadonlyArray<string> = [];
  constructor(private source: string) {
    super(source, 0, 0, getMarkdownTheme());
  }
  override setText(text: string) {
    this.source = text;
    super.setText(text);
  }
  override render(width: number) {
    const rows = super.render(width);
    if (rows !== this.previous) {
      this.previous = rows;
      this.styled = monochrome
        ? rows.map((line) => stripTerminalSequences(line))
        : tableGrid(rows, this.source);
    }
    return this.styled;
  }
}

// Pi emits unstyled GFM borders. Use the top rule as a column ruler: a
// literal │ inside a (possibly wide or ANSI-styled) cell is not a separator.
function tableGrid(rows: ReadonlyArray<string>, source: string) {
  if (!rows.some((row) => row.startsWith("┌"))) {
    return rows;
  }
  // A literal diagram can have the same shape as a grid. Prefer leaving an
  // ambiguous outline unstyled over painting the user's artwork.
  const literal = new Set(
    source.includes("┌") ? source.split("\n").map((line) => line.trim()) : [],
  );
  const output = rows.slice();
  for (let i = 0; i < rows.length; i++) {
    const top = rows[i]!.trimEnd();
    if (!/^┌─{3,}(?:┬─{3,})*┐$/.test(top) || literal.has(top)) {
      continue;
    }
    const separator = top
      .replace("┌", "├")
      .replaceAll("┬", "┼")
      .replace("┐", "┤");
    const bottom = top.replace("┌", "└").replaceAll("┬", "┴").replace("┐", "┘");
    const columns = new Set(Array.from(top.matchAll(/[┌┬┐]/g), (m) => m.index));
    const block: Array<string> = [];
    let divided = false;
    for (let j = i; j < rows.length; j++) {
      const row = rows[j]!;
      const rule = row.trimEnd();
      if (j === i || rule === separator || rule === bottom) {
        block.push(paint("dim", rule) + row.slice(rule.length));
        if (rule === separator) {
          divided = true;
        }
        if (rule === bottom) {
          if (divided) {
            block.forEach((line, offset) => {
              output[i + offset] = line;
            });
          }
          i = j;
          break;
        }
        continue;
      }
      if (!row.startsWith("│") || !rule.endsWith("│")) {
        break;
      }
      let from = 0,
        column = 0,
        count = 0;
      const line = row.replaceAll("│", (bar, index: number) => {
        column += visibleWidth(row.slice(from, index));
        from = index + 1;
        const border = columns.has(column);
        column++;
        if (!border) {
          return bar;
        }
        count++;
        return paint("dim", bar);
      });
      if (count !== columns.size) {
        break;
      }
      block.push(line);
    }
  }
  return output;
}

// Record heights during Pi's normal render; never re-render images to measure them.
class Block implements Component {
  rows = 0;
  previous = 0;
  constructor(readonly child: Component) {}
  render(width: number) {
    const frame = this.child.render(width);
    this.rows = frame.length;
    return frame;
  }
  invalidate() {
    this.child.invalidate();
  }
  handleMouse(event: TuiMouseEvent) {
    return this.child.handleMouse?.(event);
  }
}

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
  private viewportRows?: number;
  private hasPictures = false;
  liveTail?: Component;

  override render(width: number) {
    const rows = super.render(width);
    const tail = this.liveTail?.render(width);
    return tail?.length ? rows.concat(tail) : rows;
  }

  override addChild(child: Component) {
    super.addChild(new Block(child));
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
  private calls = new Map<string, Call>();

  constructor(
    private redraw: () => void,
    private demo = false,
  ) {
    super();
  }

  override clear() {
    super.clear();
    this.hasPictures = false;
    this.lastImageReply = "";
    this.calls.clear();
    this.toggles.length = 0;
    this.group = undefined;
    this.partial = "";
    this.streaming.setText("");
    this.expanded = false;
  }

  private expandable(body: (width: number, open: boolean) => Array<string>) {
    let open = this.expanded;
    this.toggles.push((value) => {
      open = value;
    });
    this.addChild(
      new MouseRegion(
        lines((width) => body(width, open)),
        (event) => {
          if (event.type !== "click" || event.button !== "left") {
            return;
          }
          open = !open;
          this.redraw();
          return { handled: true };
        },
      ),
    );
  }

  toggle() {
    this.expanded = !this.expanded;
    this.toggles.forEach((set) => set(this.expanded));
    this.redraw();
  }

  user(text: string, self = false) {
    this.group = undefined;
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
                { bg: rgbColor(38, 38, 38) },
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
      return ["", ...rows];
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

  prose(text: string) {
    if (!text.trim()) {
      return;
    }
    this.group = undefined;
    const source = clean(text);
    if (source.includes("![")) {
      this.lastImageReply = source;
    }
    if (!/^ {0,3}(```|~~~)/m.test(source)) {
      return this.markdown(source, false);
    }
    // Split only top-level long fences. Keep surrounding prose (including conclusions)
    // visible, and let the native Markdown renderer lay out each section.
    let prose = "";
    for (const token of new Marked().lexer(source)) {
      if (token.type === "code" && token.text.split("\n").length > 10) {
        this.markdown(prose, false);
        this.markdown(token.raw, true);
        prose = "";
      } else {
        prose += token.raw;
      }
    }
    this.markdown(prose, false);
  }

  private markdown(text: string, foldable: boolean) {
    if (!text.trim()) {
      return;
    }
    const markdown = new Reply(text);
    const render = (width: number, open: boolean) => {
      const rendered = markdown.render(width - 4);
      const fold = foldable && !open && rendered.length > 8;
      const body = (fold ? rendered.slice(0, 8) : rendered).map(
        (line, i) => (i ? indent : branch) + line,
      );
      if (fold) {
        body.push(
          indent +
            paint(
              "muted",
              truncateToWidth(
                `… ${rendered.length - 8} more lines · click to expand`,
                width - 4,
              ),
            ),
        );
      }
      return [rail, ...body];
    };
    if (foldable) {
      this.expandable(render);
    } else {
      this.addChild(lines((width) => render(width, true)));
    }
  }

  tool(
    id: string,
    name: string,
    args: { command?: unknown; description?: unknown },
  ) {
    const call: Call = {
      label: clean(
        typeof args?.description === "string" ? args.description : name,
      ),
      command: clean(
        typeof args?.command === "string"
          ? args.command
          : (JSON.stringify(args) ?? ""),
      ),
      name,
    };
    this.calls.set(id, call);
    if (name !== "bash") {
      this.group = undefined;
    }
    if (!this.group) {
      const calls: Array<Call> = [];
      this.group = { calls };
      this.expandable((width, open) => renderCalls(calls, width, open));
    }
    this.group.calls.push(call);
    if (name !== "bash") {
      this.group = undefined;
    }
  }

  result(id: string, text: string, failed: boolean) {
    const call = this.calls.get(id);
    if (!call) {
      this.note(text || "Tool result", failed);
      return;
    }
    call.output = clean(text);
    call.failed = failed;
    this.calls.delete(id);
  }

  picture(pic: Picture) {
    this.group = undefined;
    this.hasPictures = true;
    this.addChild(transcriptImage(pic, this.demo, () => this.viewportRows));
  }

  edit(render: (width: number) => Array<string>) {
    this.group = undefined;
    this.addChild(lines(render));
  }

  note(text: string, error = false) {
    this.group = undefined;
    this.addChild(
      lines((width) =>
        wrapTextWithAnsi(clean(text), width - 2).map((line) =>
          paint(error ? "error" : "muted", ` ${line}`),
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
    const label = restored
      ? "Reloaded TypeScript · session restored"
      : "Reloaded TypeScript";
    const icon =
      (restored ? paint("dim", " ╰─ ") : "    ") + paint("success", "♻");
    this.addChild(
      lines((width) => {
        const full = ` ${label}${timing}`;
        const short = ` ${restored ? "Restored" : "Reloaded"}${timing}`;
        return [
          truncateToWidth(
            icon +
              paint("muted", visibleWidth(icon + full) <= width ? full : short),
            width,
          ),
        ];
      }),
    );
  }

  finish(outcome: Outcome, elapsed: number) {
    this.endDelta();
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
    const ok = outcome === "completed";
    const icon = ok ? paint("success", "✓") : paint("error", "✗");
    const duration =
      elapsed < 60
        ? `${elapsed.toFixed(1)}s`
        : `${Math.floor(elapsed / 60)}m ${String(Math.floor(elapsed % 60)).padStart(2, "0")}s`;
    this.addChild(
      lines((width) => [
        rail,
        truncateToWidth(
          paint("dim", " ╰─ ") + icon + paint("muted", ` ${label} ${duration}`),
          width,
        ),
      ]),
    );
  }
}

type Call = {
  name: string;
  command: string;
  label: string;
  output?: string;
  failed?: boolean;
};
function renderCalls(calls: Array<Call>, width: number, open: boolean) {
  const failed = calls.filter((c) => c.failed).length;
  const active = calls.find((c) => c.output === undefined);
  const title =
    active?.label ??
    (calls.length === 1
      ? calls[0]!.label
      : `Ran ${calls.length} shell commands`);
  const summary =
    paint("muted", title.replaceAll(/\s+/g, " ")) +
    (failed ? paint("muted", " · ") + paint("error", `${failed} failed`) : "");
  const result = [rail, branch + truncateToWidth(summary, width - 4)];
  for (const c of calls) {
    if (!open && !c.failed) {
      continue;
    }
    const prefix = c.name === "bash" ? "$ " : `${c.name} `;
    const command = prefix + c.command;
    const output = c.output ?? "Running…";
    const room = width - 4;
    const reason =
      !open && c.failed
        ? failurePreview(output, room, c.name === "bash")
        : undefined;
    if (reason) {
      for (const line of reason) {
        result.push(indent + paint("muted", line));
      }
    }
    const commandLines = open
      ? wrapTextWithAnsi(command, room)
      : [truncateToWidth(command.replaceAll(/\s+/g, " "), room)];
    for (const line of commandLines) {
      result.push(indent + paint("accent", line));
    }
    const body = reason ? [] : wrapTextWithAnsi(output, room);
    if (reason || (!open && body.length > 6)) {
      result.push(indent + truncateToWidth("… click for full output", room));
    }
    for (const line of open ? body : body.slice(-6)) {
      result.push(indent + paint("muted", line));
    }
  }
  return result;
}

// Pi appends the rejected arguments (sometimes an entire script) after the
// validation errors. For executed tools keep exit/timeout and the diagnostic tail.
function failurePreview(output: string, width: number, bash: boolean) {
  // A shell can itself print Pi-like validation messages. The last status
  // wins, including when a silent command produced nothing but that status.
  if (bash) {
    const start = output.lastIndexOf("\n\n");
    const status = start < 0 ? output : output.slice(start + 2);
    if (/^[^\n]+ · \d+\.\d+s$/.test(status)) {
      const head = wrapTextWithAnsi(status, width).slice(0, 3);
      if (start < 0) {
        return head;
      }
      const body = output.slice(0, start).trimEnd();
      const room = 6 - head.length;
      // Check source lines, not wrapped text: an unrelated continuation can
      // look identical to the beginning of a verifier diagnostic.
      let diagnostic: RegExpMatchArray | undefined;
      for (const match of body.matchAll(
        /^[ \t]*(?:FAIL(?:ED)?|ERROR|FATAL)\b[^\n]*/gim,
      )) {
        diagnostic = match;
      }
      if (diagnostic) {
        const fromFailure = wrapTextWithAnsi(
          body.slice(diagnostic.index),
          width,
        );
        if (fromFailure.length > room) {
          const detail = wrapTextWithAnsi(diagnostic[0], width).slice(
            0,
            Math.min(2, room - 1),
          );
          return [
            ...head,
            ...detail,
            ...fromFailure.slice(detail.length - room),
          ];
        }
      }
      return [...head, ...wrapTextWithAnsi(body, width).slice(-room)];
    }
  }
  if (/^(Validation failed|Invalid arguments) for tool /.test(output)) {
    return wrapTextWithAnsi(
      output.split("\n\nReceived arguments:", 1)[0]!,
      width,
    ).slice(0, 6);
  }
}
