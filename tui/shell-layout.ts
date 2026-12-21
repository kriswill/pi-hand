// Only reflow simple command lists. Do not try to parse nested shell syntax;
// if we lose track of quoting, preserve the rest of the script verbatim.
const token =
  /\\.|\$'(?:\\.|[^'\\])*'|'[^']*'|"(?:\\.|[^"\\`$]|\$(?!\())*"|[\\'"`#;(){}]|<</g;
const bodyStart = /^<<-?\s*(['"]?)([a-zA-Z_]\w*)\1\s*$/;

function separators(line: string) {
  const breaks: Array<number> = [];
  for (const match of line.matchAll(token)) {
    const part = match[0];
    const at = match.index;
    if (part === "#" && (at === 0 || /[\s;|&]/.test(line.charAt(at - 1)))) {
      break;
    }
    if (part === "<<") {
      const marker = bodyStart.exec(line.slice(at))?.[2];
      return marker
        ? { marker, stripTabs: line.startsWith("<<-", at), breaks: [] }
        : undefined;
    }
    if (part === ";") {
      if (/[;&]/.test(line.charAt(at + 1))) {
        return;
      }
      breaks.push(at + 1);
    } else if (part.length === 1 && part !== "#") {
      return;
    }
  }
  return { breaks };
}

function delimiter(
  lines: Array<string>,
  start: number,
  marker: string,
  stripTabs: boolean,
) {
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if ((stripTabs ? line?.replace(/^\t+/, "") : line) === marker) {
      return i;
    }
  }
  return -1;
}

// Yield only known command boundaries. Quoted continuations, substitutions
// and ambiguous redirects stop overlays, but Pi still highlights the script.
export function* shellStatements(source: string) {
  const lines = source.split("\n");
  let skip = -1;
  for (const [index, line] of lines.entries()) {
    if (index <= skip) {
      continue;
    }
    const parsed = separators(line);
    if (!parsed) {
      return;
    }
    let end = index;
    if (parsed.marker) {
      end = delimiter(lines, index + 1, parsed.marker, parsed.stripTabs);
      if (end < 0) {
        return;
      }
      skip = end;
    }
    yield { index, line, end, breaks: parsed.breaks };
  }
}

export function shellLayout(source: string) {
  if (!source.includes(";")) {
    return source;
  }
  const lines = source.split("\n");
  for (const { line, index, breaks } of shellStatements(source)) {
    if (breaks.length) {
      lines[index] = reflow(line, breaks);
    }
  }
  return lines.join("\n");
}

function reflow(line: string, breaks: Array<number>) {
  const indent = line.length - line.trimStart().length;
  if (indent > 32) {
    return line;
  }
  const padding = " ".repeat(indent);
  const parts = [];
  let start = 0;
  for (const end of breaks) {
    let next = end;
    while (line[next] === " ") {
      next++;
    }
    if (next === line.length || line[next] === "#") {
      break;
    }
    parts.push(line.slice(start, end));
    start = next;
  }
  parts.push(line.slice(start));
  return parts.join("\n" + padding);
}
