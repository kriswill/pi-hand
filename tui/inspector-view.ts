import {
  sliceByColumn,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { Entry } from "../src/context/inspector.ts";
import { paint } from "./view-style.ts";
import { hiveRows } from "./hive-view.ts";
import type { CellHit, InspectorHit as Target } from "./hive-view.ts";

import { size } from "../src/values.ts";
import { working } from "./inspector-model.ts";
import type { InspectorModel } from "./inspector-model.ts";
import {
  actor,
  icon,
  listCost,
  listRule,
  sortLabel,
  form,
  emptyState,
  footer,
} from "./inspector-hints.ts";
import { helpRows } from "./inspector-help.ts";
import { drawRow, rowHits } from "./inspector-controls.ts";
import type { ControlRow } from "./inspector-controls.ts";
import { centeredPicture } from "./view-images.ts";
import { Preview } from "./inspector-preview.ts";
const dim = (s: string) => paint("dim", s);
const accent = (s: string) => paint("accent", s);
function fit(text: string, width: number) {
  if (width <= 0) {
    return "";
  }
  const clipped = truncateToWidth(text, width);
  return clipped + " ".repeat(Math.max(0, width - visibleWidth(clipped)));
}
function item(model: InspectorModel, i: number, width: number) {
  const index = model.rows[i];
  const e = index === undefined ? undefined : model.snapshot.entries[index];
  if (!e) {
    return " ".repeat(width);
  }
  const selected = i === model.position;
  const marker = selected ? accent("▌") : " ";
  const name = actor(e);
  const suffix = listCost(e, width);
  const prefix =
    name === "Other"
      ? fit(icon(e), 4)
      : paint(e.role === "user" ? "accent" : "muted", name.padEnd(4));
  const label = fit(e.title, width - 5 - visibleWidth(prefix) - suffix.length);
  const title = selected
    ? accent(label)
    : paint(e.omitted ? "muted" : "text", label);
  return `${marker} ${prefix} ${title} ${paint("muted", suffix)} `;
}

function frame(text: string, width: number) {
  return dim("│") + fit(text, width - 2) + dim("│");
}
function searchLabel(
  query: string,
  short: string,
  width: number,
  editing: boolean,
) {
  const available = width - visibleWidth(short) - 10;
  const length = visibleWidth(query);
  const tail =
    length > available
      ? "…" + sliceByColumn(query, length - available + 1, available - 1, true)
      : query;
  return editing || query
    ? accent(`/ ${tail}${editing ? "▏" : ""}`)
    : paint("muted", "/ Search");
}
function tabs(m: InspectorModel, width: number, targets: Array<Target>) {
  const { query, filter } = m.state;
  const filters = m.tabs;
  if (m.help) {
    return frame(accent(" Inspector shortcuts"), width);
  }
  if (m.snapshot.proposal) {
    return frame(accent(" Proposed summary · Not saved"), width);
  }
  if (m.state.expanded) {
    return frame(
      accent(` Preview · ${m.state.raw ? "Plain text" : "Formatted"}`),
      width,
    );
  }
  const short = accent(`[${filters[filter]}] ›`);
  const search = searchLabel(query, short, width, m.editing);
  const labels = filters.map((name, i) =>
    filter === i ? accent(`[${name}]`) : paint("muted", name),
  );
  const room = width - visibleWidth(search) - 6;
  const spacer =
    m.mapping && visibleWidth(labels.join("  ")) > room ? " " : "  ";
  const shown = visibleWidth(labels.join(spacer)) <= room ? labels : [short];
  const compact = shown.length === 1;
  let x = 2;
  for (const [index, label] of shown.entries()) {
    const end = x + visibleWidth(label);
    targets.push({ x, y: 2, end, action: compact ? "tab" : index });
    x = end + spacer.length;
  }
  x += 2 - spacer.length;
  const gap = m.mapping ? Math.max(3, width - x - visibleWidth(search)) : 3;
  targets.push({
    x: x + gap - 2,
    y: 2,
    end: x + gap - 2 + visibleWidth(search),
    action: "/",
  });
  return frame(` ${shown.join(spacer)}${" ".repeat(gap)}${search}`, width);
}
// Hit areas come from the controls themselves, never from displayed text.
function controlRow(
  row: ControlRow,
  y: number,
  width: number,
  targets: Array<Target>,
) {
  targets.push(...rowHits(row, 2).map((hit) => ({ ...hit, y })));
  return frame(" " + drawRow(row), width);
}
function compactHeat(m: InspectorModel, width: number) {
  if (!m.mapping) {
    return "";
  }
  const h = m.state.hive;
  const value = h.original ? m.entry?.originalTokens : m.entry?.tokens;
  return paint(
    "muted",
    `${h.original ? "Orig" : width > 40 ? "Working" : "Now"} ~${value ?? "?"}`,
  );
}
// How much is used, as on the prompt line.
function capacity(pct: number, hive: boolean) {
  const filled = Math.max(0, Math.min(20, Math.round(pct / 5)));
  const [full, empty] = hive ? ["█", "░"] : ["━", "─"];
  return (
    "   " +
    accent(full.repeat(filled)) +
    dim(empty.repeat(20 - filled)) +
    ` ${Math.round(pct)}%`
  );
}
const short = (n: number) =>
  n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 9950 ? 1 : 0)}k`;
// Beside Pi's number, never added to it: Pi has not seen these edits yet.
function since({ snapshot }: InspectorModel, brief = false) {
  const { uncounted = 0 } = snapshot;
  const n = Math.abs(uncounted);
  const size = brief ? short(n) : n.toLocaleString("en-US");
  return uncounted ? ` ${uncounted < 0 ? "−" : "+"}${size}` : "";
}
// The total in as many words as fit, and always the share that is used.
function totals(m: InspectorModel, room: number) {
  const { usage, percent } = m.snapshot;
  const share = percent === null ? "" : ` · ${Math.round(percent)}%`;
  const value = usage.replace(/ tokens$/, "").replace(" / ", `${since(m)} / `);
  const edits = `${m.edits} edit${m.edits === 1 ? "" : "s"}`;
  if (!usage.startsWith("~")) {
    return [`${value} · ${edits}`, value].find((t) => t.length <= room) ?? "";
  }
  const total = Number(usage.slice(1).split(" ")[0]?.replaceAll(",", ""));
  const brief = `~${short(total)}${since(m, true)}`;
  return (
    [
      `Pi estimate ${value} · ${edits}${share}`,
      `Pi est. ${value} · ${edits}${share}`,
      `Pi est. ${value}${share}`,
      `Pi est. ${brief}${share}`,
      brief + share,
    ].find((text) => visibleWidth(text) <= room) ?? share.slice(3)
  );
}
function summary(m: InspectorModel, width: number) {
  const at = m.rows.length ? m.position + 1 : 0;
  const { percent } = m.snapshot;
  const title = accent(m.mapping ? "◈ Hive" : "◈ Context");
  const left = title + (at ? `   ${at}/${m.rows.length}` : "");
  const bar = width >= 99 && percent !== null;
  const meter = bar ? capacity(percent, m.mapping) : "";
  const heat = width < 66 ? compactHeat(m, width) : "";
  const room =
    width -
    7 -
    visibleWidth(left + meter) -
    (heat ? visibleWidth(heat) + 3 : 0);
  const text = totals(m, room);
  // The bar already ends with the percentage.
  const usage = bar ? text.replace(/ · \d+%$/, "") : text;
  const right =
    [heat, usage && paint("muted", usage)].filter(Boolean).join("   ") + meter;
  return frame(
    ` ${fit(left, width - 4 - visibleWidth(right))}${right} `,
    width,
  );
}
const roles = new Map([
  ["user", "User"],
  ["assistant", "Assistant"],
  ["toolResult", "Tool result"],
  ["bashExecution", "Shell"],
  ["Private !!", "Private shell"],
  ["compactionSummary", "Checkpoint"],
  ["branchSummary", "Branch summary"],
  ["custom", "Extension"],
]);
function status(e: Entry, width: number, hive: boolean) {
  const permission = !e.actions
    ? "Protected"
    : e.actions === "r"
      ? "Restorable"
      : "Editable";
  const room = width - 3 - permission.length;
  const kind = form(e);
  const label = e.role === "Private !!" ? kind : "Working: " + kind;
  const estimate = hive ? undefined : working(e);
  const cost =
    estimate === undefined
      ? ""
      : " · ~" + estimate.toLocaleString("en-US") + " tokens";
  const text =
    [
      label + cost,
      label,
      "Working: " + kind.split(" · ")[0],
      kind,
      kind.split(" · ")[0] ?? kind,
    ].find((t) => visibleWidth(t) <= room) ?? kind;
  return (
    " " +
    fit(paint(e.omitted ? "warning" : "text", text), room) +
    " " +
    paint("muted", permission) +
    " "
  );
}
function detailTitle(e: Entry, role: string, hive: boolean) {
  return e.command || e.picture
    ? e.title
    : hive
      ? `${role} · ${e.title}`
      : role;
}
function wideList(inner: number, hive: boolean) {
  return hive
    ? Math.max(36, Math.min(44, Math.round(inner / 3)))
    : Math.min(49, Math.floor(inner * 0.38));
}
function missingDetail(m: InspectorModel, width: number) {
  if (m.rows.length) {
    return [
      fit(
        m.state.id ? " Selection hidden by filter" : " Selection unavailable",
        width,
      ),
      fit(" Choose a row or go back", width),
    ];
  }
  return [
    fit(" No matches in " + m.tab, width),
    fit(
      m.state.query ? " Esc to clear search" : " Tab to change filter",
      width,
    ),
  ];
}
function sourceSize(e: Entry) {
  return (e.summary || e.omitted ? "Source " : "") + size(e.bytes);
}
function detail(
  m: InspectorModel,
  width: number,
  total: number,
  height: number,
) {
  const e = m.entry;
  if (!e) {
    return missingDetail(m, width);
  }
  const role = roles.get(e.role) ?? e.role;
  const title = detailTitle(e, role, m.mapping);
  const time = e.time
    ? new Date(e.time).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";
  const progress =
    total > height
      ? `${m.state.offset + 1}–${m.state.offset + height}/${total}`
      : "";
  const meta = [
    e.command ? role : "",
    sourceSize(e),
    time,
    m.state.raw ? "Plain" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const first = ` ${icon(e)} ${accent(title)}`;
  const room = width - 2 - visibleWidth(first);
  const full = [meta, progress].filter(Boolean).join("  ");
  const compact = [sourceSize(e), progress].filter(Boolean).join("  ");
  const suffix = m.mapping
    ? width > 48 && visibleWidth(meta + progress) + 33 < width
      ? full
      : progress
    : ([full, compact].find((s) => visibleWidth(s) <= room) ?? progress);
  const label =
    fit(first, width - 2 - visibleWidth(suffix)) +
    " " +
    paint("muted", suffix) +
    " ";
  const draft = `Output ${size(e.bytes)} → ${size(Buffer.byteLength(m.snapshot.proposal))}`;
  return [
    label,
    m.snapshot.proposal
      ? fit(" " + paint("accent", draft), width)
      : status(e, width, m.mapping),
  ];
}
function empty(m: InspectorModel, width: number, height: number) {
  const messages = emptyState(m);
  const start = Math.floor((height - 2) / 2);
  return Array.from({ length: height }, (_, i) => {
    const text = messages[i - start] ?? "";
    const pad = " ".repeat(
      Math.max(1, Math.floor((width - 2 - visibleWidth(text)) / 2)),
    );
    return frame(pad + paint(i === start ? "text" : "muted", text), width);
  });
}
function bar(i: number, offset: number, total: number, height: number) {
  if (total <= height) {
    return " ";
  }
  const length = Math.max(1, Math.round((height * height) / total));
  const start = Math.round((offset / (total - height)) * (height - length));
  return i >= start && i < start + length ? accent("┃") : dim("│");
}
export function layout(
  width: number,
  height: number,
  expanded: boolean,
  hive = false,
) {
  const inner = width - 2;
  const span = height - 8;
  const stacked = width < 85 && !expanded;
  const list = expanded ? 0 : stacked ? inner : wideList(inner, hive);
  const count = expanded
    ? 0
    : stacked
      ? Math.max(1, Math.floor((span - 1) / (hive ? 2 : 3)))
      : span;
  const detailWidth = stacked || expanded ? inner : inner - list - 1;
  const gap = height >= 22 ? 1 : 0;
  const top = 5 + gap + (stacked ? count + 1 : 0);
  return {
    inner,
    gap,
    stacked,
    list,
    count,
    detailWidth,
    top,
    body: height - top - 5,
  };
}
export class InspectorView {
  readonly preview = new Preview();
  private photoCache?: {
    key: string;
    render: ReturnType<typeof centeredPicture>;
  };
  private picture(m: InspectorModel, width: number, height: number) {
    const e = m.entry;
    if (!e?.picture) {
      this.photoCache = undefined;
      return;
    }
    const key = JSON.stringify([e.id, width, height]);
    if (this.photoCache?.key !== key) {
      this.photoCache = {
        key,
        render: centeredPicture(e.picture, width, height),
      };
    }
    return this.photoCache.render();
  }
  private readonly targets: Array<Target> = [];
  hit(x: number, y: number) {
    return this.targets.find((t) => t.y === y && x >= t.x && x < t.end)?.action;
  }
  readonly cells: Array<CellHit> = [];
  cellAt(x: number, y: number) {
    return this.cells.find((hit) => hit.x === x && hit.y === y)?.position;
  }
  start = 0;
  total = 0;
  render(m: InspectorModel, width: number, height: number) {
    this.targets.length = 0;
    this.cells.length = 0;
    if (width < 34 || height < 14) {
      return [truncateToWidth("Resize to 34×14 · Esc closes", width)];
    }
    const grid = layout(width, height, m.full, m.mapping);
    const rule = (join: string) =>
      dim(
        grid.stacked || m.full
          ? "─".repeat(grid.inner)
          : "─".repeat(grid.list) + join + "─".repeat(grid.detailWidth),
      );
    this.targets.push({ x: 2, y: 0, end: 2 + sortLabel(m), action: "z" });
    const rows = [
      listRule(m, width),
      summary(m, width),
      tabs(m, width, this.targets),
      dim("├") + rule("┬") + dim("┤"),
    ];
    if (m.help) {
      rows.push(
        ...helpRows(m, width - 4, height - 8).map((line) =>
          frame(" " + line, width),
        ),
      );
    } else if (!m.rows.length && !m.mapping) {
      rows.push(...empty(m, width, height - 8));
    } else {
      rows.push(...this.panes(m, width, grid));
    }
    while (rows.length < height - 4) {
      rows.push(frame("", width));
    }
    const [primary = [], secondary = []] = footer(m, width - 4);
    const tail =
      !m.mapping && width > 45 ? " Edit your context. Keep your history. " : "";
    rows.push(
      dim("├") + rule("┴") + dim("┤"),
      controlRow(primary, height - 3, width, this.targets),
      m.notice
        ? frame(" " + m.notice, width)
        : controlRow(secondary, height - 2, width, this.targets),
      dim("╰──") +
        paint("muted", tail) +
        dim("─".repeat(width - 4 - tail.length) + "╯"),
    );
    return rows;
  }
  private panes(
    m: InspectorModel,
    width: number,
    g: ReturnType<typeof layout>,
  ) {
    this.start = Math.max(
      0,
      Math.min(m.position - Math.floor(g.count / 2), m.rows.length - g.count),
    );
    const list = m.mapping
      ? hiveRows(m, g.list, g.count, this.cells, this.targets)
      : Array.from({ length: g.count }, (_, i) =>
          item(m, this.start + i, g.list),
        );
    const picture = this.picture(m, g.detailWidth - 3, g.body);
    const preview = picture
      ? { rows: picture, total: picture.length }
      : this.preview.render(m, g.detailWidth - 3, g.body);
    this.total = preview.total;
    const content = detail(m, g.detailWidth, this.total, g.body);
    if (g.gap) {
      content.push(" ".repeat(g.detailWidth));
    }
    for (let i = 0; i < g.body; i++) {
      content.push(
        " " +
          fit(preview.rows[i] ?? "", g.detailWidth - 3) +
          " " +
          bar(i, m.state.offset, this.total, g.body),
      );
    }
    if (g.stacked) {
      return [
        ...list.map((row) => frame(row, width)),
        dim(`├${"─".repeat(g.inner)}┤`),
        ...content.map((row) => frame(row, width)),
      ];
    }
    return content.map((row, i) =>
      frame((g.list ? list[i] + dim("│") : "") + row, width),
    );
  }
}
