// `pictx drop` and `pictx keep`, about the Bash output just before: alone, or at the start of
// an ordinary command. Under `keep` the facts can have several lines. They end at a line that
// is only `--`, and only what is below it is a command. So no fact ever reaches a shell.

const start = /^\s*pictx[ \t]+(drop|keep)(?![\w-])/u;
export type FirstLine = {
  action: "drop" | "keep";
  /** The facts in one line, as they are saved. */
  text: string;
  /** The command, as it was written. */
  rest: string;
};
export const meansPrevious = (command: string) => start.test(command);
export function firstLine(command: string): FirstLine | undefined {
  const [whole = "", action] = start.exec(command) ?? [];
  const body = command.slice(whole.length);
  return action === "keep" ? kept(body) : action ? dropped(body) : undefined;
}
const something = (rest: string) => (rest.trim() ? rest : "");
// It has no text, so the line between is not needed.
function dropped(body: string): FirstLine | undefined {
  const below = /^[ \t]*(?:\r?\n([^]*))?$/u.exec(body);
  if (!below) {
    return undefined;
  }
  const rest = (below[1] ?? "").replace(/^\s*--[ \t]*(?:\r?\n|$)/u, "");
  return { action: "drop", text: "", rest: something(rest) };
}
function kept(body: string): FirstLine {
  const lines = body.split("\n");
  const end = separator(lines);
  return {
    action: "keep",
    text: oneLine(lines.slice(0, end).join("\n")),
    rest: something(lines.slice(end + 1).join("\n")),
  };
}
/** The line that ends the facts, or the end of them all. */
function separator(lines: Array<string>) {
  const found = lines.flatMap((line, i) =>
    i && line.trim() === "--" ? [i] : [],
  );
  const closed = (end: number) => !open(lines.slice(0, end).join("\n"));
  // One inside quotes or a here-document belongs to the facts. What never ends is neither.
  return (
    found.find(closed) ??
    (closed(lines.length) ? undefined : found[0]) ??
    lines.length
  );
}

const header =
  /^("?)(\$\()?(?:cat[ \t]*)?<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\3[ \t]*$/u;
/** A text that starts as a here-document: its lines, and what has to stand after it. */
function hereDocument(text: string) {
  const [first = "", ...lines] = text.trim().split(/\r?\n/u);
  const [, quote = "", substitution, , tag] = header.exec(first) ?? [];
  const end = lines.findIndex((line) => line.trim() === tag);
  return tag
    ? { lines, end, closing: (substitution ? ")" : "") + quote }
    : undefined;
}
/** Whether it starts with a quote or a here-document that does not end in it. */
function open(text: string) {
  const document = hereDocument(text);
  if (document) {
    return document.end < 0;
  }
  const quote = text.trimStart()[0];
  return (
    (quote === '"' || quote === "'") &&
    withoutEscapes(text, quote).split(quote).length % 2 === 0
  );
}
const withoutEscapes = (text: string, quote: string) =>
  quote === '"'
    ? text.replaceAll(/\\[^]/gu, "")
    : text.replaceAll(String.raw`'\''`, "");
function oneLine(text: string) {
  const whole = text.trim();
  return (insideDocument(whole) ?? insideQuotes(whole) ?? whole)
    .split(/\r?\n/u)
    .map((line) => line.replaceAll("\t", " ").trim())
    .filter(Boolean)
    .join("; ");
}
function insideDocument(text: string) {
  const found = hereDocument(text);
  if (!found || found.end < 0) {
    return undefined;
  }
  const { lines, end, closing } = found;
  const after = lines
    .slice(end + 1)
    .join("")
    .replaceAll(/\s/gu, "");
  return after === closing ? lines.slice(0, end).join("\n") : undefined;
}
// Only quotes around all of it: `"a" and "b"` has others.
function insideQuotes(text: string) {
  const quote = text[0];
  if (
    (quote !== '"' && quote !== "'") ||
    !/^(?:"(?:[^"\\]|\\[^])*"|'(?:[^']|'\\'')*')$/u.test(text)
  ) {
    return undefined;
  }
  const inner = text.slice(1, -1);
  return quote === '"'
    ? inner.replaceAll(/\\(["\\$`])/gu, "$1")
    : inner.replaceAll(String.raw`'\''`, "'");
}
