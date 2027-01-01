// The list that `pi-hand --self-test` prints: a line for each check, as soon as it ends.
import { clean, paint } from "./view-style.ts";

const margin = 26;
/** In lines of less than 80 columns. A long path stays whole, so that it can be copied. */
const wrapped = (text: string) =>
  (
    clean(text)
      .replaceAll(/[\s\p{Cf}]+/gu, " ")
      .match(/\S.{0,51}\S(?= |$)|\S+/gu) ?? []
  ).join(`\n${" ".repeat(margin)}`);
type Told = string | { warning: string };
type Rules = {
  /** The checks without which this one says nothing. */
  needs?: Array<string>;
  /** What the user can do if it fails. */
  help?: string;
};

function ending(
  { all, failed, warned }: { all: number; failed: number; warned: number },
  time: number,
) {
  const checks = all === 1 ? "check" : "checks";
  const warnings = warned ? `, ${warned} with a warning` : "";
  return failed
    ? `${failed} of ${all} ${checks} failed.`
    : `${all} ${checks} passed in ${(time / 1000).toFixed(1)} s${warnings}.`;
}

export function checklist(
  write: (text: string) => void,
  { color, signal }: { color: boolean; signal?: AbortSignal },
) {
  const started = performance.now();
  const count = { all: 0, failed: 0, warned: 0 };
  /** What failed or was skipped, and the failed check behind it. */
  const without = new Map<string, string>();
  const marks = {
    success: "✓",
    warning: "!",
    error: "✗",
    dim: "–",
  };
  function row(kind: keyof typeof marks, name: string, ...said: Array<string>) {
    count.all++;
    const mark = color ? paint(kind, marks[kind]) : marks[kind];
    const text = said.map(wrapped).join(`\n${" ".repeat(margin)}`);
    write(`  ${mark} ${name.padEnd(margin - 5)} ${text}\n`);
  }
  return {
    section: (title: string) => write(`${title}\n`),
    /** What `run` throws is what is wrong. Only an interruption ends the list. */
    async check(
      name: string,
      run: () => Told | Promise<Told>,
      { needs = [], help }: Rules = {},
    ) {
      signal?.throwIfAborted();
      const cause = needs.map((x) => without.get(x)).find(Boolean);
      if (cause) {
        without.set(name, cause);
        return row("dim", name, `skipped: needs ${cause}`);
      }
      try {
        const told = await run();
        signal?.throwIfAborted();
        if (typeof told === "string") {
          return row("success", name, told);
        }
        count.warned++;
        return row("warning", name, told.warning);
      } catch (error) {
        signal?.throwIfAborted();
        count.failed++;
        without.set(name, name);
        const why = error instanceof Error ? error.message : String(error);
        return row("error", name, why.slice(0, 600), ...(help ? [help] : []));
      }
    },
    /** Prints the result and answers the exit code. */
    end() {
      write(`\n${ending(count, performance.now() - started)}\n`);
      return count.failed ? 1 : 0;
    },
  };
}
