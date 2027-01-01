import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readView } from "./projection.ts";

export const instruction =
  "At task boundaries, consider pictx list for large obsolete results.";
export const reminder = "Consider pictx list for obsolete results.";
export const dynamic = [
  "pressure-aware",
  "size-aware",
  "adaptive",
  "actionable",
] as const;
export type Dynamic = (typeof dynamic)[number];
// `selective` works in an ordinary session, the ones behind it only with
// --hand-feedback and --hand-pictx.
export const strategies = ["passive", "selective", "instructed", ...dynamic];

type Candidate = { id: string; digest: string; bytes: number };
export function candidates(ctx: ExtensionContext): Array<Candidate> {
  try {
    const manager = ctx.sessionManager;
    if (!manager.getSessionId() || !manager.getLeafId()) {
      return [];
    }
    const { pairs, active, manual } = readView(manager);
    return [...pairs.values()].filter(
      ({ id }) => !active.has(id) && !manual.has(id),
    );
  } catch {
    return [];
  } // Stale or ambiguous projection: do not recommend edits.
}

// Size alone is not evidence of obsolescence. Never interpolate descriptions or output.
export function inventoryNote(pairs: Array<Candidate>) {
  let total = 0;
  let largest: Candidate | undefined;
  for (const p of pairs) {
    total += p.bytes;
    if (!largest || p.bytes >= largest.bytes) {
      largest = p;
    } // newest on ties
  }
  const summary = `${pairs.length} eligible Bash, ${total} B`;
  if (largest && /^[\w-]{1,64}$/.test(largest.id)) {
    const text = `${summary}; largest ${largest.bytes} B: pictx inspect ${largest.id}`;
    if (text.length <= 94) {
      return text;
    } // reserve two bytes for the feedback separator
  }
  return `${summary}; pictx list largest`;
}

// In-memory budget for one loaded session, not per tool batch or compaction.
// A prompt to review the list covers all large results visible at that point.
export function reviewGate() {
  let armed = true,
    remaining = 2;
  const seen = new Set<string>();
  return (
    mode: Dynamic,
    tokens: number,
    window: number,
    eligible: () => Array<Candidate>,
  ) => {
    if (!remaining) {
      return "";
    }
    const occupancy = tokens / window;
    if (occupancy < 0.6) {
      armed = true;
    }
    const pressure = mode !== "size-aware" && armed && occupancy >= 0.7;
    const size = sizeDue(mode, remaining, occupancy);
    if (!pressure && !size) {
      return "";
    }
    const pairs = eligible();
    if (pressure) {
      if (!pairs.some((p) => p.bytes >= 4096)) {
        return "";
      }
      armed = false;
    } else {
      const large = pairs.filter((p) => p.bytes >= 16 * 1024);
      if (!large.some((p) => !seen.has(p.digest))) {
        return "";
      }
      for (const p of large) {
        seen.add(p.digest);
      }
    }
    remaining--;
    return mode === "actionable" ? inventoryNote(pairs) : reminder;
  };
}
function sizeDue(mode: Dynamic, remaining: number, occupancy: number) {
  // Reserve at least one slot for pressure and never nudge just below 70%.
  return (
    mode === "size-aware" ||
    ((mode === "adaptive" || mode === "actionable") &&
      remaining === 2 &&
      occupancy < 0.6)
  );
}
