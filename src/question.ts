import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import { objectJSON, field } from "./values.ts";
export const questionTitle = "pi-hand:question-v1";
export const askCommand = /^pi-hand:ask(?![\w-])/u;
export function isQuestion(name: string, command: unknown) {
  return (
    name === "bash" &&
    typeof command === "string" &&
    askCommand.test(command.trimStart())
  );
}
export function questionResult(details: unknown) {
  return field(details, "piHandQuestion") === 1;
}
export const busyQuestion = "\u0000busy";
export const askHint =
  'For a clarification, Bash pi-hand:ask {"text":"Which layout?","choices":["Stacked","Split"]} or omit choices for text. Ask one question per batch. Never request secrets or authorization. A skip is not consent.';
function phrase(value: unknown, limit: number) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > limit ||
    /[\p{Cs}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
  ) {
    throw Error(`Use 1–${limit} printable characters`);
  }
  return value.trim();
}
export function question(value: unknown) {
  const text = phrase(field(value, "text"), 140);
  const raw = field(value, "choices");
  if (raw === undefined) {
    return { text, choices: [] };
  }
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 5) {
    throw Error("Provide 2–5 choices, or omit choices for text");
  }
  const choices = raw.map((v: unknown) => phrase(v, 48));
  if (new Set(choices).size !== choices.length) {
    throw Error("Use distinct choices");
  }
  return { text, choices };
}
export function answer(value: unknown, choices: Array<string>) {
  const text = phrase(value, 500);
  if (choices.length && !choices.includes(text)) {
    throw Error("Unknown choice");
  }
  return text;
}
export function readQuestion(command: string) {
  return question(objectJSON(command.trimStart().slice("pi-hand:ask".length)));
}
function result(text: string, isError = false) {
  return {
    content: [{ type: "text" as const, text }],
    details: { piHandQuestion: 1 as const },
    isError,
  };
}
export async function askUser(
  command: string,
  ctx: ExtensionContext,
  allowed: ((ctx: ExtensionContext) => boolean) | undefined,
  timeout: number,
  signal?: AbortSignal,
) {
  if (!allowed?.(ctx) || signal?.aborted) {
    return result("Questions unavailable.", true);
  }
  const id = ctx.sessionManager.getSessionId();
  const token = randomUUID();
  try {
    const prompt = readQuestion(command);
    const payload = JSON.stringify(
      prompt.choices.length ? prompt : { text: prompt.text },
    );
    const value = await ctx.ui.select(questionTitle, [token, payload], {
      signal,
      timeout: Math.min(120_000, Math.max(1, Math.floor(timeout * 1000))),
    });
    if (
      value === undefined ||
      signal?.aborted ||
      !allowed(ctx) ||
      ctx.sessionManager.getSessionId() !== id
    ) {
      return result("Question skipped. No answer provided.");
    }
    return submitted(value, prompt.choices);
  } catch {
    return result(
      "Invalid question or answer. Use pi-hand:ask with text and optionally 2–5 distinct choices.",
      true,
    );
  } finally {
    ctx.ui.setStatus(questionTitle, token);
  }
}

function submitted(value: string, choices: Array<string>) {
  if (value === busyQuestion) {
    return result(
      "Question not shown: another dialog is active. Ask separately.",
      true,
    );
  }
  return result(`User answer: ${answer(value, choices)}`);
}
