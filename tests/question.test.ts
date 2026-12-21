import { test, expect } from "bun:test";
import { context } from "./pi-fixture.ts";
import { askUser, questionTitle } from "../src/question.ts";
import { ordinaryBash } from "../src/context/inventory.ts";
import { assistantMessage } from "./messages.ts";
const command = 'pi-hand:ask {"text":"Which?","choices":["A","B"]}';
test("question responses are not ordinary shell output", () => {
  const call = {
    type: "toolCall",
    id: "q",
    name: "bash",
    arguments: { command },
  } as const;
  expect(ordinaryBash(assistantMessage({ content: [call] }))).toBe(false);
  expect(
    ordinaryBash(
      assistantMessage({
        content: [{ ...call, arguments: { command: "echo hi" } }],
      }),
    ),
  ).toBe(true);
});
test("unavailable and malformed question requests never reach the panel", async () => {
  let asked = false;
  const ctx = context({
    ui: {
      select: async () => {
        asked = true;
        return "A";
      },
      setStatus() {},
    },
  });
  for (const allowed of [undefined, () => false]) {
    expect((await askUser(command, ctx, allowed, 2)).isError).toBe(true);
  }
  expect(
    (await askUser(command + "; echo not-run", ctx, () => true, 2)).isError,
  ).toBe(true);
  expect(asked).toBe(false);
});
test("an answer cannot cross a session switch, cancellation or revoked permission", async () => {
  for (const reason of ["session", "abort", "trust"]) {
    const abort = new AbortController();
    let allowed = true,
      id = "first",
      closed = "";
    const ctx = context({
      sessionManager: { getSessionId: () => id },
      ui: {
        select: async (title, options) => {
          expect(title).toBe(questionTitle);
          if (reason === "session") {
            id = "next";
          } else if (reason === "abort") {
            abort.abort();
          } else {
            allowed = false;
          }
          closed = options[0] ?? "";
          return "A";
        },
        setStatus(key, token) {
          expect(key).toBe(questionTitle);
          expect(token).toBe(closed);
        },
      },
    });
    const result = await askUser(command, ctx, () => allowed, 2, abort.signal);
    expect(result.content[0]?.text).toContain("Question skipped");
  }
});
