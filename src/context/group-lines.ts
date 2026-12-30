// The group of edits that the plain pictx page proposes, and its order.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { field, size } from "../values.ts";
import { tidyLimit } from "./batch.ts";
import { groupEffect, tokens } from "./impact.ts";
import type { Sent } from "./impact.ts";
import { large } from "./locked.ts";
import type { readView } from "./projection.ts";
import { evidence } from "./simple.ts";
import type { Access } from "./simple.ts";

type View = ReturnType<typeof readView>;
// Only where the session accepts a group: an offered command must work.
export const offersGroup = (access: Access) => access.edit && access.batches;
// Newest first among equal sizes, as in pictx list largest.
function bySize(view: View) {
  const all = evidence(view)
    .toReversed()
    .sort((a, b) => b.bytes - a.bytes);
  return {
    unedited: all.filter((p) => !view.active.has(p.id)),
    edited: all.filter((p) => view.active.has(p.id)),
  };
}
export function plainOrder(view: View) {
  const { unedited, edited } = bySize(view);
  return {
    title: edited.length ? "unedited first, largest first" : "largest first",
    page: 1,
    entries: [...unedited, ...edited],
    // No list command continues this order past edited results: start over.
    next: edited.length ? "pictx list largest" : "pictx list largest 2",
  };
}
type Manager = Pick<ExtensionContext["sessionManager"], "getBranch">;
// Per token: `input` is what a token costs that is sent again.
type Cost = { input: number; cacheRead: number };
const known = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;
// What Pi saved with the replies of this model on the branch. A reply that
// failed before the provider counted anything says nothing.
function usages(model: unknown, manager?: Manager) {
  return (manager?.getBranch() ?? []).flatMap((e) =>
    e.type === "message" &&
    e.message.role === "assistant" &&
    e.message.provider === field(model, "provider") &&
    e.message.model === field(model, "id") &&
    inputSize(e.message.usage) > 0
      ? [e.message.usage]
      : [],
  );
}
const inputSize = (u: {
  input: number;
  cacheRead: number;
  cacheWrite: number;
}) => u.input + u.cacheRead + u.cacheWrite;
// The highest tier that a request of this size reaches, or the base prices.
function ratesFor(cost: unknown, tokens: number) {
  const tiers = field(cost, "tiers");
  let rates = cost,
    reached = -1;
  for (const tier of Array.isArray(tiers) ? tiers : []) {
    const above = field(tier, "inputTokensAbove");
    if (typeof above === "number" && tokens > above && above > reached) {
      rates = tier;
      reached = above;
    }
  }
  return rates;
}
// The prices of Pi's own table for the session's model, chosen and weighted as
// in Pi's calculateCost. Zero can mean unknown there. A provider that bills
// cache writes bills them for what is sent again.
export function prices(model: unknown, manager?: Manager): Cost | undefined {
  const used = usages(model, manager);
  const last = used.at(-1);
  const rates = ratesFor(field(model, "cost"), last ? inputSize(last) : 0);
  const fresh = field(rates, "input"),
    write = field(rates, "cacheWrite"),
    cacheRead = field(rates, "cacheRead");
  if (!known(fresh) || !known(cacheRead)) {
    return undefined;
  }
  const wrote = used.findLast((u) => u.cacheWrite > 0);
  if (!wrote) {
    return { input: fresh, cacheRead };
  }
  // A write kept for an hour costs twice the fresh price.
  const long = (wrote.cacheWrite1h ?? 0) / wrote.cacheWrite;
  return known(write)
    ? { input: (1 - long) * write + long * 2 * fresh, cacheRead }
    : undefined;
}
// What is sent again costs that price instead of the cached one, once.
// What is freed saves the cached price in every later request.
export function breakEven(
  freed: number | undefined,
  resent: number | undefined,
  cost: Cost | undefined,
) {
  if (!freed || resent === undefined || !cost) {
    return undefined;
  }
  const extra = (cost.input - cost.cacheRead) * resent;
  const requests = extra / (cost.cacheRead * freed);
  // Without the rounding noise of decimal prices, which could add a request.
  return Math.max(0, Math.ceil(Number(requests.toPrecision(12))));
}
export function groupLines(
  view: View,
  access: Access,
  checkpoint: boolean,
  cost: Cost | undefined,
  sent?: Sent,
) {
  const all = bySize(view).unedited.filter((p) => p.bytes >= large);
  if (!offersGroup(access) || !all.length) {
    return [];
  }
  const group = all.slice(0, tidyLimit);
  const { freed, resent } = groupEffect(view, group, checkpoint, sent);
  const requests = breakEven(freed, resent, cost);
  const which =
    all.length === 1
      ? "only unedited result"
      : group.length < all.length
        ? `${group.length} largest of ${all.length} unedited results`
        : `${group.length} unedited results`;
  const even =
    requests === undefined
      ? "break-even unknown"
      : `breaks even after ~${requests} more ${requests === 1 ? "request" : "requests"} for omission only; summaries and another selection change it`;
  const ids = JSON.stringify(group.map((p) => p.id));
  const keep =
    all.length === 1
      ? "only if it is no longer needed"
      : "leave out results still needed";
  return [
    `Omitting the ${which} of ${size(large)} or more frees ${tokens(freed)} tokens · ${tokens(resent)} are sent again once · ${even}`,
    `Run alone: pictx tidy ${ids} · ${keep} · ["ID","what still matters"] in place of "ID" keeps facts`,
  ];
}
