// How reliably a model colors formulas, by the wording of the note in the prompt (colorHint in
// src/prompt.ts). It asks a real model through Pi, so it costs what that model costs.
//   bun dev/color-note.ts PROVIDER MODEL [REPLIES] [NOTE.txt]...
// Without a file it measures the note that pi-hand has. The model has Bash, and the rest of
// the prompt, as in a session: without a tool it follows weaker notes, too.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { colorHint, composePrompt } from "../src/prompt.ts";
import { field, objectJSON } from "../src/values.ts";
import { bunFlags } from "../tui/platform.ts";

const questions = [
  "What do Maxwell's equations say?",
  "How does gradient descent with momentum update its weights?",
  "What is the attention formula in a transformer?",
  "Give the full Black-Scholes formula for calls and puts with all definitions.",
  "Show the equations of an LSTM cell.",
  "State the Kalman filter's predict and update equations.",
];
// A session of short answers: a weaker model that colors one symbol outside a formula goes on so.
const session = [
  "One bash call: seq 1 5. Then say exactly: counted",
  "Without tools, explain the sum of the first n squares, with a table with four columns. At most 4 sentences.",
  "Without tools, describe how a robot finds a shelf, with a code block in TypeScript. At most 6 sentences.",
  "Without tools, write about the weather on an invented planet, with one display formula and two formulas in sentences, in LaTeX. At most 7 sentences.",
  "Without tools, explain the sum of the first n cubes, with accents in every line. At most 5 sentences.",
];
const [provider, model, replies = "3", ...files] = process.argv.slice(2);
if (!provider || !model || !/^\d{1,2}$/u.test(replies)) {
  throw Error("usage: color-note.ts PROVIDER MODEL [REPLIES] [NOTE.txt]...");
}
const cwd = mkdtempSync(join(tmpdir(), "color-note-"));
const pi = resolve(
  import.meta.dir,
  "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
);
function prompt(note: string) {
  const options: Parameters<typeof composePrompt>[0] = {
    selectedTools: ["bash"],
  };
  composePrompt(options, {
    standalone: true,
    dev: false,
    canReload: () => false,
    questions: true,
    formulas: "color",
    context: () => ({
      simple: true,
      command: true,
      edit: true,
      recall: false,
      proactive: false,
      automatic: true,
      review: true,
      batches: true,
      strategy: "passive",
    }),
  });
  return (options.customPrompt ?? "").replace(colorHint, () => note);
}
const text = (value: unknown) => (typeof value === "string" ? value : "");
/** What the model says in one event of Pi, or nothing. */
function textOf(line: string) {
  const message = field(objectJSON(line), "message");
  const parts = field(message, "content");
  return field(message, "role") === "assistant" && Array.isArray(parts)
    ? parts.map((part) => text(field(part, "text"))).join("")
    : "";
}
async function ask(system: string, prompts: Array<string>) {
  const alone = ["session", "extensions", "skills", "context-files"];
  const run = Bun.spawn(
    [
      process.execPath,
      ...bunFlags,
      pi,
      "--provider",
      provider ?? "",
      "--model",
      model ?? "",
      ...alone.map((name) => `--no-${name}`),
      "--tools",
      "bash",
      "--system-prompt",
      system,
      "--mode",
      "json",
      "-p",
      ...prompts,
    ],
    { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const [said, errors] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  if (await run.exited) {
    throw Error(errors.slice(0, 300));
  }
  return said
    .split("\n")
    .filter((line) => line.startsWith('{"type":"message_end"'))
    .map((line) => textOf(line))
    .filter(Boolean);
}
// What the client sets as a formula, and code, where nothing is set.
const shown =
  /```[\s\S]*?(?:```|$)|`[^`\n]*`|\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]/gu;
/** A good reply colors most formulas, each symbol always the same, and nothing outside them. */
export function judge(reply: string) {
  const formulas = [...reply.matchAll(/\$\$([\s\S]+?)\$\$/gu)].map(
    (match) => match[1] ?? "",
  );
  const colored = formulas.filter((x) => /\\(?:text)?color\{/u.test(x)).length;
  const colors = new Map<string, Set<string>>();
  const pairs = /\\textcolor\{([^}]*)\}\{((?:[^{}]|\{[^{}]*\})+)\}/gu;
  for (const [, color = "", symbol = ""] of formulas
    .join(" ")
    .matchAll(pairs)) {
    const key = symbol.replaceAll(/[\s{}]/gu, "");
    colors.set(key, (colors.get(key) ?? new Set()).add(color));
  }
  const clashes = [...colors.values()].filter((x) => x.size > 1).length;
  const bare =
    reply.replaceAll(shown, "").split(String.raw`\textcolor`).length - 1;
  const good = colored >= formulas.length * 0.8 && !clashes && !bare;
  return { formulas: formulas.length, colored, clashes, bare, good };
}
async function measure(name: string, note: string) {
  const system = prompt(note);
  const all: Array<ReturnType<typeof judge>> = [];
  // A few at a time: they share one model.
  const rest = [...questions.map((x) => [x]), session].flatMap((x) =>
    Array<Array<string>>(Number(replies)).fill(x),
  );
  const work = async () => {
    for (let next = rest.shift(); next; next = rest.shift()) {
      all.push(...(await ask(system, next)).map((x) => judge(x)));
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  const total = (key: "formulas" | "colored" | "clashes" | "bare") =>
    all.reduce((sum, reply) => sum + reply[key], 0);
  const good = all.filter((reply) => reply.good).length;
  process.stdout.write(
    `${name}: ${good} of ${all.length} replies good · ${total("colored")} of ${total("formulas")} formulas in color · ${total("clashes")} symbols with two colors · ${total("bare")} colors outside a formula\n`,
  );
}
try {
  if (!files.length) {
    await measure("pi-hand", colorHint);
  }
  for (const file of files) {
    await measure(file, readFileSync(file, "utf8").trim());
  }
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
