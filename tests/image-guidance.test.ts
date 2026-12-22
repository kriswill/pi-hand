import { expect, test } from "bun:test";
import { setupImageWindow } from "../src/context/image-window.ts";
import { discovery, hint } from "../src/context/pictx.ts";
import { state } from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";

const a = "img-0123456789abcdef0123-1";
const b = "show-01234567-abcd-4567";
function fixture(enabled = true) {
  const pi = api({ on: hooks().on, getActiveTools: () => ["bash"] });
  const images = setupImageWindow(pi, () => enabled);
  const run = discovery(pi, undefined, undefined, undefined, undefined, images);
  const ctx = context({
    sessionManager: state(),
    hasUI: true,
    hasPendingMessages: () => false,
    isProjectTrusted: () => true,
    model: { input: ["image", "text"] },
  });
  return async (command: string) => {
    const result = await run(command, "call", ctx);
    expect(result.isError).toBe(true);
    return result.content[0]?.text;
  };
}

test("bare image errors correct only submitted syntax, never resolve a target", async () => {
  const run = fixture();
  for (const id of [a, b]) {
    const expected = `Use pictx image ID [ID [ID]] for up to three distinct img- references or one show- reference. Run one command alone, not in parallel:\npictx image ${id}`;
    expect(await run(`pictx ${id}`)).toBe(expected);
    expect(await run(`pictx ${id}; pictx ${b};pictx ${a}`)).toBe(expected);
  }
  expect(await fixture(false)(`pictx ${a}`)).toBe(hint);
});

test("mixed, malformed, and arbitrary input retains generic errors", async () => {
  const run = fixture();
  for (const args of [
    "other",
    "img-short-1",
    "show-000000000000000000",
    `${a} ${b}`,
    `${a};`,
    `${a}; pictx status`,
    `${a}; echo foo`,
    `${a} | cat`,
    `${a}$(echo foo)`,
  ]) {
    expect(await run(`pictx ${args}`)).toBe(hint);
  }
  expect(await run(`pictx ${a}\n`)).toBe("Invalid pictx input");
});
