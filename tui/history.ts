import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import type { Sample } from "../src/context/retained-series.ts";
import { present } from "../src/values.ts";
import { plot, slots } from "./history-plot.ts";
import { paint } from "./view-style.ts";

export type Series = {
  samples: Array<Sample>;
  pending: { checkpoint: boolean; edit: boolean };
};
type Span = { start: number; end: number };
const count = (n: number) => n.toLocaleString("en-US");
const label = (s: Span) =>
  `#${s.start + 1}` + (s.end > s.start + 1 ? `..${s.end}` : "");
function bucket(rows: Array<Sample>, start: number, end: number) {
  let high = -1,
    low = Infinity,
    peak = start,
    missing = 0,
    edit = false,
    checkpoint = false;
  for (let i = start; i < end; i++) {
    const s = present(rows[i]);
    edit ||= s.edit;
    checkpoint ||= s.checkpoint;
    if (s.input === null) {
      missing++;
      continue;
    }
    low = Math.min(low, s.input);
    if (s.input > high) {
      high = s.input;
      peak = i;
    }
  }
  return { start, end, high, low, peak, missing, edit, checkpoint };
}
export type Bin = ReturnType<typeof bucket>;
function group(rows: Array<Sample>, span: Span, width: number) {
  const n = span.end - span.start,
    m = Math.min(n, width);
  const edge = (i: number) => span.start + Math.floor((i * n) / m);
  return Array.from({ length: m }, (_, i) =>
    bucket(rows, edge(i), edge(i + 1)),
  );
}
function narrowGroup(b: Bin, index: number) {
  const values = b.high < 0 ? "Unknown" : count(b.low) + ".." + count(b.high);
  const peak = b.high < 0 ? "" : " Peak #" + (b.peak + 1);
  return [
    label(b) + " " + values,
    "#" + (index + 1) + peak + "  " + b.missing + " missing",
  ];
}
function details(b: Bin, index: number, s: Sample, narrow: boolean) {
  if (b.end - b.start > 1) {
    if (narrow) {
      return narrowGroup(b, index);
    }
    return [
      `${label(b)}   ${b.high < 0 ? "Unknown" : count(b.low) + ".." + count(b.high)}   ${b.missing} missing`,
      `Zoom to #${index + 1}${b.high >= 0 ? "   Peak #" + (b.peak + 1) : ""}   All ${b.end - b.start} kept`,
    ];
  }
  const change =
    s.change === null
      ? "not compared"
      : `${s.change > 0 ? "+" : ""}${count(s.change)} vs #${index}`;
  const input = s.input === null ? "Unknown" : count(s.input);
  return [
    narrow
      ? `${label(b)} ${input} ${change}`
      : `${label(b)}   ${input} input   ${change}`,
    s.link
      ? narrow
        ? "Nearby result · cause unknown"
        : "One working result nearby · not proof of cause"
      : "No single result to open here",
  ];
}
function scale(max: number) {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(max)));
  return Math.ceil(max / step) * step;
}
function legend(narrow: boolean, waiting: string) {
  if (narrow) {
    return [
      "C checkpoint  E edit  ? missing",
      waiting
        ? `Next: ${waiting} · partial · not time`
        : "Partial marks · order, not time",
    ];
  }
  return [
    "C checkpoint   E saved edit   ? missing input",
    waiting
      ? "After last reading: " + waiting + " · partial marks · not time"
      : "Marks may be incomplete · order, not time",
  ];
}
function note(b: Bin | undefined, narrow: boolean) {
  if (!b) {
    return "";
  }
  if (b.end > b.start + 1) {
    return narrow
      ? `◆ low/high · ${b.end - b.start} kept · ┃ range`
      : "◆ low/high   ┃ range, not a path";
  }
  if (narrow && b.checkpoint && b.edit) {
    return "Checkpoint + edit before " + label(b);
  }
  const events = [
    b.checkpoint ? "Checkpoint" : "",
    b.edit ? "Edit recorded" : "",
  ].filter(Boolean);
  return events.length ? events.join(" · ") + " before " + label(b) : "";
}
function actionFor(b: Bin, s: Sample) {
  return b.end - b.start > 1 ? "Enter Zoom" : s.link ? "Enter Preview" : "";
}
export class History {
  private stack: Array<Span> = [];
  private span: Span;
  private index: number;
  private bins: Array<Bin> = [];
  private columns = 0;
  private layout: ReturnType<typeof slots> = [];
  private readonly top: number;
  private hits: Array<{ x: number; end: number; key: string }> = [];
  private width = 0;
  private height = 0;
  private graphEnd = 0;
  private readonly ticks = new Map<number, number>();
  private get compact() {
    return this.width < 34 || this.height < 14;
  }
  private step(key: string) {
    if (this.height < 4 || this.span.end <= this.span.start) {
      return;
    }
    if (key === "home") {
      this.index = this.span.start;
    } else if (key === "end") {
      this.index = this.span.end - 1;
    } else if (key === "left" || key === "right") {
      this.index = Math.max(
        this.span.start,
        Math.min(this.span.end - 1, this.index + (key === "left" ? -1 : 1)),
      );
    }
  }
  private get focus() {
    return this.bins.findIndex(
      (b) => b.start <= this.index && this.index < b.end,
    );
  }
  constructor(
    readonly series: Series,
    private readonly filter: string,
  ) {
    const n = series.samples.length;
    this.span = { start: 0, end: n };
    this.index = n - 1;
    this.top = scale(
      series.samples.reduce((v, s) => Math.max(v, s.input ?? 0), 1),
    );
  }
  private select(i: number) {
    const b = this.bins[i];
    if (b && i !== this.focus) {
      this.index = b.peak;
    }
  }
  private push(span: Span) {
    this.span = span;
    this.columns = 0;
    this.bins = [];
  }
  private back() {
    const parent = this.stack.pop();
    if (!parent) {
      return "back";
    }
    this.push(parent);
    return;
  }
  key(key: string): string | undefined {
    if (key === "escape") {
      return this.back();
    }
    if (this.compact) {
      this.step(key);
      return;
    }
    const b = this.bins[this.focus];
    if (!b) {
      return;
    }
    switch (key) {
      case "left":
        this.select(this.focus - 1);
        break;
      case "right":
        this.select(this.focus + 1);
        break;
      case "home":
        this.index = this.span.start;
        break;
      case "end":
        this.index = this.span.end - 1;
        break;
      case "enter": {
        if (b.end - b.start > 1) {
          this.stack.push(this.span);
          this.push({ start: b.start, end: b.end });
        } else if (this.series.samples[this.index]?.link) {
          return `preview:${this.index + 1}`;
        }
        break;
      }
    }
    return;
  }
  mouse(e: TuiMouseEvent) {
    if (e.width !== this.width || e.height !== this.height) {
      return;
    }
    if (e.wheelDelta) {
      return this.key(e.wheelDelta < 0 ? "left" : "right");
    }
    if (e.type !== "click" || e.button !== "left") {
      return;
    }
    if (e.y === this.height - 1) {
      return this.key(
        this.hits.find((t) => t.x <= e.x && e.x < t.end)?.key ?? "",
      );
    }
    if (e.y >= 4 && e.y < this.graphEnd) {
      this.select(this.columnAt(e));
    }
    return;
  }
  private columnAt(e: TuiMouseEvent) {
    const tick = e.y === this.graphEnd - 1 ? this.ticks.get(e.x) : undefined;
    return (
      tick ??
      this.layout.findIndex((slot) => slot.left <= e.x && e.x < slot.right)
    );
  }
  private footer(action: string) {
    const narrow = this.width < 44;
    let line = "";
    this.hits = [];
    for (const [key, text] of [
      ["escape", narrow ? "Esc" : "Esc Back"],
      ["enter", action],
      ["left", "←"],
      ["right", "→"],
      ["home", "Home"],
      ["end", "End"],
    ] as const) {
      if (!text) {
        continue;
      }
      const x = visibleWidth(line);
      line +=
        (key === "enter" ? paint("accent", text) : text) +
        (narrow ? " " : "  ");
      this.hits.push({ x, end: x + visibleWidth(text), key });
    }
    return line;
  }
  private small(width: number, height: number) {
    this.bins = [];
    this.columns = 0;
    this.hits = [];
    if (height < 4) {
      return [truncateToWidth("Resize to 34×14 · Esc Back", width)];
    }
    const s = this.series.samples[this.index];
    const input = s?.input;
    return [
      "History",
      s ? "#" + (this.index + 1) : "Empty",
      typeof input === "number" ? count(input) : "?",
      "←→  Esc",
    ].map((t) => truncateToWidth(t, width));
  }
  private selection(b: Bin, s: Sample, narrow: boolean) {
    const [value, description] = details(b, this.index, s, narrow);
    return [paint("accent", value ?? ""), paint("muted", description ?? "")];
  }
  private reset(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.graphEnd = 0;
    this.ticks.clear();
  }
  render(width: number, height: number) {
    this.reset(width, height);
    if (this.compact) {
      return this.small(width, height);
    }
    const { samples, pending } = this.series;
    if (this.columns !== width - 8) {
      this.columns = width - 8;
      this.bins = group(samples, this.span, this.columns);
      this.layout = slots(this.columns, this.bins.length);
    }
    const b = this.bins[this.focus],
      s = samples[this.index];
    const narrow = width < 56;
    const title = s
      ? `Retained ${label(this.span)} of ${samples.length}`
      : "Retained";
    const lines = [
      paint(
        "text",
        narrow ? `History ${title.replace(" of ", "/")}` : `History   ${title}`,
      ),
      paint(
        "muted",
        narrow
          ? `${this.filter}  Input+cache`
          : `Input incl. cache · response # · ${this.filter}`,
      ),
    ];
    let action = "";
    if (b && s) {
      lines.push(
        ...this.selection(b, s, narrow),
        ...plot(
          this.bins,
          this.layout,
          this.focus,
          height - 12,
          this.ticks,
          this.top,
          width - 1,
        ),
      );
      this.graphEnd = lines.length;
      action = actionFor(b, s);
    } else {
      lines.push("No retained readings");
    }
    const waiting = (pending.checkpoint ? "C" : "") + (pending.edit ? "E" : "");
    while (lines.length < height - 4) {
      lines.push("");
    }
    lines.push(
      ...legend(narrow, waiting).map((line) => paint("muted", line)),
      paint("warning", note(b, narrow)),
      this.footer(action),
    );
    return lines.map((line) => truncateToWidth(line, width));
  }
}
