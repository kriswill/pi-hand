// Questions about launch options, the resume command and the provider filter, for
// wasm-lists.ts to ask both clients.
import { pinFlag } from "../src/config/source.ts";
import type { JsonObject } from "../src/values.ts";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
// Pi does not export it.
import { wordWrapLine } from "../node_modules/@earendil-works/pi-tui/dist/components/editor.js";
import { footerLine } from "../src/presentation.ts";
import { activity } from "../tui/activity.ts";
import { filter } from "../tui/filter.ts";
import { parseLaunch, resumeFlags } from "../tui/launch.ts";
import { resumeCommand } from "../tui/platform.ts";

type Pick = (from: ReadonlyArray<string>) => string;
type Same = (ask: JsonObject, expected: Array<string>) => void;
const options =
  "--provider --model --thinking --session --continue --no-session --tools --no-tools --no-mcp --no-extensions --hand-simple-context --hand-read-only --hand-confirm-edits --hand-feedback --hand-recall --hand-batch --hand-pictx --hand-proposals --hand-strategy --workspace --hand-telemetry --no-hand-telemetry --resume".split(
    " ",
  );
const values = [
  "",
  "m",
  "bash,read",
  "a.b-c,_x",
  "a b",
  "a,,b",
  ".x",
  "é",
  "-x",
  "--model",
  "$(x)",
  "passive",
  "adaptive",
  "actionable",
  "sizeaware",
  "12345678",
];
const odd = [
  pinFlag,
  "--open=resume",
  "--open=login",
  "--open=x",
  "--help",
  "x",
  "",
  "--model=m",
  "--hand",
];
const paths = [
  "/a/b.toml",
  "/a/it's.toml",
  "/a/‘b’.toml",
  "/a/\nb",
  "/a/\u202eb",
  "/a b/$x`y`",
  String.raw`C:\a\b.jsonl`,
  "c:/a/it's.jsonl",
  String.raw`C:\a\b:c`,
  "C:a",
  String.raw`\\server\a`,
  String.raw`C:\a\‛`,
];

function plausible(random: (n: number) => number, pick: Pick) {
  const out: Array<string> = [];
  for (let i = random(6); i > 0; i--) {
    const option = random(20) ? pick(options) : pick(odd);
    out.push(option);
    if (
      /^--(?:provider|model|thinking|session|tools|hand-strategy|resume)$/.test(
        option,
      ) ||
      !random(12)
    ) {
      out.push(
        option === "--hand-strategy" && random(3) ? "passive" : pick(values),
      );
    }
  }
  return out;
}
function parsed(args: Array<string>) {
  try {
    const l = parseLaunch(args, "");
    // options() refuses these together, after it has parsed them.
    return l.short !== undefined &&
      l.args.some((x) =>
        ["--session", "--continue", "--no-session"].includes(x),
      )
      ? "Use --resume without other session options."
      : l;
  } catch (error) {
    return error instanceof Error ? (error.message.split("\n")[0] ?? "") : "";
  }
}
const told = (l: ReturnType<typeof parseLaunch>) => [
  String(l.telemetry),
  String(l.workspace),
  l.short ?? "none",
  l.open ?? "",
  ...l.args,
];
function flags(
  args: Array<string>,
  telemetry: boolean | undefined,
  windows: boolean,
) {
  const config = { args, telemetry, cwd: "", env: {}, bin: "" };
  return resumeFlags(config, windows) ?? ["none"];
}

