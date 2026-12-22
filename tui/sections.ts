import { Marked, truncateToWidth } from "@earendil-works/pi-tui";
import { Reply } from "./view-reply.ts";
import { rail, branch, indent, paint, clean } from "./view-style.ts";
import { copyText } from "./copy.ts";
import type { Mark, Source } from "./copy.ts";

type Part = { raw: string; block?: Source; foldable?: boolean };
function parts(text: string) {
  const out: Array<Part> = [];
  let prose = "";
  const flush = () => {
    if (prose.trim()) {
      out.push({ raw: prose.replaceAll(/^\n+|\n+$/gu, "") });
    }
    prose = "";
  };
  const tokens = new Marked().lexer(text);
  for (const token of tokens) {
    if (token.type === "code" && typeof token.text === "string") {
      flush();
      out.push({
        raw: token.raw,
        block: { kind: "Code", value: token.text },
        foldable: token.text.split("\n").length > 10,
      });
    } else if (token.type === "table") {
      flush();
      out.push({ raw: token.raw, block: { kind: "Table", value: token.raw } });
    } else {
      prose += token.raw;
    }
  }
  flush();
  // Preserve references whose definitions live across a table or code block.
  const defs = tokens
    .filter((t) => t.type === "def")
    .map((t) => t.raw)
    .join("\n");
  if (defs && out.length > 1) {
    for (const part of out) {
      if (
        part.block?.kind !== "Code" &&
        part.raw.includes("[") &&
        !part.raw.includes(defs)
      ) {
        part.raw += "\n\n" + defs;
      }
    }
  }
  return out;
}
export function sections(text: string, reply: string | null) {
  const source = copyText(text);
  const all = parts(source);
  const whole: Source | undefined =
    reply === null
      ? undefined
      : {
          kind: "Markdown",
          value: reply === text ? source : copyText(reply),
        };
  return all.map(({ raw, block, foldable }, index) => {
    const markdown = new Reply(clean(raw.replaceAll("\t", "    ")));
    const draw = (width: number, open: boolean, mark: Mark) => {
      if (block) {
        mark(0, block);
      }
      if (index === 0) {
        mark(0, whole);
      }
      const rows = markdown.render(width - 4);
      const rendered =
        block?.kind === "Code" && rows.length >= 3 ? rows.slice(1, -1) : rows;
      const fold = foldable && !open && rendered.length > 8;
      const body = (fold ? rendered.slice(0, 8) : rendered).map(
        (line, i) => (i ? indent : branch) + line,
      );
      if (fold) {
        body.push(
          indent +
            paint(
              "muted",
              truncateToWidth(
                `… ${rendered.length - 8} more lines · click to expand`,
                width - 4,
              ),
            ),
        );
      }
      return [rail, ...body];
    };
    return { draw, foldable };
  });
}
