import { expect, test } from "bun:test";
import { discovery, hint } from "../src/context/pictx.ts";
import { kind, readView } from "../src/context/projection.ts";
import { setupMonitor } from "../src/context/monitor.ts";
import { setupRecall } from "../src/context/recall.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";
import { state, pair, user, stop } from "./context-fixture.ts";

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
