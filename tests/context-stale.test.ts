import { expect, test } from "bun:test";
import { setupContext } from "../src/context/commands.ts";
import { contextStale } from "../src/context/inspector.ts";
import { state } from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";

// As Pi does it: after a reload every part of the old context throws.
function refuse(): never {
  throw Error("This extension ctx is stale after session replacement");
}
test("an answer after a reload gets one plain sentence", async () => {
  const said: Array<string> = [];
  const ctx = context({
    sessionManager: state(),
    mode: "rpc",
    hasUI: true,
    isIdle: () => true,
    hasPendingMessages: () => false,
    ui: {
      notify: (text) => said.push(text),
      select: async () => {
        for (const key of Object.keys(ctx)) {
          Object.defineProperty(ctx, key, { get: refuse });
        }
        return "d:0";
      },
    },
  });
  const pi = api({
    on: hooks().on,
    getFlag: (key) => key === "hand-client",
    getActiveTools: () => [],
  });
  await setupContext(pi, () => true)("review", ctx);
  expect(said).toEqual([contextStale]);
});
