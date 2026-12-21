import { present } from "../src/values.ts";
import { highlightCode } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { shellLayout, shellStatements } from "./shell-layout.ts";
import { paint } from "./view-style.ts";
import { lightMode, monochrome } from "./activity.ts";

// Don't run a synchronous grammar over arbitrarily large commands or streaming fences.
const limit = 16_384;

// Only recognize simple interpreter invocations. This is display metadata, not a
// shell parser: leave incomplete, redirected or compound invocations to Bash.
const heredoc = /^\s*(python(?:3(?:\.\d+)?)?|node|bun(?: run)?)(?:\s+-)?\s*<</;
const inline =
  /^(\s*(python(?:3(?:\.\d+)?)?\s+-c|(?:node|bun)\s+-e)\s+)(?:'([^']*)'|"([^"\\]*)")\s*;?\s*$/;

function languageFor(invocation: string) {
  if (invocation.startsWith("python")) {
    return "python";
  }
  return invocation.startsWith("bun") ? "typescript" : "javascript";
}

// Bash's grammar knows builtins, but treats external programs as ordinary
// text. Only replace a literal leading word that isn't already a styled token.
function commandHead(line: string, styled: string) {
  const match = /^(\s*)([a-zA-Z_][\w.+-]*)(?=\s|$)/.exec(line);
  if (!match) {
    return styled;
  }
  const name = present(match[2]);
  const start = styled.indexOf(name);
  const end = start + name.length;
  if (
    start < 0 ||
    stripTerminalSequences(styled.slice(0, start)) !== match[1] ||
    !styled.startsWith(" ", end)
  ) {
    return styled;
  }
  let tail = styled.slice(end);
  if (/^(?:pictx|git|gh|bun|npm|pnpm|yarn|cargo|docker|hc)$/.test(name)) {
    tail = tail.replace(
      /^( +)([a-z][\w-]*)\b/,
      (_, gap: string, verb: string) => gap + paint("subcommand", verb),
    );
  }
  // Retain Pi's spans for arguments, strings and comments.
  return styled.slice(0, start) + paint("executable", name) + tail;
}

function bash(source: string) {
  const rows = highlightCode(source, "bash");
  const lines = source.split("\n");
  for (const { index, line, end } of shellStatements(source)) {
    rows[index] = commandHead(line, inlineScript(line) ?? present(rows[index]));
    const invocation = heredoc.exec(line)?.[1];
    if (!invocation || end <= index + 1) {
      continue;
    }
    const body = lines.slice(index + 1, end).join("\n");
    highlightCode(body, languageFor(invocation)).forEach((row, offset) => {
      rows[index + 1 + offset] = row;
    });
  }
  return rows;
}

function inlineScript(line: string) {
  const match = inline.exec(line);
  const script = match?.[3] ?? match?.[4];
  if (script && match?.[1]) {
    const start = match[1].length + 1;
    return (
      line.slice(0, start) +
      highlightCode(script, languageFor(present(match[2]))).join("\n") +
      line.slice(start + script.length)
    );
  }
  return undefined;
}

// Input has already been cleaned by the transcript renderer. Never allow a
// formatter to change visible source, even on malformed or partial input.
export function syntaxLines(source: string, info = "") {
  if (monochrome || source.length > limit) {
    return source.split("\n");
  }
  const language = info.trim().split(/\s+/, 1)[0]?.toLowerCase();
  try {
    const rows =
      language === "bash" || language === "sh" || language === "shell"
        ? bash(source)
        : highlightCode(source, language);
    if (stripTerminalSequences(rows.join("\n")) === source) {
      return rows;
    }
  } catch {
    // A failed highlighter must not prevent the operator inspecting a command.
  }
  return source.split("\n");
}

// Cache per transcript entry, not in a process-wide map of command contents.
// Rewrap the same styled string on resize and retokenize on light/dark changes.
export function commandInk(source: string, language: string, prefixWidth = 2) {
  let cached: { light: boolean; value: string } | undefined;
  return () => {
    if (cached?.light !== lightMode) {
      const code =
        language === "bash" && source.length <= limit
          ? shellLayout(source)
          : source;
      const rows = syntaxLines(code, language);
      // Align original and inserted line breaks alike, after tokenization so
      // the display indent never becomes part of a heredoc delimiter or body.
      const padding = " ".repeat(prefixWidth);
      const value = rows
        .map((row, i) => (i && row ? padding + row : row))
        .join("\n");
      cached = { light: lightMode, value };
    }
    return cached.value;
  };
}
