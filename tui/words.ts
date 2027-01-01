// The first word after ph or pi-hand says what to do. This turns it into the option that
// does it, before anything else looks at the arguments: what comes out goes in again
// unchanged. bin/pi-hand.mjs needs it before Pi loads, so nothing of Pi is imported here.
import { existsSync } from "node:fs";
import { join, posix } from "node:path";
import { root } from "./layout.ts";

export type Command = {
  name: string;
  /** Another way to type it. */
  short?: string;
  /** One letter for it. */
  letter?: string;
  /** What can follow it, for the help. */
  takes?: string;
  about: string;
  /** What to type after the command's own name, for instance. */
  example?: string;
  /** The same as these options. */
  to: ReadonlyArray<string>;
  /** Other options may follow. */
  options?: boolean;
  /** May follow `wasm`. */
  wasm?: boolean;
  /** One that looks after this installation, not one that starts a session. */
  care?: boolean;
};
/** All commands, in the order of the help page. It is made from this. */
export const commands: ReadonlyArray<Command> = [
  {
    name: "continue",
    short: "-c",
    letter: "c",
    about: "Go on with the latest session",
    to: ["--continue"],
    options: true,
    wasm: true,
  },
  {
    name: "resume",
    short: "-r",
    letter: "r",
    takes: "[ID]",
    about: "Open a saved session; without an ID, pick from a list",
    to: ["--open=resume"],
    options: true,
    wasm: true,
  },
  {
    name: "wasm",
    letter: "w",
    takes: "[COMMAND]",
    about: "Use the next client",
    example: "wasm resume ID",
    to: ["--wasm"],
    options: true,
  },
  {
    name: "login",
    about: "Connect a provider",
    to: ["--open=login"],
    options: true,
    wasm: true,
  },
  {
    name: "demo",
    about: "Try it without an account",
    to: ["--demo"],
    wasm: true,
  },
  {
    name: "config",
    about: "Show your settings and where they come from",
    to: ["config", "show"],
    options: true,
    care: true,
  },
  {
    name: "doctor",
    about: "Show what is installed and which copy runs",
    to: ["--doctor"],
    care: true,
  },
  {
    name: "self-test",
    about: "Check this installation, offline",
    to: ["--self-test"],
    care: true,
  },
  {
    name: "update",
    about: "Install the latest version (npm and Bun)",
    to: ["--update"],
    care: true,
  },
  {
    name: "setup",
    about: "Let a Bun install start without Node",
    to: ["--setup"],
    care: true,
  },
  {
    name: "completions",
    about: "Complete with Tab in bash, zsh and fish",
    to: ["--completions"],
    care: true,
  },
  {
    name: "version",
    short: "-v",
    about: "Print the version",
    to: ["--version"],
    care: true,
  },
  {
    name: "help",
    short: "-h",
    takes: "flags",
    about: "List the options",
    to: ["--help"],
    care: true,
  },
];
/** The word that can follow `completions`. */
export const shells = ["bash", "zsh", "fish"];
const scripts = [
  "--completions",
  ...shells.map((shell) => `--completions=${shell}`),
];
/** An install from source has no self-test. */
export const testsItself = ["ts", "mjs"].some((type) =>
  existsSync(join(root, `tests/native-rpc.${type}`)),
);
/** The commands that this install has. */
export const offered = commands.filter(
  ({ name }) => testsItself || name !== "self-test",
);

/** Every option, and whether a value follows it. tests/words.test.ts compares them with
 * those that the clients take. */
