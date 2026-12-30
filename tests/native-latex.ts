// Formulas must look the same in both clients. Run by scripts/blood-build.ts. After an
// upgrade of Pi, run scripts/blood-latex.ts first.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderLatex } from "@earendil-works/pi-tui";
import { pick, random } from "./native-random.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-latex.ts NATIVE_CLIENT");
}
const known = String.raw`E = mc^2
\frac{-b \pm \sqrt{b^2 - 4ac}}{2a}
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
\int_0^\infty e^{-x^2} \, dx = \frac{\sqrt{\pi}}{2}
\lim_{x \to 0} \frac{\sin x}{x} = 1
\begin{pmatrix} a & b \\ c & d \end{pmatrix}
\begin{bmatrix} 1 & 0 & 0 \\ 0 & 1 & 0 \\ 0 & 0 & 1 \end{bmatrix} \cdot x.
f(x) = \begin{cases} x^2, & x > 0 \\ 0 & \text{otherwise} \end{cases}
\begin{aligned} a &= b + c \\ &= d \end{aligned}
\nabla \times \vec{E} = -\frac{\partial \vec{B}}{\partial t}
\mathbb{R}^n \to \mathbb{C}, \quad x \in \mathbb{Z}
\left( \frac{a}{b} \right)^{n+1}
\sqrt[3]{x+1} + \sqrt[n]{y}
P(A \mid B) = \frac{P(B \mid A) P(A)}{P(B)}
\operatorname*{arg\,max}_{\theta} \log p(x \mid \theta)
\hat{x} = \bar{y} + \widehat{abc}
a \not= b \not\in C
x_{i_j}^{k^l} + \binom{n}{k} \pmod{p}
\underbrace{a+b}_{n} \overset{!}{=} c
\prod\limits_{k=1}^{K} \Gamma(k) \iint_D f
\frac{\frac{a}{b}}{\frac{c}{d}}
\begin{align*} x &= 1 & y &= 2 \\[4pt] z &= 3 \end{align*}
\begin{array}{cc} a & b \\ c & d \end{array}
\det\begin{vmatrix} \alpha & \beta \\ \frac{1}{2} & \delta \end{vmatrix} = 0
\sin\theta\cos\phi 2\ln x
\text{if } x \geq 0, \mathrm{d}x \, \mathcal{L}
O(n \log n) \ll 2^{n!}
\unknown{x}
{a
a}
\frac{a}
\begin{foo} x \end{foo}
\\ a \\ b \\`.split("\n");
// Every name that Pi knows, and some that it does not.
const source = readFileSync(
  join(import.meta.dir, "../node_modules/@earendil-works/pi-tui/dist/latex.js"),
  "utf8",
);
const names = [
  ...new Set([
    ...[...source.matchAll(/^ {4}([A-Za-z]+): "/gmu)].map((m) => m[1] ?? ""),
    ...[...source.matchAll(/^ {4}"([A-Za-z]+)",$/gmu)].map((m) => m[1] ?? ""),
  ]),
];
assert.ok(names.length > 300);
const environments =
  "equation align align* aligned gather split alignat alignedat cases cases* array matrix smallmatrix pmatrix bmatrix Bmatrix vmatrix Vmatrix multline displaymath other".split(
    " ",
  );
const atoms = [
  ..."a b x n A R 1 2 42 0.5 + - = < > ( ) [ ] | , . ! ; : ' * / ~ & é 你 α ² 😀".split(
    " ",
  ),
  " ",
  "  ",
  "\n",
];
const raw = String.raw;
const spaces = () => pick(["", "", " "]);
function group(depth: number): string {
  return random(4)
    ? `{${formula(depth + 1)}}`
    : pick(["a", "2", " n", raw`\alpha`, raw`\pi`, ""]);
}
function environment(depth: number) {
  const name = pick(environments);
  const rows = Array.from({ length: 1 + random(4) }, () =>
    Array.from({ length: 1 + random(3) }, () => formula(depth + 2)).join(" & "),
  ).join(pick([raw` \\ `, raw`\\[2pt]`, "\\\\\n"]));
  const columns = /at|array/u.test(name) && random(3) ? "{2}" : "";
  return `\\begin{${name}}${columns}${rows}\\end{${random(30) ? name : "x"}}`;
}
const limits = ["", raw`\limits`, raw` \nolimits`, raw`\limitsx`];
const taking =
  "hat vec mathbb text mathrm boxed binom not overset underset pmod operatorname operatorname* left( right) left. big quad , ! ; { } | % $ \\".split(
    " ",
  );
const pieces: Array<(depth: number) => string> = [
  (d) => `\\${pick(["frac", "dfrac", "tfrac"])}${group(d)}${group(d)}`,
  (d) => `\\frac${group(d)}${group(d)}`,
  (d) => `${pick(["_", "^"])}${spaces()}${group(d)}`,
  (d) => `${pick(["_", "^"])}${group(d)}`,
  (d) => `_${group(d)}${spaces()}^${group(d)}`,
  (d) => `\\sqrt${pick(["", "", "[3]", "[n]", " [4]", "[k+1]"])}${group(d)}`,
  environment,
  (d) =>
    `\\${pick(["sum", "int", "prod", "lim", "max", "bigcup"])}${pick(limits)}${spaces()}_${group(d)}${pick(["", `^${group(d)}`, "_x"])}`,
  (d) => `\\${pick(taking)}${spaces()}${group(d)}${group(d)}`,
  (d) => `\\${pick(names)}${pick(["", " ", group(d)])}`,
  (d) => `\\${pick(names)}${pick(["", " ", group(d)])}`,
];
const piece = (depth: number) =>
  (depth > 4 ? undefined : pieces[random(16)])?.(depth) ?? pick(atoms);
function formula(depth: number): string {
  return Array.from({ length: 1 + random(depth ? 4 : 7) }, () =>
    piece(depth),
  ).join(spaces());
}
const texts = [
  ...known,
  ...names.flatMap((name) => [
    `\\${name}`,
    `a\\${name} b`,
    `x \\${name}{ab}{c}_1^{23} y`,
  ]),
  ...Array.from({ length: 12_000 }, () => formula(0)),
];
const cases = texts.flatMap((text) =>
  [false, true].map((tall) => ({
    ask: { ask: "formula", text, tall },
    expected: renderLatex(text, { display: tall }) ?? "unknown",
  })),
);
const answers = execFileSync(client, ["--check-lists"], {
  input: cases.map(({ ask }) => `${JSON.stringify(ask)}\n`).join(""),
  maxBuffer: 2 ** 28,
})
  .toString()
  .trimEnd()
  .split("\n");
assert.equal(answers.length, cases.length);
const wrong = cases.flatMap(({ ask, expected }, i) => {
  // Pi cuts an emoji in two where an argument has no braces.
  if (/\p{Surrogate}/u.test(expected)) {
    return [];
  }
  const answer: unknown = JSON.parse(answers[i] ?? "");
  const said = Array.isArray(answer) ? String(answer[0]) : "";
  return said === expected
    ? []
    : [`${JSON.stringify(ask)}\nPI\n${expected}\nNATIVE\n${said}`];
});
if (wrong.length) {
  throw Error(
    `${wrong.length} of ${cases.length} differ\n${wrong
      .toSorted((a, b) => a.length - b.length)
      .slice(0, Number(process.env.SHOW ?? 3))
      .join("\n\n")}`,
  );
}
const shown = cases.filter(({ expected }) => expected !== "unknown").length;
assert.ok(shown > 5000, `Pi shows only ${shown}`);
console.log(`Formulas: ${cases.length} alike, ${shown} of them shown.`);
