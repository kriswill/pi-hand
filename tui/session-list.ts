import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { present } from "../src/values.ts";
import type { Item } from "./commands.ts";
import { latestPrompt, relation } from "./session-file.ts";
import type { Origin } from "./session-file.ts";
import type { Target } from "./sessions.ts";

export interface Saved extends Target {
  short: string;
  name?: string;
  // Its latest activity, or when it was made.
  at: number;
  current: boolean;
  origin?: Origin;
  // The file it was opened from, and that session if it is in the list.
  parentPath?: string;
  parent?: Saved;
  // The first of its family.
  root?: Saved;
}

const two = (n: number) => String(n).padStart(2, "0");
const day = (d: Date) =>
  `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export function when(time: number, now = Date.now()) {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 60) {
    return minutes < 1 ? "now" : `${minutes} min ago`;
  }
  const at = new Date(time);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(today.getDate() - 1);
  const clock = `${two(at.getHours())}:${two(at.getMinutes())}`;
  switch (day(at)) {
    case day(today):
      return `today ${clock}`;
    case day(yesterday):
      return `yesterday ${clock}`;
    default:
      return day(at);
  }
}

export function cut(text: string, width: number) {
  return visibleWidth(text) <= width
    ? text
    : `${sliceByColumn(text, 0, Math.max(0, width - 1), true)}…`;
}
// Keep both ends of a name, and all of the end that tells forks apart.
export function middle(name: string, width: number) {
  const size = visibleWidth(name);
  if (size <= width) {
    return name;
  }
  const third = Math.max(0, Math.floor((width - 1) / 3));
  const end =
    / · fork \d+$/u.exec(name)?.[0] ??
    sliceByColumn(name, size - third, third, true);
  const room = width - visibleWidth(end);
  return room < 2 ? cut(name, width) : cut(name, room) + end;
}

// Each original, then its forks and theirs. What was used last comes first,
// among families and within one.
export function families(sessions: ReadonlyArray<Saved>) {
  const latest = new Map(sessions.map((s) => [s, s.at]));
  for (const s of sessions) {
    // Files can claim to come from each other.
    const seen = new Set([s]);
    for (let up = s.parent; up && !seen.has(up); up = up.parent) {
      latest.set(up, Math.max(present(latest.get(up)), s.at));
      seen.add(up);
    }
  }
  const sorted = sessions.toSorted(
    (a, b) => present(latest.get(b)) - present(latest.get(a)),
  );
  const rows = new Set<Saved>();
  const add = (s: Saved, root: Saved) => {
    if (rows.has(s)) {
      return;
    }
    rows.add(s);
    s.root = root;
    for (const child of sorted.filter(({ parent }) => parent === s)) {
      add(child, root);
    }
  };
  for (const s of sorted.filter(({ parent }) => !parent)) {
    add(s, s);
  }
  for (const s of sorted) {
    add(s, s);
  }
  return Array.from(rows);
}

export function sessionItems(sessions: Array<Saved>, redraw: () => void) {
  const saved = new Map<Item, Saved>();
  const widest = Math.max(...sessions.map(({ short }) => short.length));
  const latest = latestPrompts(redraw);
  for (const s of sessions) {
    saved.set(
      {
        name: `${s.short} ${s.name ?? unnamed}`,
        group: "Session",
        description: "",
        row(width, items) {
          const shown = new Set(items.map((item) => saved.get(item)));
          const label = (x: Saved) =>
            (x.root !== x && shown.has(x.root) ? "└ " : "") +
            (x.name ?? unnamed);
          const names = Array.from(shown, (x) =>
            x ? visibleWidth(label(x)) : 0,
          );
          const id = `${s.short.padEnd(widest)}  `;
          const [name, facts] = columns(
            s,
            label(s),
            Math.max(...names),
            width - visibleWidth(id),
          );
          return [id + name, facts];
        },
        detail: (width) => [...origin(s, width), cut(latest(s), width)],
      },
      s,
    );
  }
  return saved;
}
const unnamed = "Unnamed";

// The time goes first, then the middle of the name. The IDs always stay.
function columns(s: Saved, label: string, widest: number, width: number) {
  const facts = [
    ...(s.origin ? [relation(s.origin)] : []),
    ...(s.current ? ["current"] : []),
  ];
  const timed = [when(s.at), ...facts].join(" · ");
  const fits = visibleWidth(label) + 2 + visibleWidth(timed) <= width;
  const tail = fits ? timed : facts.join(" · ");
  const room = width - (tail ? visibleWidth(tail) + 2 : 0);
  const name = middle(label, room);
  const pad = Math.min(widest, room) - visibleWidth(name);
  return [name + " ".repeat(Math.max(0, pad) + (tail ? 2 : 0)), tail] as const;
}
function origin(s: Saved, width: number) {
  if (!s.origin) {
    return [];
  }
  const { parent } = s;
  const text = relation(s.origin);
  const head = text.charAt(0).toUpperCase() + text.slice(1);
  const name = parent ? parent.name : "Original not in this project";
  return [
    cut(
      name ? `${head} · ${middle(name, width - head.length - 3)}` : head,
      width,
    ),
  ];
}

// Read only for the selected row. An answer belongs to its own session, so a
// late one never shows for another.
function latestPrompts(redraw: () => void) {
  const known = new Map<Saved, string>();
  let reading: { session: Saved; stop: AbortController } | undefined;
  return (session: Saved) => {
    const text = known.get(session);
    if (text === undefined && reading?.session !== session) {
      reading?.stop.abort();
      const stop = new AbortController();
      reading = { session, stop };
      void latestPrompt(session.path, !!session.origin?.copied, stop.signal)
        .catch(() => "Latest prompt could not be read")
        .then((answer) => {
          if (!stop.signal.aborted) {
            known.set(session, answer);
            reading = undefined;
            redraw();
          }
        });
    }
    return text ?? "Reading the latest prompt…";
  };
}