export const known = new Map<string, boolean>([
  ...[
    "--provider",
    "--model",
    "--thinking",
    "--session",
    "--resume",
    "--tools",
    "--config",
    "--hand-strategy",
    // Refused later, unless a live reload says it.
    "--hand-settings",
  ].map((name) => [name, true] as const),
  ...[
    "--continue",
    "--no-session",
    "--no-tools",
    "--no-mcp",
    "--no-extensions",
    "--workspace",
    "--wasm",
    "--no-wasm",
    "--hand-simple-context",
    "--hand-read-only",
    "--hand-confirm-edits",
    "--hand-feedback",
    "--hand-recall",
    "--hand-batch",
    "--hand-pictx",
    "--hand-proposals",
    "--hand-telemetry",
    "--no-hand-telemetry",
    // What to open as soon as the client is there.
    "--open=resume",
    "--open=login",
    "--demo",
    "--doctor",
    "--self-test",
    "--setup",
    "--update",
    "--version",
    ...scripts,
  ].map((name) => [name, false] as const),
]);
const client = new Set(["--wasm", "--no-wasm"]);
/** Nothing but the choice of a client can stand beside these. */
export const alone = new Set([
  "--demo",
  "--doctor",
  "--self-test",
  "--setup",
  "--update",
  "--version",
  ...scripts,
]);

/** What is wrong, and the part of it that is a command to type instead. */
export class Mistake extends Error {
  constructor(
    message: string,
    readonly suggested: string,
  ) {
    super(message);
  }
  static is(value: unknown): value is Mistake {
    return (
      typeof value === "object" &&
      value !== null &&
      Object.prototype.isPrototypeOf.call(this.prototype, value)
    );
  }
}
/** What the user typed, so that it can neither act on the terminal nor fill it. */
export function shown(typed: string) {
  const safe = Array.from(
    typed.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, "?"),
  );
  return safe.length > 40 ? `${safe.slice(0, 39).join("")}…` : safe.join("");
}

export const find = (word = "") =>
  commands.find(
    ({ name, short = name, letter = name }) =>
      word === name || word === short || word === letter,
  );
/** How many letters to add, drop, change or swap with their neighbor. */
function distance(a: string, b: string) {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  const at = (i: number, j: number) => rows[i]?.[j] ?? Infinity;
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    rows.push(row);
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      const swapped = a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row.push(
        Math.min(
          at(i - 1, j) + 1,
          at(i, j - 1) + 1,
          at(i - 1, j - 1) + (same ? 0 : 1),
          swapped ? at(i - 2, j - 2) + 1 : Infinity,
        ),
      );
    }
  }
  return at(a.length, b.length);
}
const meant = new Map([
  ["self-check", "self-test"],
  ["selftest", "self-test"],
  ["check", "self-test"],
  ["upgrade", "update"],
]);
function guess(typed: string) {
  const word = typed.slice(0, 40).toLowerCase();
  const near = offered
    .map(({ name }) => ({ name, far: distance(word, name) }))
    .toSorted((a, b) => a.far - b.far)[0];
  // In a short word, two other letters make another word.
  const most = word.length > 4 ? 2 : 1;
  const other = meant.get(word);
  return offered.some(({ name }) => name === other)
    ? other
    : near && near.far <= most
      ? near.name
      : undefined;
}
function unknown(word: string, called: string) {
  const near = guess(word);
  return near
    ? new Mistake(
        `Unknown command: ${shown(word)}. Did you mean "${near}"?`,
        near,
      )
    : new Mistake(
        `Unknown command: ${shown(word)}. See ${called} help.`,
        `${called} help`,
      );
}

const noTest = (called: string) =>
  new Mistake(
    `self-test is not part of this install. Try ${called} doctor.`,
    `${called} doctor`,
  );
/** The self-test, where this install has none. */
const lacking = (arg = "") => !testsItself && /^(?:--)?self-test$/u.test(arg);

type Place = { called: string; after?: string };
/** What to say about a word or an option that has no place there. */
function refusal(arg: string, { called, after }: Place) {
  if (lacking(arg)) {
    return noTest(called);
  }
  const see = `${called} help`;
  const command = find(arg);
  if (command && (after === undefined || (after === "wasm" && command.wasm))) {
    const first = [called, after, command.name, "…"].filter(Boolean).join(" ");
    return new Mistake(
      `Put the command first, then its options: ${first}`,
      first,
    );
  }
  if (alone.has(arg)) {
    return new Mistake(`Use ${arg} alone. See ${see}.`, see);
  }
  if (arg.startsWith("-")) {
    const all = `${see} flags`;
    return new Mistake(`Unsupported option: ${shown(arg)}\nSee ${all}.`, all);
  }
  return new Mistake(
    `Unexpected word${after === undefined ? "" : ` after ${after}`}: ${shown(arg)}. See ${see}.`,
    see,
  );
}
/** What is left without the choice of a client and of a settings file. Both can be anywhere,
 * even in front of another option's value: src/config/launch.ts takes them out first, too.
 * Undefined if it refuses what is said about the file. */
