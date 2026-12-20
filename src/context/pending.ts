import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// A single outstanding offer per consumer. Taking it never grants permission:
// after awaiting consent the consumer must still check freshness and live policy.
export function pendingWork<T>(pi: ExtensionAPI, onExpire?: () => void) {
  let pending: T | undefined;
  let generation = 0;
  let declined = false;
  function take() {
    const value = pending;
    pending = undefined;
    return value;
  }
  function expire() {
    generation++;
    pending = undefined;
    onExpire?.();
  }
  function reset() {
    declined = false;
    expire();
  }
  // Pi starts agents on internal retries too. A decline lasts until settlement.
  pi.on("agent_start", expire);
  pi.on("session_tree", expire);
  pi.on("session_shutdown", expire);
  pi.on("session_before_compact", expire);
  pi.on("session_compact", expire);
  pi.on("agent_settled", reset);
  pi.on("session_start", reset);
  return {
    take,
    expire,
    store(value: T) {
      pending = value;
    },
    pending: () => pending !== undefined,
    decline() {
      declined = true;
    },
    declined: () => declined,
    freshness() {
      const stamp = generation;
      return () => generation === stamp;
    },
  };
}
