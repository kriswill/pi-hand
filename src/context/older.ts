import type { readView } from "./projection.ts";
import { ordinaryBash } from "./inventory.ts";
import type { Pair } from "./inventory.ts";

// A user boundary is observable. A change of goal is not. Leave the latest
// completed turn in the foreground; only the model knows what is obsolete.
export function older(view: ReturnType<typeof readView>) {
  const rows: Array<Pair> = [];
  let turns = 0;
  for (const { id, message } of view.rows.toReversed()) {
    if (message.role === "user") {
      turns++;
    }
    if (turns < 2 || view.manual.has(id) || view.active.has(id)) {
      continue;
    }
    const pair = view.pairs.get(id);
    if (pair && /^[\w-]{1,64}$/.test(id) && ordinaryBash(message)) {
      rows.push(pair);
    }
  }
  return rows.reverse();
}

const total = (rows: Array<Pair>) => rows.reduce((n, p) => n + p.bytes, 0);
const pageSize = 3;
const describe = (rows: Array<Pair>) =>
  rows.map((p) => `${p.id}:${p.bytes}`).join(" ");

export function olderPage(view: ReturnType<typeof readView>, page: number) {
  const rows = older(view);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  if (page > pages) {
    return;
  }
  const part = rows.slice((page - 1) * pageSize, page * pageSize);
  return `Older originals (2+ later user turns), ${rows.length}/${total(rows)} B · page ${page}/${pages}. IDs:bytes oldest first. Age is not permission to remove.\n${describe(part)}`.trim();
}

// Reuse the inventory cache, never its contents as edit authority. Stable
// front pages don't generate another notification when the tail grows.
export function olderHint(view: ReturnType<typeof readView>) {
  const rows = older(view);
  const bytes = total(rows);
  if (bytes < 16_384 && (rows.length < 4 || bytes < 4096)) {
    return;
  }
  const first = rows.slice(0, pageSize);
  return {
    key: first.map((p) => `${p.id}:${p.digest}`).join(" "),
    text: ` | older ${rows.length}/${bytes}B ID:bytes ${describe(first)}; if work changed, keep decisions/outcomes and defer or batch obsolete logs (pictx review older [page])`,
  };
}