function bare(argv: ReadonlyArray<string>) {
  const rest: Array<string> = [];
  let chosen = false;
  const input = argv.filter((arg) => !client.has(arg)).values();
  for (const arg of input) {
    if (arg !== "--config" && !arg.startsWith("--config=")) {
      rest.push(arg);
      continue;
    }
    const value = arg === "--config" ? input.next().value : "";
    if (chosen || value === undefined || value.startsWith("-")) {
      return undefined;
    }
    chosen = true;
  }
  return rest;
}
/** Goes through options as tui/launch.ts does, up to the first that it does not know. What
 * else is wrong, such as a missing value, it says itself. */
function read(rest: ReadonlyArray<string>) {
  const options: Array<string> = [];
  const input = rest.values();
  for (const arg of input) {
    const valued = known.get(arg);
    if (valued === undefined || alone.has(arg)) {
      return { options, refused: arg };
    }
    options.push(arg);
    const value = valued ? input.next().value : "";
    if (value?.startsWith("-") && arg !== "--resume") {
      break;
    }
  }
  return { options };
}
const single = ([first = "", ...more]: ReadonlyArray<string>) =>
  !more.length && first !== "--self-test" && alone.has(first);
const shows = (rest: ReadonlyArray<string>) =>
  rest.length === 2 && rest[0] === "config" && rest[1] === "show";
/** A line that starts with an option. It goes on as it is, unless nobody would take it. */
function plain(argv: ReadonlyArray<string>, called: string) {
  const rest = bare(argv);
  if (!rest || rest.includes("--help") || single(rest) || shows(rest)) {
    return [...argv];
  }
  if (rest.length === 1 && rest[0] === "-v") {
    return ["--version"];
  }
  const { refused } = read(rest);
  if (refused === "-h") {
    return ["--help"];
  }
  if (refused !== undefined) {
    throw refusal(refused, { called });
  }
  return [...argv];
}

type Ask = { rest: ReadonlyArray<string>; called: string };
const isWord = (arg: string | undefined) =>
  arg !== undefined && !arg.startsWith("-");
/** The options in what follows a command. */
function following(rest: ReadonlyArray<string>, place: Place) {
  const { options, refused } = read(bare(rest) ?? []);
  if (refused !== undefined && refused !== "-h") {
    throw refusal(refused, place);
  }
  return { options, help: refused === "-h" };
}
/** `wasm` and another command. */
function preview({ rest, called }: Ask) {
  const [next = "", ...more] = rest;
  const inner = find(next);
  if (!inner) {
    throw unknown(next, called);
  }
  // `wasm -h` and `wasm -v` answer, like `--wasm -h` and `--wasm -v`.
  if (!inner.wasm && isWord(next)) {
    throw refusal(next, { called, after: "wasm" });
  }
  return ["--wasm", ...expand(inner, { rest: more, called })];
}
/** `completions`, and the shell for it. */
function script(command: Command, { rest, called }: Ask) {
  const at = rest.findIndex((arg) => shells.includes(arg));
  const shell = bare(rest)?.[0];
  return shell === undefined || shell !== rest[at]
    ? simple(command, { rest, called })
    : simple(
        { ...command, to: [`--completions=${shell}`] },
        { rest: rest.toSpliced(at, 1), called },
      );
}
/** `config show` and `help flags`, which have always been more than a word. */
function longer({ name, to }: Command, { rest, called }: Ask) {
  const own = bare(rest) ?? [];
  const word = name === "help" ? "flags" : "show";
  const both = own[0] === word;
  const after = both ? `${name} ${word}` : name;
  const { options, help } = following(both ? own.slice(1) : own, {
    called,
    after,
  });
  if (help) {
    return ["--help"];
  }
  if (name === "help") {
    if (options[0]) {
      throw spare(name, options[0], called);
    }
    return both ? [...to, word] : [...to];
  }
  return both ? [name, ...rest] : [...to, ...rest];
}
const spare = (name: string, option: string, called: string) =>
  new Mistake(
    `${name} takes no options: ${option}. See ${called} help.`,
    `${called} help`,
  );
