// What Tab offers after ph and pi-hand. The scripts of tui/completions.ts ask for it with
// --complete, the name of the shell and the words up to the cursor. It starts nothing,
// writes nothing and reads no settings. Nothing of Pi is imported here: only saved sessions
// need it, and tui/complete-sessions.ts has those.
import { writeSync } from "node:fs";
import {
  following as settingsAfter,
  named,
  verbs,
} from "../src/config/names.ts";
import { alone, bare, find, known, offered, shells, words } from "./words.ts";

export type Candidate = { value: string; about?: string };
/** Files are completed by the shell, saved sessions by the other file. */
type Found = ReadonlyArray<Candidate> | "files" | "sessions";

// Both lists are somewhere that loads Pi. tests/complete.test.ts compares them.
const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const strategies = [
  "passive",
  "selective",
  "instructed",
  "pressure-aware",
  "size-aware",
  "adaptive",
  "actionable",
];
const plain = (values: ReadonlyArray<string>) =>
  values.map((value) => ({ value }));
const values = new Map<string, Found>([
  ["--thinking", plain(levels)],
  ["--hand-strategy", plain(strategies)],
  ["--config", "files"],
  ["--session", "files"],
  ["--resume", "sessions"],
]);

/** The help does not have these either. Each of the last kind has a command. */
const internal = (option: string) =>
  /=|^--(?:completions|icon|hand-settings|hand-simple-context)$/u.test(
    option,
  ) ||
  (option === "--workspace" && process.platform === "win32");
const visible = [...known.keys()].filter((option) => !internal(option));
/** Only one of each row can be there. tui/words.ts refuses some of it, and what comes after
 * it the rest. */
const rivals = [
  ["--continue", "--resume", "--session", "--no-session", "--open=resume"],
  ["--continue", "--resume", "--session", "--open=login"],
  ["--no-session", "--config"],
  ["--config", ...alone],
  ["--wasm", "--no-wasm"],
  ["--hand-telemetry", "--no-hand-telemetry"],
  ["--hand-feedback", "--no-hand-feedback"],
  ["--hand-auto-edits", "--hand-confirm-edits"],
  ["--hand-auto-edits", "--hand-read-only"],
];
/** Whether a launch would take this line. */
function fits(line: ReadonlyArray<string>) {
  try {
    words(line);
    return true;
  } catch {
    return false;
  }
}
function options(before: ReadonlyArray<string>) {
  if (unfinished(before)) {
    return before.some((arg) => /^--config(?:=|$)/u.test(arg))
      ? []
      : ["--config"];
  }
  const given = words(before).map((arg) =>
    arg.replace(/^(--config)=.*$/su, "$1"),
  );
  if (!given.length) {
    return [...visible, "--help"].filter((option) => fits([option]));
  }
  if (given.some((arg) => alone.has(arg) || arg === "--help")) {
    return [];
  }
  const own = given[0] === "config" ? ["--config"] : visible;
  return own.filter(
    (option) =>
      !given.includes(option) &&
      !rivals.some(
        (row) =>
          row.includes(option) && given.some((other) => row.includes(other)),
      ) &&
      fits([...before, option, ...(known.get(option) ? ["x"] : [])]),
  );
}
const described = ({ name, about }: (typeof offered)[number]) => ({
  value: name,
  about,
});
const second = new Map<string, ReadonlyArray<Candidate>>([
  ["help", plain(["flags"])],
  ["completions", plain(shells)],
  ["strategy", plain(strategies.slice(0, 2))],
  ...offered.flatMap(({ name, second: word }) =>
    word ? [[name, [{ value: word.name, about: word.about }]] as const] : [],
  ),
]);
/** After `config` comes a line that may need more words, which a launch would refuse. */
function unfinished(before: ReadonlyArray<string>) {
  const own = before[0] === "config" ? bare(before) : undefined;
  return own && (own.length === 1 || named(own)) ? own : undefined;
}
/** Words that can follow a command and belong to it. */
function following(before: ReadonlyArray<string>): Found {
  const [first = "", inner] = before.map((word) => find(word)?.name);
  const last = first === "wasm" && before.length === 2 ? inner : first;
  if (last === "resume" && before.length === (first === "wasm" ? 2 : 1)) {
    return "sessions";
  }
  const all =
    first === "wasm"
      ? offered.filter(({ wasm }) => wasm).map(described)
      : (second.get(first) ?? []);
  return all.filter(({ value }) => fits([...before, value]));
}
/** The option that the word at the cursor belongs to. The choice of a client and of a
 * settings file can stand between the two, as in tui/words.ts. */
