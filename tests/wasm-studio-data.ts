// What random sessions send to the Studio, for wasm-studio.ts.
import type { Block, Entry } from "../src/context/inspector.ts";
import { inLatest, neverEdited } from "../src/context/inventory.ts";
import { pick, random, several } from "./wasm-random.ts";

const bodies = [
  "",
  "one line",
  "Plain answer.\n\n- a\n- **b**\n\n```ts\nconst a = 1;\n```\n\nDone.",
  "# Title\n\n| a | b |\n|---|---|\n| 1 | 模型 |\n",
  '{"a": [1, 2, {"b": null}], "c": "text"}',
  '{"a": [1, 2',
  "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new",
  "(pass) one\n(fail) two\nerror: no\nsrc/a.ts:12:3: error TS1\n 12 pass\nPASS all\nFAILURE",
  `${"line 1 of a log that is long enough to wrap in a narrow pane. ".repeat(4)}\n`.repeat(
    12,
  ),
  "你好世界 ".repeat(30),
  "\u001b[31mred\u001b[0m and a\ttab\u200b and İstanbul",
  Array.from({ length: 120 }, (_, i) => `row ${i} ${"x".repeat(i % 50)}`).join(
    "\n",
  ),
  "word ".repeat(90),
];
const titles = [
  "Verify the build",
  "Run tests",
  "A title that is far too long for the list and has to be cut somewhere",
  "模型 选择",
  "x",
  "",
];
const commands = [
  "git diff --stat",
  "git show HEAD",
  "cat src/a.ts",
  "cat -- data.json",
  "bun test && echo ok",
  "gitlab diff",
];
const reasons = [
  inLatest,
  neverEdited,
  "the latest turn stays as it is",
  "another edit covers it",
  "short",
];
const blocks: Array<Block> = [
  { kind: "markdown", label: "", value: "Some **text** first." },
  { kind: "bash", label: "Bash · Command", value: "ls -la | wc -l" },
  { kind: "json", label: "read · Arguments", value: '{\n  "a": 1\n}' },
  { kind: "argument", label: "read · path", value: "src/a.ts\nsecond" },
  { kind: "note", label: "", value: "[Protected reasoning]" },
];
const tokens = () =>
  random(6) ? Math.floor(2 ** (random(160) / 10)) : random(2) ? 0 : undefined;
const some = (text: string) => (random(4) === 0 ? text : undefined);
const roles =
  "Bash Bash Bash user assistant toolResult custom Private_!! bashExecution compactionSummary Image strange".split(
    " ",
  );

const either = <T>(n: number, value: T) => (random(n) ? undefined : value);
// How it was changed, and what can be.
function changes(actions: string) {
  return {
    summary: random(5) ? "" : several(["Short. ", "It passed.\n", "模"], 6),
    actions,
    reason: actions ? undefined : some(pick(reasons)),
    origin: either(3, random(2) ? ("manual" as const) : ("model" as const)),
    lock: either(8, random(2) ? ("manual" as const) : ("batch" as const)),
    grouped: either(12, 2 + random(3)),
    omitted: random(9) === 0,
  };
}
function costs() {
  const now = tokens();
  return {
    tokens: now,
    originalTokens: random(3) ? now : tokens(),
    latest: random(8) === 0,
    time: random(5) ? 1_766_000_000_000 + random(1e9) : 0,
  };
}
const photo = {
  type: "image" as const,
  mimeType: "image/png",
  data: "AAAA",
};
// What a command has beside its output.
const command = () => ({
  command: random(5) ? pick(commands) : "",
  reply: some("I will look.\nThen decide."),
});
// Only a picture has other actions, and an ID that says where it was attached.
const kinds = (image: boolean, id: string) => ({
  ...changes(
    random(3) ? pick(image ? ["d", "r"] : ["sed", "ed", "r", "sedr"]) : "",
  ),
  id,
  picture: image ? photo : undefined,
});
function entry(i: number, message: number): Entry {
  const role = pick(roles).replace("_", " ");
  const image = role === "Image" || (role === "user" && random(5) === 0);
  const parts = role === "assistant" ? either(2, blocks) : undefined;
  const hidden = role === "custom" && random(2) > 0;
  const body = hidden ? "Hidden extension message" : pick(bodies);
  return {
    ...kinds(image, image ? `m${message}:image:${i}` : `id-${i}`),
    ...costs(),
    ...(role === "Bash" || role === "toolResult" ? command() : { command: "" }),
    role,
    title: pick(titles),
    body,
    outcome: some("Passed"),
    outputLength: either(6, random(body.length + 1)),
    blocks: parts?.filter(() => random(2) > 0),
    bytes: random(5) ? body.length : random(3_000_000),
  };
}
export function randomSnapshot(token: string) {
  const size = random(12) ? random(40) : 0;
  let message = 0;
  const entries: Array<Entry> = [];
  for (let i = 0; i < size; i++) {
    // The pictures of one message stand together.
    if (!entries.at(-1)?.picture || random(3) === 0) {
      message++;
    }
    entries.push(entry(i, message));
  }
  const used = random(180_000);
  const meta = {
    token,
    usage: random(8)
      ? `~${used.toLocaleString("en-US")} / 200,000 tokens`
      : "Usage unknown",
    percent: random(6) ? used / 2000 : null,
    uncounted: random(3) ? undefined : random(20_000) - 10_000,
    undo: random(3) === 0,
    redo: random(3) === 0,
    history: random(2) === 0,
    proposal: random(12) ? "" : "A shorter text.\nIn two lines.",
  };
  return [meta, ...entries].map((part) => JSON.stringify(part));
}

const samples = () =>
  Array.from({ length: random(4) ? random(260) : random(6) }, (_, i) => ({
    input: random(9) ? Math.floor(random(100) ** 2 * random(300)) : null,
    change: random(3) ? random(40_000) - 20_000 : null,
    link: random(3) ? null : i + 1,
    checkpoint: random(30) === 0,
    edit: random(12) === 0,
  }));
type Step = "history" | "working" | "chart" | "resume" | "refused";
// A step of the way through the history, as src/context/history.ts sends it.
export function randomPage(kind: Step, parent: string) {
  const token = "h1";
  const packets = {
    history: {
      page: "history",
      token,
      parent,
      series: {
        samples: samples(),
        pending: { checkpoint: random(3) === 0, edit: random(3) === 0 },
      },
    },
    working: {
      page: "working",
      token,
      preview: {
        title: pick(titles),
        working: pick(bodies),
        summary: random(2) > 0,
        original: 100 + random(3) * 50,
        tokens: 100,
        protected: random(2) > 0,
      },
    },
    chart: { page: "chart", token },
    resume: { page: "resume", token: parent },
    refused: { page: "resume", token: parent, reason: "The session\nchanged." },
  };
  return JSON.stringify(packets[kind]);
}