export function optionCases(
  random: (n: number) => number,
  pick: Pick,
  same: Same,
) {
  for (let i = 0; i < 4000; i++) {
    const args = plausible(random, pick);
    const l = parsed(args);
    if (typeof l === "string") {
      same({ ask: "launch", args }, ["refused", l]);
      continue;
    }
    const { telemetry } = l;
    same({ ask: "launch", args }, told(l));
    const windows = !random(2);
    const settings = random(3)
      ? JSON.stringify({ explicit: pick(paths), via: "--config" })
      : "";
    const all = settings ? [...l.args, pinFlag, settings] : l.args;
    same(
      { ask: "repeated", args, settings, windows },
      flags(all, telemetry, windows),
    );
  }
  for (const text of paths) {
    for (const windows of [true, false]) {
      for (const key of ["", "0123abcd"]) {
        const root = windows ? String.raw`C:\x` : "/x";
        const expected = resumeCommand(
          root,
          text,
          windows,
          true,
          true,
          key || undefined,
          "pi-hand",
        );
        same({ ask: "again", text, key, windows }, [expected ?? "none"]);
      }
    }
  }
  filters(random, pick, same);
}
const words = ["Anthropic", "OAuth", "API key", "open", "AI", "claude", "x"];
function filters(random: (n: number) => number, pick: Pick, same: Same) {
  const phrase = () =>
    Array.from({ length: 1 + random(3) }, () => pick(words)).join(" ");
  for (let i = 0; i < 1000; i++) {
    const items = Array.from({ length: random(6) }, (_, n) => ({
      name: `${phrase()} ${n}`,
      aliases: phrase().toLowerCase(),
      models: phrase().toLowerCase(),
    }));
    const text = random(9) ? phrase() : `${phrase()}  `;
    same(
      {
        ask: "find_items",
        text,
        items: items.map((item) => JSON.stringify(item)),
      },
      filter(
        items.map(({ name, ...search }) => ({
          name,
          search,
          group: "",
          description: "",
        })),
        text,
      ).map(({ name }) => name),
    );
  }
}
/** What a run does, for how long, and what it has used. */
function workingCases(random: (n: number) => number, same: Same) {
  const size = () => (random(3) ? Math.floor(10 ** (random(90) / 10)) : 0);
  for (let width = 12; width <= 160; width++) {
    for (const text of ["Thinking", "Running", "Retrying 2/5"]) {
      const seconds = random(4000);
      const [fresh, cached, written, output] = [size(), size(), size(), size()];
      const stops = random(4) > 0;
      const tokens = { fresh, cached, written, output };
      const line = activity(
        text,
        seconds,
        { ...tokens, escape: stops },
        width,
        false,
        true,
      );
      same({ ask: "working", text, seconds, ...tokens, width, stops }, [
        stripTerminalSequences(line),
      ]);
    }
  }
}
/** The model, a hint and the context meter, at every width. */
function footerCases(random: (n: number) => number, same: Same) {
  for (let width = 1; width <= 200; width++) {
    for (const model of ["m", "gpt-6.3-astra · medium", "模型 · off"]) {
      const known = random(5) > 0;
      const tenths = random(1200);
      const hint = random(3) ? "? keys" : "";
      const line = footerLine(
        width,
        model,
        known ? tenths / 10 : null,
        undefined,
        hint,
      );
      same({ ask: "footer", text: model, width, hint, known, tenths }, [
        stripTerminalSequences(line),
      ]);
    }
  }
}
/** What is being written, in rows. */
function wrapCases(random: (n: number) => number, same: Same) {
  const parts = [
    ..."a be word longer-word 你好 世界。 かな 한국 ｶﾅ 😀 👩‍👩‍👧 é e\u0301 supercalifragilistic".split(
      " ",
    ),
    " ",
    " ",
    "  ",
    "\n",
  ];
  for (let i = 0; i < 4000; i++) {
    const text = Array.from(
      { length: random(30) },
      () => (parts[random(parts.length)] ?? "") + (random(2) ? " " : ""),
    ).join("");
    // Pi never returns from a wide letter in one column.
    const width = 2 + random(40);
    same(
      { ask: "wrap", text, width },
      text
        .split("\n")
        .flatMap((line) => wordWrapLine(line, width).map((row) => row.text)),
    );
  }
}
export function lineCases(random: (n: number) => number, same: Same) {
  wrapCases(random, same);
  footerCases(random, same);
  workingCases(random, same);
}
