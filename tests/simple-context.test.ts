import { expect, test } from "bun:test";
import { discovery, hint } from "../src/context/pictx.ts";
import {
  decisions,
  kind,
  readView,
  registerReplay,
} from "../src/context/projection.ts";
import { setupMonitor } from "../src/context/monitor.ts";
import { setupRecall } from "../src/context/recall.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";
import {
  assistant,
  call,
  pair,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { page } from "../src/context/simple.ts";
import type { Access } from "../src/context/simple.ts";

function seeded(secret: string) {
  const manager = state([
    user,
    ...pair("one", "Dispatch amber"),
    ...pair("two", secret),
    ...pair("three", "Ordinary"),
    stop,
    user,
  ]);
  const view = readView(manager);
  for (const id of ["id-1", "id-3"]) {
    manager.append({
      type: "custom",
      customType: kind,
      data: {
        v: 1,
        id,
        digest: required(view.pairs.get(id)).digest,
        action: "exclude",
        ...(id === "id-1"
          ? { origin: "model", authorization: "automatic" }
          : null),
      },
    });
  }
  return manager;
}
function fixture(secret: string) {
  const manager = seeded(secret);
  const listeners = hooks();
  const pi = api({
    on: listeners.on,
    getActiveTools: () => ["bash"],
    getSettings: () => ({}),
  });
  const monitor = setupMonitor(pi);
  const recall = setupRecall(
    pi,
    () => true,
    () => true,
  );
  const ctx = context({
    sessionManager: manager,
    isProjectTrusted: () => true,
    hasUI: true,
    hasPendingMessages: () => false,
    model: {},
  });
  const run = discovery(
    pi,
    undefined,
    recall,
    monitor.reviewed,
    undefined,
    undefined,
    (current) => ({
      attempts: recall.remaining(current),
      edit: false,
      images: false,
      batches: false,
      automatic: false,
    }),
  );
  const sample = () =>
    monitor.signal(
      ctx,
      { tokens: 90, contextWindow: 100, percent: 90 },
      1,
      true,
      true,
    );
  return {
    listeners,
    sample,
    ctx,
    pi,
    run: async (command: string) =>
      required((await run(command, "call", ctx)).content[0]).text,
  };
}
test("browsing changes neither recall budget nor pressure acknowledgement", async () => {
  const { run, ctx, pi, listeners, sample } = fixture("HIDDEN");
  expect(sample()).toContain("HIGH");
  listeners.fire("message_end", { message: stop });
  expect(await run("pictx")).toContain("Dispatch amber");
  expect(await run("pictx find amber")).toContain("id-1");
  expect(await run("pictx inspect id-1")).toContain("4 attempts");
  expect(sample()).toContain("last review none | pressure pending");
  await run("pictx review");
  expect(sample()).not.toContain("pressure pending");
  const legacy = await discovery(pi)("pictx", "call", ctx);
  expect(required(legacy.content[0]).text).toBe(hint);
});
const none: Access = {
  attempts: 0,
  edit: false,
  images: false,
  batches: false,
  automatic: false,
};
function look(
  messages: Parameters<typeof state>[0],
  access: Partial<Access>,
  archive = "",
) {
  const manager = state(messages);
  const { sessionManager } = context({ sessionManager: manager });
  registerReplay(sessionManager, { decisions, evidence: () => archive });
  const view = readView(manager);
  const entries = [...view.pairs.values()];
  const selection = { entries, title: "oldest", page: 1 };
  return page(view, selection, sessionManager, { ...none, ...access });
}
const heading = "pictx · Context Management\n";
const ending =
  "Eligible: successful Bash steps from earlier completed turns.\nThe step must be the only call of its reply. Text or reasoning\nbeside it always stays; exclude then hides only the output.\nNo eligible results yet. Return after a later user turn.";
test("the empty reference lists only commands this session accepts", () => {
  const read = ["review", "inspect ID"];
  const single = ["summarize ID TEXT", "exclude ID", "restore ID"];
  const cases: Array<[Partial<Access>, Array<string>, string]> = [
    [{}, read, "Metadata only. This session does not offer model edits."],
    [{ paused: true }, read, "Edits are unavailable right now."],
    [
      { edit: true, automatic: true },
      [...read, ...single],
      "Run edits alone. They apply without asking.",
    ],
    [
      { edit: true },
      [...read, ...single],
      "Run edits alone. Each needs operator approval.",
    ],
    [
      { edit: true, exports: true, settled: true },
      [...read, "export", "apply", ...single],
      "Run edits alone. Export and edits need separate approvals.",
    ],
  ];
  for (const [access, commands, rule] of cases) {
    const text = look([user], access);
    expect(text).toStartWith(heading);
    expect(text).toEndWith(ending);
    expect(text).toContain(rule);
    const listed = [...text.matchAll(/^ {2}pictx (.{17}) {2}\S/gmu)];
    expect(listed.map((m) => m[1]?.trimEnd())).toEqual(commands);
    expect(text.includes("receipts")).toBe(access.settled === true);
    expect(text.includes("JSON")).toBe(access.exports === true);
    expect(text).not.toMatch(/page \d|· 0 ·|id-\d/);
    for (const line of text.split("\n")) {
      expect(line.length).toBeLessThanOrEqual(68);
    }
  }
});
test("archive and image rows appear only when there is something to open", () => {
  const image = { type: "image" as const, data: "", mimeType: "image/png" };
  const seen = [{ ...user, content: [image] }, stop, user];
  const access = { edit: true, automatic: true, images: true };
  const plain = look([user], access);
  expect(plain).not.toMatch(/evidence {2}|image ID/);
  expect(look([user], {}, "Archived\nrow")).toContain(
    "  pictx evidence           List archived Bash metadata, no recall\n",
  );
  expect(look(seen, access)).toContain(
    "  pictx image ID           Send a visible older image once\n",
  );
  expect(look(seen, { ...access, images: false })).toBe(plain);
});
test("the stated eligibility matches the inventory, and a listed page stays short", () => {
  const reasoning = { type: "thinking" as const, thinking: "Synthetic" };
  const mixed = { ...assistant, content: [reasoning, call] };
  expect(look([user, mixed, result, stop, user], { edit: true })).toContain(
    "pictx inspect id-1 · state and actions",
  );
  const failed = { ...result, isError: true };
  const several = { ...assistant, content: [call, { ...call, id: "two" }] };
  for (const turn of [
    [several, result, { ...result, toolCallId: "two" }],
    [mixed, failed],
    [assistant, failed],
  ]) {
    expect(look([user, ...turn, stop, user], { edit: true })).toStartWith(
      heading,
    );
  }
  expect(look([user, assistant, result], { edit: true })).toStartWith(heading);
  const access = { edit: true, exports: true, settled: true };
  const text = look([user, assistant, result, stop, user], access);
  expect(text).toContain("pictx inspect id-1 · state and actions");
  expect(text).toContain("pictx export alone");
  expect(text).not.toMatch(/Context Management|Discover|Manage|Eligible:/);
});
test("protected descriptions do not influence search, paging or errors", async () => {
  const a = fixture("SECRET"),
    b = fixture("unrelated");
  for (const q of [
    "",
    " list",
    " find SECRET",
    " verify",
    " inspect id-3",
    " review id-3",
    " impact id-3",
    " list 2",
  ]) {
    const value = await a.run("pictx" + q);
    expect(value).toBe(await b.run("pictx" + q));
    expect(value).not.toMatch(/SECRET|id-3/u);
  }
});

test("older takes precedence over target IDs in both profiles", async () => {
  const { pi, ctx, run } = fixture("hidden");
  const legacy = discovery(pi);
  const plain = async (q: string) =>
    required((await legacy(q, "call", ctx)).content[0]).text;
  for (const send of [run, plain]) {
    const first = await send("pictx review older");
    expect(first).toContain("Older originals");
    expect(await send("pictx review older 1")).toBe(first);
  }
  expect(await run("pictx review")).toContain("pictx impact ID for estimates");
  expect(await run("pictx impact id-5")).toContain("tokens");
  expect(await plain("pictx review")).toContain(
    "pictx review ID for estimates",
  );
});
