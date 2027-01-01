// Plays the terminal tests of the new client on Windows, several at once. Run it there,
// before a push that touches the client: see docs/DEVELOPMENT.md.
//   bun scripts/windows-check.ts BLOOTTY.exe SCREEN.wasm CHECK.wasm [WORD]
// The programs can come from another computer. WORD picks the tests with it in their name.
// With the native client in NATIVE_CLIENT, that plays them too.
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
/** Against today's client, without a terminal. */
const compared = [
  "pi-frames",
  "wasm-lists",
  "wasm-queue",
  "wasm-studio",
  "wasm-edits",
  "wasm-latex",
  "wasm-reading",
];
/** In Bun and in Node. */
const everywhere = [
  "wasm-client",
  "wasm-failures",
  "wasm-sessions",
  "wasm-launch",
  "wasm-inputs",
  "wasm-context",
  "wasm-compact",
  "wasm-blootty",
];

const [blootty, screen, check, word = ""] = process.argv.slice(2);
if (!blootty || !screen || !check) {
  throw Error(
    "usage: windows-check.ts BLOOTTY.exe SCREEN.wasm CHECK.wasm [WORD]",
  );
}
const [BLOOTTY, SCREEN_WASM, CHECK_WASM] = [blootty, screen, check].map(
  (file) => {
    const path = resolve(file);
    if (!existsSync(path)) {
      throw Error(`There is no ${path}`);
    }
    return path;
  },
);
const native = process.env.NATIVE_CLIENT;
const forms = ["wasm", "wasm-node", ...(native ? [resolve(native)] : [])];
const jobs = [
  ...everywhere.flatMap((test) => forms.map((form) => ({ test, form }))),
  ...(native ? [{ test: "native-host", form: resolve(native) }] : []),
  ...compared.map((test) => ({ test, form: "" })),
].filter(({ test, form }) => `${test} ${form}`.includes(word));
if (!jobs.length) {
  throw Error(`No test has ${word} in its name`);
}

const say = (text: string) => process.stdout.write(`${text}\n`);
const failed: Array<string> = [];
async function play({ test, form }: (typeof jobs)[number]) {
  const began = performance.now();
  const run = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      join(root, `tests/${test}.ts`),
      ...(form ? [form] : []),
    ],
    {
      cwd: root,
      env: { ...process.env, BLOOTTY, SCREEN_WASM, CHECK_WASM },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: 600_000,
    },
  );
  const [said, errors] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  const code = await run.exited;
  const time = `${((performance.now() - began) / 1000).toFixed(0)}s`;
  say(`${code ? "FAILED" : "passed"} ${test} ${form} ${time}`);
  if (code) {
    failed.push(`${test} ${form}`);
    say(`${said}${errors}`.trim());
  }
}
// Each has a console, a client, Pi and often a second reader of the screen.
const lanes = Math.max(1, Math.floor(availableParallelism() / 3));
const total = jobs.length;
await Promise.all(
  Array.from({ length: lanes }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      await play(job);
    }
  }),
);
say(
  failed.length
    ? `${failed.length} of ${total} failed: ${failed.join(", ")}`
    : `Windows: all ${total} passed.`,
);
process.exitCode = failed.length ? 1 : 0;
