// A line for the model under a Bash result. It is saved in the details of the result, not in
// its text: so each later request, also after a resume or a fork, has the same bytes at the
// same place, while the chat, a copy and the saved output do not show it.
import type { ContextEvent } from "@earendil-works/pi-coding-agent";
import { field, isRecord } from "./values.ts";

type Messages = ContextEvent["messages"];
export type Result = Extract<Messages[number], { role: "toolResult" }>;
export const noteLine = (text: string) => `[pi-hand: ${text}]`;
// A session file is only data. Nothing but lines of this form goes on from there.
const form =
  /^\[pi-hand: [^\n[\]]{1,300}\](?:\n\[pi-hand: [^\n[\]]{1,300}\])?$/u;

export function noteOf(details: unknown) {
  const note = field(details, "piHandNote");
  return typeof note === "string" && form.test(note) ? note : undefined;
}
/** The details with one line more. */
export function withLine(details: unknown, line: string) {
  const before = noteOf(details);
  return {
    ...(isRecord(details) ? details : null),
    piHandNote: before ? `${before}\n${line}` : line,
  };
}
/** A result with another text. What the line said went with the old one. */
export function replaced(message: Result, text: string): Result {
  const { details, ...rest } = message;
  const noted = field(details, "piHandNote") !== undefined;
  return {
    ...(noted ? rest : message),
    content: [{ type: "text", text }],
  };
}
/** The one text of a Bash result, if it has no more than that. */
export function bashText(message: Messages[number] | undefined) {
  const block =
    message?.role === "toolResult" &&
    message.toolName === "bash" &&
    message.content.length === 1 &&
    message.content[0];
  return block && block.type === "text" ? block.text : undefined;
}
export function appended(message: Result, note: string): Result {
  const text = `${bashText(message) ?? ""}\n\n${note}`;
  return { ...message, content: [{ type: "text", text }] };
}
/** The same messages, with the saved lines where they belong. */
export function withNotes(messages: Messages) {
  return messages.map((message) => {
    const note =
      message.role === "toolResult" ? noteOf(message.details) : undefined;
    return note &&
      message.role === "toolResult" &&
      bashText(message) !== undefined
      ? appended(message, note)
      : message;
  });
}
