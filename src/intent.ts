import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { field } from "./values.ts";

export function purpose(value: unknown) {
  const label =
    typeof value === "string"
      ? stripTerminalSequences(value)
          .replaceAll(/[\p{Cc}\p{Cf}\s]+/gu, " ")
          .trim()
      : "";
  return Array.from(label).slice(0, 160).join("") || "No Bash description";
}
// A human-readable footer on the existing result, not an extra history entry.
// Append rather than prepend: selective read line numbers still start at stdout.
export function labeledReceipt(
  text: string,
  description: unknown,
  status: string,
  clipped: boolean,
) {
  const footer = `${JSON.stringify(purpose(description))} · ${status}${clipped ? " · truncated" : ""}${text ? "" : " · no output"}`;
  return {
    body: text ? `${text}\n\n${footer}` : footer,
    details: {
      piHandReceipt: { length: text.length, footer, clipped, status },
    },
  };
}
// Never infer an outcome, title, or boundary from arbitrary shell text. Unknown
// or translated receipts (including old sessions) keep every byte on display.
export function splitReceipt(text: string, details: unknown) {
  const marker = field(details, "piHandReceipt");
  const length = field(marker, "length"),
    footer = field(marker, "footer"),
    clipped = field(marker, "clipped");
  if (
    typeof length !== "number" ||
    !Number.isSafeInteger(length) ||
    length < 0 ||
    length > text.length ||
    typeof footer !== "string" ||
    !footer ||
    typeof clipped !== "boolean"
  ) {
    return;
  }
  if (text.slice(length) !== (length ? "\n\n" : "") + footer) {
    return;
  }
  const raw = field(marker, "status");
  const status = typeof raw === "string" ? purpose(raw) : undefined;
  return { output: text.slice(0, length), clipped, status };
}
export function outcome(
  failed: boolean,
  output: string,
  receipt?: ReturnType<typeof splitReceipt>,
) {
  return [
    failed ? "Failed" : "OK",
    receipt?.status,
    receipt?.clipped ? "truncated" : "",
    output ? "" : "no output",
  ]
    .filter(Boolean)
    .join(" · ");
}
