import type {
  ExtensionContext,
  ContextUsage,
} from "@earendil-works/pi-coding-agent";
import { distanceToCompact } from "../src/context/monitor.ts";
import { readView } from "../src/context/projection.ts";
import { evidence, simpleAccess } from "../src/context/simple.ts";
import type { Profile } from "../src/index.ts";

function percent(usage?: ContextUsage) {
  if (
    !usage ||
    usage.tokens === null ||
    !Number.isSafeInteger(usage.tokens) ||
    usage.tokens < 0 ||
    !Number.isSafeInteger(usage.contextWindow) ||
    usage.contextWindow <= 0
  ) {
    return undefined;
  }
  return (100 * usage.tokens) / usage.contextWindow;
}
// Reserve each reached level before dispatch, including skipped ones.
export function crossings(claim: (key: string) => boolean) {
  const reserve = (cycle: string, level: number) =>
    claim(JSON.stringify([cycle, level]));
  let key = "",
    high = -1;
  return (cycle: string, levels: Map<number, string>, usage?: ContextUsage) => {
    const current = percent(usage);
    const next = JSON.stringify([
      cycle,
      usage?.contextWindow,
      Array.from(levels),
    ]);
    if (next !== key) {
      key = next;
      high = -1;
    }
    if (current === undefined || current <= high) {
      return;
    }
    const before = high;
    high = current;
    const passed = [...levels.keys()]
      .filter((n) => n > before && n <= current)
      .sort((a, b) => a - b);
    let fresh = false;
    for (const n of passed) {
      fresh = reserve(cycle, n);
    }
    const top = passed.at(-1);
    if (before < 0 || !fresh || top === undefined) {
      return;
    }
    return { message: levels.get(top), percent: current.toFixed(1) };
  };
}
function opportunity(p: Profile, ctx: ExtensionContext, usage?: ContextUsage) {
  const left = distanceToCompact(p.pi, ctx, usage);
  if (
    typeof left !== "number" ||
    left <= 1024 ||
    !simpleAccess(p, ctx)?.edit ||
    p.workspace?.pending()
  ) {
    return false;
  }
  const view = readView(ctx.sessionManager);
  return evidence(view).some((pair) => !view.active.has(pair.id));
}
export function milestones(p: Profile, claim: (key: string) => boolean) {
  let advance = crossings(claim);
  return (ctx: ExtensionContext, levels?: Map<number, string>) => {
    try {
      if (!levels?.size) {
        advance = crossings(claim);
        return undefined;
      }
      const manager = ctx.sessionManager,
        id = manager.getSessionId();
      if (!id) {
        return "";
      }
      const compact = manager
        .getBranch()
        .findLast((e) => e.type === "compaction");
      const cycle = JSON.stringify([id, compact?.id]);
      const usage = ctx.getContextUsage(),
        hit = advance(cycle, levels, usage);
      if (!hit) {
        return "";
      }
      const message = opportunity(p, ctx, usage)
        ? hit.message
        : "Keep future reads narrow. Preserve needed evidence.";
      return `[pi-hand: estimated context ${hit.percent}%] ${message}`;
    } catch {
      return "";
    }
  };
}
