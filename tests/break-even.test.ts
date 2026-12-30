// The break-even against the sum of what Pi charges for the same requests.
import { calculateCost } from "@earendil-works/pi-ai";
import type { Usage } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { expect, test } from "bun:test";
import { breakEven, prices } from "../src/context/group-lines.ts";
import { assistant, state } from "./context-fixture.ts";
import { required } from "./required.ts";

const haiku = required(
  getBuiltinModels("anthropic").find((m) => m.id === "claude-haiku-5-5"),
);
type Prices = typeof haiku.cost;
const usage = (fields: Partial<Usage>) => ({
  ...structuredClone(assistant.usage),
  ...fields,
});
const charge = (cost: Prices, fields: Partial<Usage>) =>
  calculateCost({ ...haiku, cost }, usage(fields));
// The page, after one reply that Pi saved with this usage.
function page(
  cost: Prices,
  reply: Partial<Usage>,
  freed: number,
  resent: number,
) {
  const model = { provider: haiku.provider, id: haiku.id, cost };
  const { provider, id } = model;
  const manager = state([
    { ...assistant, provider, model: id, usage: usage(reply) },
  ]);
  return breakEven(freed, resent, prices(model, manager, freed));
}
type Kind = "input" | "cacheWrite";
// The first request at which the edit has not cost more in all.
function charged(kind: Kind, size: number, freed: number, resent: number) {
  const { cost } = haiku;
  const rest = size - freed;
  let without = 0,
    edited = 0;
  for (let n = 1; n < 1000; n++) {
    without += charge(cost, { cacheRead: size }).total;
    const sent =
      n === 1
        ? { cacheRead: rest - resent, [kind]: resent }
        : { cacheRead: rest };
    edited += charge(cost, sent).total;
    if (edited <= without + 1e-12) {
      return n;
    }
  }
  return undefined;
}
test("an edit that takes the request below a price tier counts all that gets cheaper", () => {
  const limit = required(haiku.cost.tiers?.[0]).inputTokensAbove;
  const kinds: Array<Kind> = ["input", "cacheWrite"];
  // Above the limit before the edit; then below, at and above it.
  const found = [-20_000, 0, 1, 20_000, 30_000, 30_001].map((over) =>
    kinds.map((kind) => {
      const size = limit + over;
      const reply = { cacheRead: size - 100, [kind]: 100 };
      const shown = page(haiku.cost, reply, 30_000, 30_000);
      expect(shown).toBe(charged(kind, size, 30_000, 30_000));
      return shown;
    }),
  );
  expect(found).toEqual([
    [9, 12],
    [9, 12],
    [1, 1],
    [1, 1],
    [1, 1],
    [9, 12],
  ]);
});
test("no break-even where a smaller request costs more", () => {
  const tier = { ...haiku.cost, inputTokensAbove: 100, cacheRead: 0.001 };
  const cost = { ...haiku.cost, tiers: [tier] };
  expect(page(cost, { cacheRead: 110 }, 20, 20)).toBeUndefined();
});
test("writes that all last an hour need no price for short ones", () => {
  const cost = { ...haiku.cost, tiers: [], cacheWrite: 0 };
  const reply = { cacheRead: 5000, cacheWrite: 1000 };
  const hour = { ...reply, cacheWrite1h: 1000 };
  const again = (1e6 * charge(cost, hour).cacheWrite) / 1000;
  const { cacheRead } = cost;
  expect(page(cost, hour, 1000, 1000)).toBe(
    breakEven(1000, 1000, { input: again, cacheRead }),
  );
  const mixed = { ...reply, cacheWrite1h: 999 };
  expect(page(cost, mixed, 1000, 1000)).toBeUndefined();
});
