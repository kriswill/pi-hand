import {
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { Entry } from "../src/context/inspector.ts";
import { paint } from "./view-style.ts";
import { hiveRows } from "./hive-view.ts";
import type { CellHit, InspectorHit as Target } from "./hive-view.ts";
import { size } from "./inspector-model.ts";
import type { InspectorModel } from "./inspector-model.ts";
import { emptyState, footer, helpRows } from "./inspector-hints.ts";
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
function frame(text: string, width: number) {
  return dim("│") + fit(text, width - 2) + dim("│");
}
const icons = new Map([
  ["Bash", "❯_"],
  ["Image", "▧"],
  ["assistant", "✦"],
  ["user", "●"],
  ["Private !!", "◌"],
  ["bashExecution", "!"],
  ["toolResult", "↳"],
  ["compactionSummary", "◆"],
]);
function icon(e: Entry) {
  if (e.omitted) {
    return paint("muted", "⊘");
  }
  if (e.summary) {
    return paint("success", "≋");
  }
  return paint("muted", icons.get(e.role) ?? "◇");
}
function item(model: InspectorModel, i: number, width: number) {
  const index = model.rows[i];
  const e = index === undefined ? undefined : model.snapshot.entries[index];
  if (!e) {
    return " ".repeat(width);
  }
  const selected = i === model.position;
  const marker = selected ? accent("▌") : " ";
  const bytes = size(e.bytes);
  const label = fit(e.title, width - 8 - bytes.length);
  const title = selected
    ? accent(label)
    : paint(e.omitted ? "muted" : "text", label);
  return `${marker} ${fit(icon(e), 2)} ${title}  ${paint("muted", bytes)} `;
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
// Only the trusted footer labels are shortcuts. Never interpret preview or search text as actions.
const shortcuts = new Map([
  ["Tab", "tab"],
  ["Space", "space"],
  ["Enter", "enter"],
  ["Esc", "escape"],
  ...Array.from("/z?sedruyagvbctmf", (key): [string, string] => [key, key]),
]);
const pairs = new Map<string, [string, string]>([
  ["↑↓", ["up", "down"]],
  ["^N/^P", ["ctrl+n", "ctrl+p"]],
  ["PgUp/PgDn", ["pageUp", "pageDown"]],
  ["[", ["[", "]"]],
]);
function shortcutRow(
  text: string,
  y: number,
  width: number,
  targets: Array<Target>,
) {
  let x = 2;
  for (const item of stripTerminalSequences(text).split("  ")) {
    const key = item.split(" ")[0] ?? "";
    const action = shortcuts.get(key);
    const end = x + visibleWidth(item);
    const pair = pairs.get(key);
    if (key === "hjkl") {
      for (const [i, dir] of ["left", "down", "up", "right"].entries()) {
        targets.push({ x: x + i, y, end: x + i + 1, action: dir });
      }
    } else if (pair) {
      const split = x + (key === "[" ? 2 : Math.ceil(key.length / 2));
      targets.push(
        { x, y, end: split, action: pair[0] },
        { x: split, y, end, action: pair[1] },
      );
    } else if (action && end <= width - 1) {
      targets.push({ x, y, end, action });
    }
    x = end + 2;
  }
  return frame(" " + text, width);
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
function capacity(pct: number, hive: boolean) {
  const filled = Math.round(pct / 5);
  if (!hive) {
    return (
      "   " +
      accent("━".repeat(filled)) +
      dim("─".repeat(20 - filled)) +
      ` ${Math.round(pct)}%`
    );
  }
  return (
    "   " +
    accent("█".repeat(filled)) +
    dim("░".repeat(20 - filled)) +
    ` ${100 - Math.round(pct)}% free`
  );
}
function summary(m: InspectorModel, width: number) {
  const at = m.rows.length ? m.position + 1 : 0;
  const pct = m.snapshot.percent;
  const meter = width >= 99 && pct !== null ? capacity(pct, m.mapping) : "";
  const title = accent(m.mapping ? "◈ Hive" : "◈ Context");
  const count = at
    ? `${m.state.largest && !m.mapping ? "Size ↓  " : ""}${at}/${m.rows.length}`
    : "";
  const usage = paint(
    "muted",
    `${m.snapshot.usage}  ·  ${m.edits} edit${m.edits === 1 ? "" : "s"}`,
  );
  const right = width >= 66 ? `${usage}${meter}` : compactHeat(m, width);
  return frame(
    ` ${fit(title + "   " + count, width - 4 - visibleWidth(right))}${right} `,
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
function visibility(e: Entry, compact: boolean) {
  if (e.role === "Private !!") {
    return "Local only";
  }
  if (e.omitted) {
    return compact ? "Omitted" : "Omitted from context";
  }
  if (e.summary) {
    return "Command + summary";
  }
  return compact ? "Included" : "Included in context";
}
function status(e: Entry, width: number) {
  const permission = !e.actions
    ? "Protected"
    : e.actions === "r"
      ? "Restorable"
      : "Editable";
  const room = width - 3 - permission.length;
  const label = visibility(e, visibleWidth(visibility(e, false)) >= room);
  const color = e.omitted ? "warning" : "text";
  return ` ${fit(paint(color, label), room)} ${paint("muted", permission)} `;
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
function detail(
  m: InspectorModel,
  width: number,
  total: number,
  height: number,
) {
  const e = m.entry;
  if (!e) {
    return [
      fit(" No matches in " + m.tab, width),
      fit(
        m.state.query ? " Esc to clear search" : " Tab to change filter",
        width,
      ),
    ];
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
    size(e.bytes),
    time,
    m.state.raw ? "Plain" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const suffix =
    width > 48 && visibleWidth(meta + progress) + 33 < width
      ? [meta, progress].filter(Boolean).join("  ")
      : progress;
  const first = ` ${icon(e)} ${accent(title)}`;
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
      : status(e, width),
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
    const rows = [
      dim("╭" + "─".repeat(grid.inner) + "╮"),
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
    } else if (!m.entry && !m.mapping) {
      rows.push(...empty(m, width, height - 8));
    } else {
      rows.push(...this.panes(m, width, grid));
    }
    while (rows.length < height - 4) {
      rows.push(frame("", width));
    }
    const [primary, secondary] = footer(m, width - 4);
    const motto = m.mapping ? "" : " Edit your context. Keep your history. ";
    const tail = width > 45 ? motto : "";
    rows.push(
      dim("├") + rule("┴") + dim("┤"),
      shortcutRow(primary ?? "", height - 3, width, this.targets),
      m.notice
        ? frame(" " + m.notice, width)
        : shortcutRow(secondary ?? "", height - 2, width, this.targets),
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