/** What opens a list does so in a new session, and a list of sessions needs saved ones. */
function clash(name: string, options: ReadonlyArray<string>, called: string) {
  const see = `${called} help`;
  const old = options.find((option) =>
    ["--continue", "--session", "--resume"].includes(option),
  );
  if (old) {
    const what = name === "resume" ? "resume without an ID" : name;
    throw new Mistake(
      `${what} starts a new session. Leave out ${old}. See ${see}.`,
      see,
    );
  }
  if (name === "resume" && options.includes("--no-session")) {
    throw new Mistake(
      `resume needs saved sessions. Leave out --no-session. See ${see}.`,
      see,
    );
  }
}
function expand(command: Command, ask: Ask): Array<string> {
  const { name } = command;
  const [next, ...more] = ask.rest;
  if (name === "wasm" && (isWord(next) || find(next))) {
    return preview(ask);
  }
  if (name === "config" || name === "help") {
    return longer(command, ask);
  }
  if (name === "completions") {
    return script(command, ask);
  }
  if (name === "resume" && next !== undefined && isWord(next)) {
    const { help } = following(more, { called: ask.called, after: name });
    return help ? ["--help"] : ["--resume", next, ...more];
  }
  return simple(command, ask);
}
/** A command that only options can follow. */
function simple(command: Command, { rest, called }: Ask) {
  const { name, to } = command;
  const { options, help } = following(rest, { called, after: name });
  if (help) {
    return ["--help"];
  }
  // `following` leaves out the settings file.
  const file = rest.some((arg) => /^--config(?:=|$)/u.test(arg));
  const extra = options[0] ?? (file ? "--config" : undefined);
  if (!command.options && extra) {
    throw spare(name, extra, called);
  }
  if (to[0]?.startsWith("--open=")) {
    clash(name, options, called);
  }
  return [...to, ...rest];
}

/** Today's options for what the user typed. Throws a `Mistake`. */
export function words(
  argv: ReadonlyArray<string>,
  called: string = typed,
): Array<string> {
  const [first, ...rest] = argv;
  const help = argv.includes("--help");
  const command = find(first);
  if (!help && lacking(first)) {
    throw noTest(called);
  }
  // The self-test has never looked at what follows.
  if (first === undefined || first === "--self-test") {
    return [...argv];
  }
  if (!command && first.startsWith("-")) {
    return plain(argv, called);
  }
  // It wins over anything else.
  if (help) {
    return ["--help"];
  }
  if (!command) {
    throw unknown(first, called);
  }
  return settled(expand(command, { rest, called }), called);
}
function settled(all: Array<string>, called: string) {
  if (all.includes("--help")) {
    return all.includes("flags") ? ["--help", "flags"] : ["--help"];
  }
  if (all.includes("--wasm") && all.includes("--no-wasm")) {
    throw new Mistake(
      `Use only one of --wasm and --no-wasm. See ${called} help.`,
      `${called} help`,
    );
  }
  return all;
}
/** The same in place, for a program that starts another part of pi-hand. A mistake stays
 * as it is: tui/main.ts finds it again, and says it in the user's colors. */
export function settleWords() {
  const argv = process.argv.slice(2);
  try {
    process.argv.splice(2, argv.length, ...words(argv));
  } catch (error) {
    if (!Mistake.is(error)) {
      throw error;
    }
    return false;
  }
  return true;
}

/** How the user called this. Only Node says which link that was. Bun says where it leads,
 * so the launcher in front of it passes the name on, or else the shell that ran the link.
 * On Windows both names have the same launcher, and nobody knows. */
export function typedName(
  env: NodeJS.ProcessEnv = process.env,
  file = process.argv[1],
  bun = !!process.versions.bun,
) {
  const link = env.PI_HAND_TYPED ?? (bun ? env._ : file);
  return posix.basename(link ?? "") === "ph" ? "ph" : "pi-hand";
}
export const typed = typedName();
