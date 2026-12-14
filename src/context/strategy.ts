import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { readView } from './projection.ts';

export const instruction = 'At task boundaries, consider pictx list for large obsolete results.';
export const reminder = 'Consider pictx list for obsolete results.';
export const dynamic = ['pressure-aware', 'size-aware', 'adaptive'] as const;
export type Dynamic = typeof dynamic[number];
export const strategies = ['passive', 'instructed', ...dynamic];

type Candidate = { digest: string; bytes: number };
export function candidates(ctx: ExtensionContext): Candidate[] {
  try {
    const manager = ctx.sessionManager;
    if (!manager.getSessionId() || !manager.getLeafId()) return [];
    const { pairs, active, manual } = readView(manager);
    return [...pairs.values()].filter(({ id }) => !active.has(id) && !manual.has(id));
  } catch { return []; } // Stale or ambiguous projection: do not recommend edits.
}

// In-memory budget for one loaded session, not per tool batch or compaction.
// A prompt to review the list covers all large results visible at that point.
export function reviewGate() {
  let armed = true, remaining = 2;
  const seen = new Set<string>();
  return (mode: Dynamic, tokens: number, window: number, eligible: () => Candidate[]) => {
    if (!remaining) return '';
    const occupancy = tokens / window;
    if (occupancy < 0.60) armed = true;
    const pressure = mode !== 'size-aware' && armed && occupancy >= 0.70;
    // Reserve at least one slot for pressure and never nudge just below 70%.
    const size = mode === 'size-aware' || (mode === 'adaptive' && remaining === 2 && occupancy < 0.60);
    if (!pressure && !size) return '';
    const pairs = eligible();
    if (pressure) {
      if (!pairs.some(p => p.bytes >= 4096)) return '';
      armed = false;
    } else {
      const large = pairs.filter(p => p.bytes >= 16 * 1024);
      if (!large.some(p => !seen.has(p.digest))) return '';
      for (const p of large) seen.add(p.digest);
    }
    remaining--;
    return reminder;
  };
}
