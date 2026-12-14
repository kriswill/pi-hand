import type { ExtensionContext } from '@earendil-works/pi-coding-agent';
import { readView } from './projection.ts';

export const instruction = 'At task boundaries, consider pictx list for large obsolete results.';
export const reminder = 'Consider pictx list for obsolete results.';

// In-memory budget for one loaded session, not per tool batch or compaction.
export function pressureGate() {
  let armed = true, remaining = 2;
  return (tokens: number, window: number, eligible: () => boolean) => {
    if (tokens / window < 0.60) armed = true;
    if (!armed || !remaining || tokens / window < 0.70 || !eligible()) return '';
    armed = false;
    remaining--;
    return reminder;
  };
}

export function hasCandidate(ctx: ExtensionContext) {
  try {
    const manager = ctx.sessionManager;
    if (!manager.getSessionId() || !manager.getLeafId()) return false;
    const { pairs, active, manual } = readView(manager);
    for (const { id, bytes } of pairs.values()) {
      if (bytes >= 4096 && !active.has(id) && !manual.has(id)) return true;
    }
  } catch { /* A stale or ambiguous view is not a reason to recommend edits. */ }
  return false;
}
