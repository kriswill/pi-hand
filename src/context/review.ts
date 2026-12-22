import { present } from "../values.ts";
import { measures } from "./impact.ts";
import { ordinaryBash } from "./inventory.ts";
import type { readView } from "./projection.ts";

type View = ReturnType<typeof readView>;
type Options = {
  simple?: boolean;
  checkpoint: boolean;
  proposals: boolean;
  recall: number;
  onOverview?: (hasLarge: boolean) => void;
};
const large = 16 * 1024;
const medium = 4096;

// A user turn, unlike a model call, does not advance when the helper itself runs.
// Anchor ages to original entry IDs; never scan output text for relevance.
export function review(view: View, id: string | undefined, opts: Options) {
  const age = ages(view);
  const elapsed = (key: string) =>
    `${age.get(key)} later user turn${age.get(key) === 1 ? "" : "s"}`;
  if (!id) {
    return overview(age, view, opts, elapsed);
  }
  if (!age.has(id)) {
    return;
  }
  const p = present(view.pairs.get(id));
  const { state, lock, prefix, visible, suffix, gross } = measures(
    view,
    p,
    opts.checkpoint,
  );
  const budget = `${opts.recall} attempt${opts.recall === 1 ? "" : "s"} left`;
  const lines = [
    `${id}: ${state}, lock: ${lock}; ${p.bytes} B, ${elapsed(id)}.`,
    `Gross original ${gross} tokens. Projected non-system tokens before/pair/after: ${prefix}/${visible}/${suffix}.`,
    "Net savings and cache impact unknown.",
  ];
  advice(lines, lock, state, id, opts, budget, p.bytes);
  return lines.join("\n");
}
function ages(view: View) {
  const age = new Map<string, number>();
  let turns = 0;
  for (let i = view.rows.length - 1; i >= 0; i--) {
    const row = present(view.rows[i]);
    if (row.message.role === "user") {
      turns++;
    }
    if (
      view.pairs.has(row.id) &&
      /^[\w-]{1,64}$/.test(row.id) &&
      ordinaryBash(row.message)
    ) {
      age.set(row.id, turns);
    }
  }
  return age;
}
function overview(
  age: Map<string, number>,
  view: View,
  opts: Options,
  elapsed: (id: string) => string,
) {
  const candidates = [...age.keys()]
    .flatMap((key) =>
      view.manual.has(key) || view.active.has(key)
        ? []
        : [present(view.pairs.get(key))],
    )
    .sort((a, b) => b.bytes - a.bytes);
  const big = candidates.filter((p) => p.bytes >= large);
  const sum = (pairs: typeof candidates) =>
    pairs.reduce((n, p) => n + p.bytes, 0);
  const rows = [
    `${candidates.length} unlocked original Bash pair${candidates.length === 1 ? "" : "s"}, ${sum(candidates)} B; ${big.length} >=16 KiB, ${sum(big)} B. Earlier turns only.`,
  ];
  for (const p of candidates.slice(0, 3)) {
    rows.push(`${p.id}: ${p.bytes} B, ${elapsed(p.id)}`);
  }
  if (candidates.length) {
    rows.push(
      `pictx ${opts.simple ? "impact" : "review"} ID for estimates. Size and age do not establish relevance.`,
    );
  }
  opts.onOverview?.(big.length > 0);
  return rows.join("\n");
}
function advice(
  lines: Array<string>,
  lock: string,
  state: string,
  id: string,
  opts: Options,
  budget: string,
  bytes: number,
) {
  if (lock !== "none") {
    lines.push("Operator-controlled. No individual model edit or recall.");
  } else if (state !== "original") {
    if (state === "exclude" && opts.recall > 0) {
      lines.push(`One fact: pictx search ${id} TEXT (${budget}).`);
    } else {
      lines.push("Selective recall unavailable.");
    }
    if (opts.proposals) {
      lines.push(`For repeated use, consider pictx restore ${id}.`);
    }
  } else if (!opts.proposals) {
    lines.push("No edit proposals available.");
  } else if (bytes < medium) {
    lines.push("Small output: usually keep it.");
  } else {
    lines.push(
      bytes >= large
        ? "Large output: consider exclusion only if obsolete and work remains."
        : "Prefer keeping unless obsolete and many calls remain.",
      opts.recall
        ? `After individual exclusion, selective recall may be possible (${budget}).`
        : "Selective recall unavailable.",
    );
  }
}
