import { test, expect } from "bun:test";
import { context } from "./pi-fixture.ts";
import { askUser, questionTitle } from "../src/question.ts";
import { inventory } from "../src/context/inventory.ts";
import {
  state,
  call,
  assistant,
  result,
  stop,
  user,
} from "./context-fixture.ts";
import { readQuestion } from "../src/question.ts";
import { Conversation } from "../tui/view.ts";
const command = 'pi-hand:ask {"text":"Which?","choices":["A","B"]}';
test("only a marked result is a protected operator answer", () => {
  const a = { ...assistant, content: [{ ...call, arguments: { command } }] };
  for (const marked of [true, false]) {
    const r = {
      ...result,
      details: marked ? { piHandQuestion: 1 } : undefined,
    };
    const { pairs } = inventory(
      state([user, a, r, stop, user, stop]).buildSessionProjection(),
    );
    expect(pairs.size).toBe(marked ? 0 : 1);
    const chat = new Conversation(() => {});
    chat.tool("call", "bash", { command });
    chat.result("call", "User answer: A", false, marked);
    expect(chat.render(80).join(" ").includes("You: A")).toBe(marked);
  }
});
test("malformed UTF-16 choices are rejected", () => {
  expect(() =>
    readQuestion(
      String.raw`pi-hand:ask {"text":"Which?","choices":["\ud800","\ud801"]}`,
    ),
  ).toThrow();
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
