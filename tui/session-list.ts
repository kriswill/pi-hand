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
  // The session it was opened from, if that is in the list.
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
          const mark = (x: Saved) =>
            x.root !== x && shown.has(x.root) ? "└ " : "";
          const names = Array.from(shown, (x) =>
            x ? visibleWidth(mark(x) + (x.name ?? unnamed)) : 0,
          );
          const head = `${s.short.padEnd(widest)}  ${mark(s)}`;
          const [name, facts] = columns(
            s,
            Math.max(...names) - mark(s).length,
            width - head.length,
          );
          return [head + name, facts];
        },
        detail: (width) => [
          ...(s.origin ? [originLine(s.origin, width)] : []),
          cut(latest(s), width),
        ],
      },
      s,
    );
  }
  return saved;
}
const unnamed = "Unnamed";

// First the time makes room for the name, then the relation, which the line below
// the list repeats. The ID and "current" always stay.
function columns(s: Saved, widest: number, width: number) {
  const name = s.name ?? unnamed;
  const now = s.current ? ["current"] : [];
  const from = s.origin ? [relation(s.origin).short] : [];
  const tails = [[when(s.at), ...from, ...now], [...from, ...now], now].map(
    (facts) => facts.join(" · "),
  );
  const room = (tail: string) => width - (tail ? visibleWidth(tail) + 2 : 0);
  const least = Math.min(visibleWidth(name), 16);
  const tail = tails.find((facts) => room(facts) >= least) ?? now.join("");
  const shown = middle(name, room(tail));
  const pad = Math.min(widest, room(tail)) - visibleWidth(shown);
  return [shown + " ".repeat(Math.max(0, pad) + (tail ? 2 : 0)), tail] as const;
}
function originLine(origin: Origin, width: number) {
  const { label, value } = relation(origin);
  return middle(`${label} ${value}`, width);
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
