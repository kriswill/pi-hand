// What Markdown reads as code stays as it is in a copied reply, whatever stands around it, and
// every formula outside of code is converted.
import { answersTo } from "./wasm-check.ts";

const bits = [
  "- a\n",
  "1. one\n",
  "2024. x\n",
  "2. two\n",
  "  - in\n",
  "   1. in\n",
  "## H\n",
  "---\n",
  "* * *\n",
  "text\n",
  "> q\n",
  "> - q\n",
  ">\n",
  "> > deep\n",
  "- > q\n",
  "\n",
  "\n",
  "\n",
  String.raw`    sed '\(x_1\)'` + "\n",
  String.raw`    - run: '\(x_1\)'` + "\n",
  String.raw`    > sed '\(x_1\)'` + "\n",
  String.raw`>     sed '\(x_1\)'` + "\n",
  String.raw`      sed '\(x_1\)'` + "\n",
  "\tsed '\\(x_1\\)'\n",
  "```\n\\(y_1\\)\n```\n",
  "  ```\n  \\(y_1\\)\n  ```\n",
  "> ```\n> \\(y_1\\)\n> ```\n",
  "  more\n",
  "`c\n\\(z_1\\)` d\n",
  "Let \\(p_1\\) be\n",
  "  and \\(p_1\\)\n",
  "> so \\(p_1\\)\n",
  "- if \\(p_1\\)\n",
  "\\[ p_1 \\]\n",
  "  \\[ p_1 \\]\n",
  "    \\[ p_1 \\]\n",
  "> \\[ p_1 \\]\n",
  "-\tone\n",
  "-\té→ \\(p_1\\)\n",
  "-\n",
];
/** What is code, without the marks that a formula gets. */
const codes = (text: string) =>
  Array.from(
    Bun.markdown.html(text).matchAll(/<code[^>]*>([^<]*)<\/code>/gu),
    ([, code = ""]) => code.trim(),
  )
    .filter((code) => !/^[p-z]_1$/u.test(code))
    .join("\n");
const count = (text: string) =>
  Array.from(text.matchAll(/\\[([] ?p_1/gu)).length;

/** The copies that are not as they should be. */
export function codeCopies(many: number, seed = 5) {
  function next(n: number) {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return (seed >>> 16) % n;
  }
  const replies = Array.from({ length: many }, () =>
    Array.from({ length: 2 + next(7) }, () => bits[next(bits.length)]).join(""),
  );
  const got = answersTo(replies.map((text) => ({ ask: "github", text })));
  return replies.flatMap((reply, i) => {
    const copy = got[i]?.[0] ?? "";
    const code = codes(reply);
    const changed = codes(copy) !== code;
    const missed = count(copy) !== count(code);
    return changed || missed ? [{ reply, copy, changed, missed }] : [];
  });
}
