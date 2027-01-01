// What the plain pictx page says of one group of edits. Pi counts a token per
// four characters of a message, rounded up; the sizes below are chosen for it.
import { calculateCost } from "@earendil-works/pi-ai";
import type { Api, Model, Usage } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import { expect, test } from "bun:test";
import { breakEven, groupLines, prices } from "../src/context/group-lines.ts";
import { discovery } from "../src/context/pictx.ts";
import type { Access } from "../src/context/simple.ts";
import {
  decisions,
  kind,
  readView,
  registerReplay,
} from "../src/context/projection.ts";
import {
  assistant,
  call,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { required } from "./required.ts";

type Messages = NonNullable<Parameters<typeof state>[0]>;
const access = {
  attempts: 0,
  edit: true,
  images: false,
  batches: true,
  automatic: true,
};
// The call is 43 characters with a one-letter description: 11 tokens.
const step = (id: string, tokens: number, isError = false): Messages => [
  {
    ...assistant,
    content: [
      { ...call, id, arguments: { command: "PRIVATE", description: id } },
    ],
  },
  {
    ...result,
    toolCallId: id,
    isError,
    content: [{ type: "text", text: "RAW_".repeat(tokens) }],
  },
];
// Cached input costs a tenth of fresh input: sending again counts nine times.
const tenth = { input: 5, cacheRead: 0.5 };
const half = { input: 2, cacheRead: 1 };
const lines = (messages: Messages, may: Access = access, cost = tenth) =>
  groupLines(readView(state(messages)), may, false, () => cost);
const effect = (
  which: string,
  freed: number,
  resent: number | "?",
  even?: string,
) =>
  `Omitting the ${which} of 4.0 KiB or more frees ~${freed} tokens · ${resent === "?" ? "?" : `~${resent}`} are sent again once · ${even ? `breaks even after ~${even} for omission only; summaries and another selection change it` : "break-even unknown"}`;
const keeps = '["ID","what still matters"] in place of "ID" keeps facts';
const command = (...ids: Array<string>) =>
  `Run alone: pictx tidy ${JSON.stringify(ids)} · leave out results still needed · ${keeps}`;
// 1024 tokens of output are 4 KiB, the smallest result that counts.
const twoThen = (...rest: Messages) =>
  lines([user, ...step("a", 1024), ...step("b", 1024), ...rest, stop, user]);

test("under selective the page only says what the group frees", () => {
  const messages = [user, ...step("a", 1024), ...step("b", 1024), stop, user];
  const [first, second] = lines(messages);
  const [selective, same] = lines(messages, { ...access, selective: true });
  expect(selective).toMatch(
    /^Omitting the 2 unedited results of 4\.0 KiB or more frees ~\d+ tokens$/u,
  );
  expect(first).toStartWith(`${selective} · `);
  expect(same).toBe(second);
});
test("the page says what the group frees, what is sent again and when that breaks even", () => {
  // Frees 11 + 1500 and 11 + 2000. Behind: failed 11 + 20, "FINAL_MARK" 3,
  // "USER_MARK" 3. What stands before the group is not sent again, and the
  // small result behind it, 11 + 1023, is.
  const session = [
    user,
    ...step("a", 1500),
    ...step("f", 20, true),
    ...step("s", 1023),
    ...step("b", 2000),
    stop,
    user,
  ];
  // 9 × 1071 / 3522 = 2.7, and with cached input at half the price 0.3.
  expect(lines(session)).toEqual([
    effect("2 unedited results", 3522, 1071, "3 more requests"),
    command("id-7", "id-1"),
  ]);
  expect(lines(session, access, half)[0]).toBe(
    effect("2 unedited results", 3522, 1071, "1 more request"),
  );
});
test("a group that sends more again than it frees still has its command", () => {
  // Frees 2 × (11 + 1024). Behind: failed 11 + 9000, 3 and 3.
  // 9 × 9017 / 2070 = 39.2.
  expect(twoThen(...step("f", 9000, true))).toEqual([
    effect("2 unedited results", 2070, 9017, "40 more requests"),
    command("id-3", "id-1"),
  ]);
});
test("one large result is proposed in words of its own", () => {
  // Frees 11 + 1024. Behind: 11 + 1023, 3 and 3. 9 × 1040 / 1035 = 9.04.
  expect(
    lines([user, ...step("a", 1024), ...step("s", 1023), stop, user]),
  ).toEqual([
    effect("only unedited result", 1035, 1040, "10 more requests"),
    `Run alone: pictx tidy ["id-1"] · only if it is no longer needed · ${keeps}`,
  ]);
});
test("the break-even follows the price ratio, and is never a guess", () => {
  // (1 - r) × 4930 / (r × 13057): 7.2 with r = 0.05, 3.4 with r = 0.1.
  expect(breakEven(13_057, 4930, { input: 5, cacheRead: 0.25 })).toBe(8);
  expect(breakEven(13_057, 4930, tenth)).toBe(4);
  // Exact results stay exact with decimal prices.
  for (const input of [0.7, 1.1, 2.3, 3, 5.7]) {
    expect(breakEven(1000, 1000, { input, cacheRead: input / 10 })).toBe(9);
  }
  // Nothing to send again, or no cheaper cache: it costs nothing extra.
  expect(breakEven(1000, 0, tenth)).toBe(0);
  expect(breakEven(1000, 500, { input: 2, cacheRead: 2 })).toBe(0);
  expect(breakEven(0, 500, tenth)).toBeUndefined();
  expect(breakEven(undefined, 500, tenth)).toBeUndefined();
  expect(breakEven(1000, undefined, tenth)).toBeUndefined();
  expect(breakEven(1000, 500, undefined)).toBeUndefined();
  expect(prices({ cost: { ...tenth, output: 9 } })).toEqual(tenth);
  for (const model of [
    undefined,
    {},
    { cost: {} },
    { cost: { input: 5 } },
    { cost: { cacheRead: 1 } },
    { cost: { input: 0, cacheRead: 1 } },
    { cost: { input: 5, cacheRead: 0 } },
    { cost: { input: -1, cacheRead: 1 } },
    { cost: { input: Number.NaN, cacheRead: 1 } },
  ]) {
    expect(prices(model)).toBeUndefined();
  }
});
const wrote = (cacheWrite: number, more = {}): Messages => [
  {
    ...assistant,
    usage: { ...assistant.usage, cacheWrite },
    ...more,
  },
];
test("what is sent again has the price that Pi charges this model for it", () => {
  const model = {
    ...tenth,
    provider: assistant.provider,
    id: assistant.model,
    cost: { ...tenth, output: 9, cacheWrite: 6.25 },
  };
  const hour = {
    usage: { ...assistant.usage, cacheWrite: 1000, cacheWrite1h: 1000 },
  };
  const price = (cost: object, ...messages: Messages) =>
    prices({ ...model, cost }, state(messages))?.input;
  const { cost } = model;
  expect(price(cost)).toBe(5);
  expect(price(cost, ...wrote(0))).toBe(5);
  expect(price(cost, ...wrote(1000), ...wrote(0))).toBe(6.25);
  expect(price(cost, ...wrote(1000, hour))).toBe(10);
  // Another model's replies say nothing of this one.
  expect(price(cost, ...wrote(1000, { model: "other" }))).toBe(5);
  expect(price(cost, ...wrote(1000, { provider: "other" }))).toBe(5);
  // A write without a price in Pi's table: unknown, never a guess.
  expect(price({ ...cost, cacheWrite: 0 }, ...wrote(1000))).toBeUndefined();
});
// Pi's own calculation per token, for a reply with this usage.
function charged(cost: Model<Api>["cost"], usage: Partial<Usage>) {
  const u = { ...structuredClone(assistant.usage), ...usage };
  const model = required(catalog[0]);
  const paid = calculateCost({ ...model, cost }, u);
  return {
    again: (1e6 * paid.cacheWrite) / u.cacheWrite,
    cached: (1e6 * paid.cacheRead) / u.cacheRead,
  };
}
const catalog = getBuiltinModels("anthropic");
const paid = (cost: Model<Api>["cost"], ...usage: Array<Partial<Usage>>) =>
  required(
    prices(
      { provider: assistant.provider, id: assistant.model, cost },
      state(
        usage.map((u) => ({
          ...assistant,
          usage: { ...assistant.usage, ...u },
        })),
      ),
    ),
  );
const table = { input: 5, output: 9, cacheRead: 0.5, cacheWrite: 6.25 };
test("the prices are those of the tier that Pi charges for the newest reply", () => {
  const cost = {
    ...table,
    // Not in order: Pi takes the highest one that the reply is above.
    tiers: [
      { ...table, inputTokensAbove: 400, input: 20, cacheRead: 3 },
      { ...table, inputTokensAbove: 200, cacheRead: 2, cacheWrite: 7 },
    ],
  };
  const sizes = [200, 201, 400, 401].map((size) => ({
    input: 10,
    cacheRead: size - 110,
    cacheWrite: 100,
  }));
  for (const usage of sizes) {
    const { again, cached } = charged(cost, usage);
    const failed = { input: 0 };
    const found = paid(cost, required(sizes[3]), usage, failed);
    expect(found.input).toBeCloseTo(again, 9);
    expect(found.cacheRead).toBeCloseTo(cached, 9);
  }
  // No reply yet: the base prices.
  expect(paid(cost)).toEqual({ input: 5, cacheRead: 0.5 });
});
test("short and long cache writes are weighted as Pi charges them", () => {
  for (const cacheWrite1h of [0, 1, 250, 1000]) {
    const usage = { cacheRead: 50, cacheWrite: 1000, cacheWrite1h };
    const { again } = charged(table, usage);
    expect(paid(table, usage).input).toBeCloseTo(again, 9);
  }
});
test("without prices the page has both numbers, no break-even and the command", async () => {
  const text = await shower(
    state([user, ...step("a", 1024), ...step("b", 1024), stop, user]),
  )("pictx");
  expect(text).toContain(
    `${effect("2 unedited results", 2070, 6)}\n${command("id-3", "id-1")}`,
  );
});
test("a reply that stays counts, with the note in place of its output", () => {
  const beside = {
    ...assistant,
    content: [
      { type: "text" as const, text: "SAID" },
      ...assistant.content.map((c) => ({ ...c, id: "a" })),
    ],
  };
  const output = required(step("a", 1500)[1]);
  // Frees 1500 - 6 and 11 + 1024. Behind the reply: the note 6, 3 and 3.
  expect(lines([user, beside, output, ...step("b", 1024), stop, user])[0]).toBe(
    effect("2 unedited results", 2529, 12, "1 more request"),
  );
});
const edited = () => {
  const manager = state([
    user,
    ...step("a", 3000),
    ...step("b", 1200),
    ...step("c", 1300),
    stop,
    user,
  ]);
  const { digest } = required(readView(manager).pairs.get("id-1"));
  const data = {
    v: 1,
    id: "id-1",
    digest,
    action: "exclude",
    origin: "model",
    authorization: "automatic",
  };
  manager.append({ type: "custom", customType: kind, data });
  return manager;
};
test("an edited result is neither counted nor offered; after a compaction the break-even is unknown", () => {
  const view = readView(edited());
  expect(groupLines(view, access, false, () => tenth)).toEqual([
    effect("2 unedited results", 2522, 6, "1 more request"),
    command("id-5", "id-3"),
  ]);
  expect(groupLines(view, access, true, () => tenth)).toEqual([
    effect("2 unedited results", 2522, "?"),
    command("id-5", "id-3"),
  ]);
});
test("with more large results than tidy accepts, the largest twelve are the group", () => {
  // The first, 1024, is the smallest and stays, in front of the others.
  const steps = Array.from("abcdefghijklm").flatMap((id, i) =>
    step(id, 1024 + i),
  );
  const ids = Array.from({ length: 12 }, (_, i) => `id-${25 - 2 * i}`);
  // Frees 12 × (11 + 1024) + 78.
  expect(lines([user, ...steps, stop, user])).toEqual([
    effect("12 largest of 13 unedited results", 12_498, 6, "1 more request"),
    command(...ids),
  ]);
});
test("no lines without model edits, without groups or without a large result", () => {
  const two = [user, ...step("a", 1024), ...step("b", 1024), stop, user];
  expect(lines(two)).toHaveLength(2);
  expect(lines(two, { ...access, edit: false })).toEqual([]);
  expect(lines(two, { ...access, batches: false })).toEqual([]);
  expect(
    lines([user, ...step("a", 1023), ...step("b", 1023), stop, user]),
  ).toEqual([]);
  expect(lines([user])).toEqual([]);
});
const shower = (
  manager: ReturnType<typeof state>,
  model = {},
  carried = false,
) => {
  const ctx = context({
    sessionManager: manager,
    isProjectTrusted: () => true,
    model,
  });
  if (carried) {
    registerReplay(ctx.sessionManager, {
      decisions,
      evidence: () => undefined,
      carriedUsers: () => [],
    });
  }
  return async (text: string, may: typeof access | null = access) => {
    const run = discovery(
      api({ getActiveTools: () => ["bash"], getSettings: () => ({}) }),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => may ?? undefined,
    );
    return required((await run(text, "call", ctx)).content[0]).text;
  };
};
const listed = (text: string) =>
  Array.from(text.matchAll(/^(id-\d+) (?:original|excluded) /gmu), (m) => m[1]);
test("the plain page lists unedited results first, largest first; other lists stay", async () => {
  const show = shower(edited());
  const text = await show("pictx");
  expect(text).toContain(" · unedited first, largest first · 3 · page 1/1 · ");
  expect(listed(text)).toEqual(["id-5", "id-3", "id-1"]);
  expect(listed(await show("pictx list largest"))).toEqual([
    "id-1",
    "id-5",
    "id-3",
  ]);
  const oldest = await show("pictx list oldest");
  expect(oldest).toContain(" · oldest · 3 · page 1/1 · ");
  expect(listed(oldest)).toEqual(["id-1", "id-3", "id-5"]);
  // Where no group can be made, the plain page is that list.
  for (const may of [
    { ...access, edit: false },
    { ...access, batches: false },
  ]) {
    const plain = await show("pictx", may);
    expect(plain).toContain(" · oldest · 3 · page 1/1 · ");
    expect(listed(plain)).toEqual(["id-1", "id-3", "id-5"]);
  }
});
test("the next page misses no result, with and without edited ones", async () => {
  const messages = [
    user,
    ...Array.from("abcdefg").flatMap((id, i) => step(id, 10 + i)),
    stop,
    user,
  ];
  const manager = state(messages);
  const show = shower(manager);
  const first = await show("pictx");
  expect(first).toContain(" · largest first · 7 · page 1/2 · ");
  expect(first).toContain("\nNext: pictx list largest 2");
  const rest = await show("pictx list largest 2");
  expect([...listed(first), ...listed(rest)]).toEqual(
    [13, 11, 9, 7, 5, 3, 1].map((n) => `id-${n}`),
  );
  const { digest } = required(readView(manager).pairs.get("id-13"));
  const data = {
    v: 1,
    id: "id-13",
    digest,
    action: "exclude",
    origin: "model",
    authorization: "automatic",
  };
  manager.append({ type: "custom", customType: kind, data });
  const after = await show("pictx");
  expect(listed(after)).toEqual([11, 9, 7, 5, 3, 1].map((n) => `id-${n}`));
  // Its page 2 would repeat id-1 and hide id-13.
  expect(after).toMatch(/\nNext: pictx list largest$/mu);
});
test("only the plain page has the lines, between its list and the locked results", async () => {
  const show = shower(
    state([
      user,
      ...step("a", 1024),
      ...step("b", 1024),
      ...step("f", 1500, true),
      stop,
      user,
    ]),
    { cost: { ...half, output: 77, cacheWrite: 88 }, name: "SECRET_MODEL" },
  );
  const text = await show("pictx");
  const marks = ["id-1 original", "Omitting the", "Run alone:", "Locked,"];
  const places = marks.map((mark) => text.indexOf(mark));
  expect(places).not.toContain(-1);
  expect(places).toEqual(places.toSorted((a, b) => a - b));
  // Frees 2070; behind stand 11 + 1500, 3 and 3.
  expect(text).toContain(
    effect("2 unedited results", 2070, 1517, "1 more request"),
  );
  expect(text).not.toMatch(/RAW_|PRIVATE|SECRET|fixture|77|88/);
  for (const other of ["pictx list", "pictx list largest", "pictx find a"]) {
    expect(await show(other)).not.toContain("Omitting the");
  }
  const readonly = await show("pictx", { ...access, edit: false });
  expect(readonly).not.toMatch(/Omitting the|tidy/);
});

// 100 tokens, in front of everything that is kept.
const summary = "SUM_".repeat(100);
const compact = (manager: ReturnType<typeof state>, firstKeptEntryId: string) =>
  manager.append({
    type: "compaction",
    summary,
    firstKeptEntryId,
    tokensBefore: 9999,
  });
const say = (manager: ReturnType<typeof state>, ...messages: Messages) => {
  for (const message of messages) {
    manager.append({ type: "message", message });
  }
};
// The first turn, id-0 to id-3, is summarized; the second, from id-4, is kept.
const once = () => {
  const manager = state([user, ...step("a", 3000), stop, user]);
  say(manager, ...step("b", 1500), ...step("s", 1000), stop);
  compact(manager, "id-4");
  say(manager, user, ...step("c", 1024), stop);
  return manager;
};
const priced = { cost: tenth };
test("after a compaction the page counts what is really sent behind the group", async () => {
  const manager = once();
  say(manager, user);
  const text = await shower(manager, priced)("pictx");
  expect(listed(text)).toEqual(["id-5", "id-12", "id-7"]);
  // Frees 11 + 1500 and 11 + 1024. Behind: 11 + 1000, "FINAL_MARK" 3 and
  // "USER_MARK" 3, twice. Neither the summary nor the first turn counts.
  // 9 × 1023 / 2546 = 3.6.
  expect(text).toContain(
    `${effect("2 unedited results", 2546, 1023, "4 more requests")}\n${command("id-5", "id-12")}`,
  );
  // Before: the summary 100 and "USER_MARK" 3. After: the other two results
  // with 1011 and 1035, and 3 four times.
  expect(await shower(manager)("pictx impact id-5")).toContain(
    "before ~103, pair ~1511, after ~2058.",
  );
});
const thrice = () => {
  const manager = once();
  // The third keeps from the same turn, so the second lies inside its range.
  compact(manager, "id-11");
  say(manager, user, ...step("f", 800, true), ...step("d", 1200), stop);
  compact(manager, "id-11");
  say(manager, user);
  return manager;
};
test("after three compactions only the last summary and its kept part count", async () => {
  const manager = thrice();
  const text = await shower(manager, priced)("pictx");
  expect(listed(text)).toEqual(["id-19", "id-12"]);
  // Frees 11 + 1200 and 11 + 1024. Behind id-12: 11 + 800, and 3 four times.
  // 9 × 823 / 2246 = 3.3.
  expect(text).toContain(
    `${effect("2 unedited results", 2246, 823, "4 more requests")}\n${command("id-19", "id-12")}`,
  );
});
test("where user messages can be put back after a compaction, positions stay unknown", async () => {
  const unknown = /before \?, pair ~1035, after \?\./;
  const guarded = shower(thrice(), priced, true);
  expect(await guarded("pictx")).toContain(
    effect("2 unedited results", 2246, "?"),
  );
  expect(await guarded("pictx impact id-12")).toMatch(unknown);
  // --hand-pictx has no page, only the estimate for one ID.
  const explicit = shower(thrice(), priced);
  expect(await explicit("pictx impact id-12", null)).toMatch(unknown);
  // Without a compaction nothing is missing that could be put back.
  const whole = shower(edited(), priced, true);
  expect(await whole("pictx")).toContain(
    "breaks even after ~1 more request for omission only;",
  );
});