function waiting(before: ReadonlyArray<string>) {
  const rest: Array<string> = [];
  const input = before.filter((arg) => !/^--(?:no-)?wasm$/u.test(arg)).values();
  for (const arg of input) {
    if (arg !== "--config") {
      rest.push(...(arg.startsWith("--config=") ? [] : [arg]));
    } else if (input.next().value === undefined) {
      return arg;
    }
  }
  const values = rest.values();
  for (const arg of values) {
    if (known.get(arg) && values.next().value === undefined) {
      return arg;
    }
  }
  return undefined;
}

/** All that can stand at the cursor. The last word is the one there, which may be empty. */
export function candidates(typed: ReadonlyArray<string>): Found {
  const before = typed.slice(0, -1);
  const setting = unfinished(before);
  if (!setting && !fits(before)) {
    // Nothing helps after a mistake.
    return [];
  }
  const option = waiting(before);
  if (option) {
    return values.get(option) ?? [];
  }
  if (typed.at(-1)?.startsWith("-")) {
    return plain(options(before));
  }
  if (setting) {
    return setting.length === 1 ? verbs : plain(settingsAfter(setting));
  }
  return before.length ? following(before) : offered.map(described);
}

async function sessions() {
  // Its own file also in a package, where a bundle would load Pi for every Tab.
  const file = import.meta.url.endsWith(".ts") ? "ts" : "mjs";
  const loaded: unknown = await import(
    new URL(`./complete-sessions.${file}`, import.meta.url).href
  );
  return hasSessions(loaded) ? loaded.savedSessions(process.cwd()) : [];
}
function hasSessions(
  value: unknown,
): value is { savedSessions: (cwd: string) => Array<Candidate> } {
  return (
    typeof value === "object" &&
    value !== null &&
    "savedSessions" in value &&
    typeof value.savedSessions === "function"
  );
}
/** These do not compare the candidates with the word at the cursor. */
const unfiltered = new Set(["bash", "powershell"]);
/** One candidate in a line, in bash only the word. zsh and fish filter for themselves. */
function line({ value, about }: Candidate, shell: string) {
  return shell === "bash" || !about ? value : `${value}\t${about}`;
}
/** The words as tui/powershell.ts sends them: a 1 for this form, then each one escaped, with
 * spaces between them. Throws for any other form. */
export function typedWords(sent = ""): Array<string> {
  const [form, ...escaped] = sent.split(" ");
  if (form !== "1" || !escaped.length) {
    throw Error("Unknown form");
  }
  return escaped.map((word) => decodeURIComponent(word));
}
/** Answers the script. Whatever goes wrong, a prompt is no place to say it. */
export async function complete([shell = "", ...args]: ReadonlyArray<string>) {
  try {
    if (!shells.includes(shell)) {
      return;
    }
    const typed =
      shell === "powershell" ? typedWords(process.env.PI_HAND_WORDS) : args;
    const found = candidates(typed);
    if (found === "files") {
      writeSync(1, ":files\n");
      return;
    }
    const all = found === "sessions" ? await sessions() : found;
    const start = unfiltered.has(shell) ? (typed.at(-1) ?? "") : "";
    const lines = all
      .filter(({ value }) => value.startsWith(start))
      .map((candidate) => `${line(candidate, shell)}\n`);
    if (lines.length) {
      writeSync(1, lines.join(""));
    }
  } catch {
    // No candidates.
  }
}
// The pi-hand script runs this file by itself. In a package, where Bun's bundle takes the
// launcher for it, the launcher calls it.
if (import.meta.main && import.meta.url.endsWith("/complete.ts")) {
  await complete(process.argv.slice(3));
}
