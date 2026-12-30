// Replies with formulas, as models write them, for native-reading.ts.
import { pick, random } from "./native-random.ts";

const raw = String.raw;
const short = [
  "$x$",
  "$E = mc^2$",
  raw`$a_1 * b_2 * c_3$`,
  raw`\(\frac{a}{b}\)`,
  raw`$\sum_{i=1}^n x_i$`,
  raw`\[ x \to 0 \]`,
  "$$y_i^2$$",
  raw`$\alpha < \beta$`,
  raw`$\{1, 2\}$`,
  raw`$\foo{x}$`,
  "$|x|$",
];
// Without a stray $$ among other lines: both clients then guess where it ends.
const plain = [
  "costs $5 and $10",
  "$HOME/bin",
  "$A$B",
  raw`\$x\$`,
  "`$x$`",
  "`` a`$y$ ``",
  "$ x $",
  "$x $",
  "$1,000",
  "US$",
  "$",
  "https://a.b/?q=$x$",
  "[link $x$](https://a.b/$y$)",
  "*it $a_b$*",
  "**$x$**",
  "snake_case_name",
  "$x$5",
  "(see $n$)",
  "你好$x$世界",
];
const tall = [
  raw`\frac{-b \pm \sqrt{b^2-4ac}}{2a}`,
  raw`\begin{pmatrix} a & b \\ c & d \end{pmatrix}`,
  "x = y",
  raw`\int_0^\infty f(x)\,dx = \sum_{n=0}^{N} a_n`,
  raw`f = \begin{cases} 1 & x > 0 \\ 0 & \text{else} \end{cases}`,
  raw`\unknown{a}`,
  "a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9",
];
function display() {
  const text = pick(tall);
  return pick([
    `$$${text}$$`,
    `$$\n${text}\n$$`,
    `\\[${text}\\]`,
    `\\[\n${text}\n\\]`,
    `$$\n${text}\n\n= 1\n$$`,
    `  $$ ${text} $$`,
  ]);
}
const words = () =>
  Array.from({ length: 1 + random(6) }, () =>
    random(2) ? pick(short) : pick([...plain, "the", "is", "and so"]),
  ).join(pick([" ", " ", ", ", "\n"]));
const indent = (text: string, by: string) =>
  text
    .split("\n")
    .map((line) => (line ? by + line : line))
    .join("\n");
const block = [
  words,
  words,
  display,
  display,
  () => `${words()}\n${display()}`,
  () => `${display()}\n${words()}`,
  () => `- ${words()}\n- ${words()}`,
  () => `1. ${words()}\n\n${indent(display(), "   ")}\n\n2. ${words()}`,
  () => `- the:\n${indent(display(), "  ")}\n- next`,
  () => `> ${words().replaceAll("\n", "\n> ")}`,
  () => `> ${display().trim().replaceAll("\n", "\n> ")}`,
  () => `## ${words().replaceAll("\n", " ")}`,
  () => `| a | b |\n|---|---|\n| $x_1$ | \\(y\\) |`,
  () => `\`\`\`\n$$\nx\n$$\n\`\`\``,
  () => "    $$ x $$",
];
const fixed = [
  "$$\nx = 1",
  "\\[\nx = 1\n\nmore **bold**",
  "a\n$$\nx\n$$\nb",
  "$$\na\n\n| a | b |\n|---|---|\n| 1 | 2 |",
  "The formula $x^2 is not **done**",
  "It costs $5 **now**",
  raw`\(a **b**`,
  "$$x$$ and $$y$$",
  "$$x$$ $$y$$",
  "- a\n  $$\n  x\n  $$\n  b",
  "$a\nb$",
  "<details>\n<summary>Proof</summary>\n$$\nx^2 = y\n$$\n</details>",
  "```js``` inline\n\nThen\n\n$$\nx^2\n$$",
  "[a](<https://a.b/my file $x$.txt>)",
];
export function maths() {
  return [
    ...fixed,
    ...Array.from({ length: 900 }, () =>
      Array.from({ length: 1 + random(3) }, () =>
        (block[random(block.length)] ?? words)(),
      ).join("\n\n"),
    ),
  ];
}
