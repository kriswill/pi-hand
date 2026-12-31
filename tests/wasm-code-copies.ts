// What Markdown reads as code stays as it is in a copied reply, whatever stands around it.
import { marked } from "marked";
import { answersTo } from "./wasm-check.ts";

const bits = [
  "- a\n",
  "1. one\n",
  "## H\n",
  "---\n",
  "* * *\n",
  "text\n",
  "> q\n",
  "\n",
  "\n",
  String.raw`    sed '\(x_1\)'` + "\n",
  "```\n\\(y_1\\)\n```\n",
  "| a |\n",
  "  more\n",
  "`c\n\\(z_1\\)` d\n",
];
/** Without the marks that a formula gets. */
function codes(text: string) {
  const found: Array<string> = [];
  void marked.walkTokens(marked.lexer(text), (token) => {
    if (
      (token.type === "code" || token.type === "codespan") &&
      !/^[xyz]_1$/u.test(token.raw.replaceAll("`", ""))
    ) {
      found.push(token.raw.trim());
    }
  });
  return found.join("\n");
}
export function codeStays(count: number) {
  let seed = 5;
  function next(n: number) {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return (seed >>> 16) % n;
  }
  const replies = Array.from({ length: count }, () =>
    Array.from({ length: 2 + next(7) }, () => bits[next(bits.length)]).join(""),
  );
  const got = answersTo(replies.map((text) => ({ ask: "github", text })));
  for (const [i, reply] of replies.entries()) {
    const copy = got[i]?.[0] ?? "";
    if (codes(copy) !== codes(reply)) {
      throw Error(`Code has changed: ${JSON.stringify([reply, copy])}`);
    }
  }
}
