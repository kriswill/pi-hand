// Compare actual diagnostics, not just per-file counts: a 70-line function
// growing to 80 lines must fail even when the number of violations is unchanged.
import { readFileSync, writeFileSync } from "node:fs";

const baseline = "lint-baseline.txt";
const prune = process.argv.includes("--prune");
const run = Bun.spawnSync(
  [
    process.execPath,
    "lint",
    "--no-script",
    "--config=oxlint.config.ts",
    "--max-warnings=0",
    "--format=unix",
    "src",
    "tui",
    "tests",
    "scripts",
    "bin",
    "windows",
    "dev",
    "start.ts",
  ],
  { stderr: "inherit" },
);
if (run.exitCode !== 0 && run.exitCode !== 1) {
  throw Error("Bun lint failed to run");
}
const lines = run.stdout.toString().trim().split(/\r?\n/).filter(Boolean);
const summary = lines.pop();
const expected = lines.length
  ? `${lines.length} problem${lines.length === 1 ? "" : "s"}`
  : undefined;
if (summary !== expected || run.exitCode !== Number(lines.length > 0)) {
  throw Error(`Unexpected lint output (exit ${run.exitCode}): ${summary}`);
}
// A smaller measured violation may replace a larger one, but never the reverse.
// Use the smallest sufficient allowance so two anonymous functions can shrink
// in either order. Other messages must match exactly, including their file.
function diagnostic(text: string) {
  const measure =
    /(?:too many lines \(|nested too deeply \(|complexity of )(\d+)/;
  const size =
    /\[Error\/eslint\((?:max-lines(?:-per-function)?|max-depth|complexity)\)\]$/.test(
      text,
    )
      ? measure.exec(text)?.[1]
      : undefined;
  const key = size
    ? text.replace(measure, (match) => match.slice(0, -size.length))
    : text;
  return { key, size: Number(size ?? 0) };
}

function allowances(path: string) {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map(diagnostic)
    .sort((a, b) => a.size - b.size);
}
function consume(pool: ReturnType<typeof allowances>, text: string) {
  const { key, size } = diagnostic(text);
  const index = pool.findIndex((old) => old.key === key && old.size >= size);
  if (index < 0) {
    return undefined;
  }
  return pool.splice(index, 1)[0];
}
const remaining = allowances(baseline);
const base =
  process.argv[2] === "--against"
    ? allowances(process.argv[3] ?? "")
    : undefined;
const kept: Array<string> = [];
let reduced = 0;
for (const line of lines) {
  const text = line.replace(
    /^(.*?):\d+:\d+: /,
    (_, file: string) => file.replaceAll("\\", "/") + ": ",
  );
  const old = consume(remaining, text);
  if (!old || (base && !consume(base, text))) {
    process.stderr.write(`${line}\n`);
    process.exitCode = 1;
    continue;
  }
  if (old.size > diagnostic(text).size) {
    reduced++;
  }
  kept.push(text);
}
if ((remaining.length || reduced) && !process.exitCode) {
  if (!prune) {
    throw Error(
      `${remaining.length + reduced} stale lint entries. Run bun run lint:prune.`,
    );
  }
  writeFileSync(
    baseline,
    kept
      .sort()
      .map((line) => line + "\n")
      .join(""),
  );
}
process.stdout.write(
  `${lines.length - kept.length} new lint problems; ${kept.length} existing. See bun run lint:strict for all findings.\n`,
);
