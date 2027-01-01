// The first word after ph or pi-hand says what to do. This turns it into the option that
// does it, before anything else looks at the arguments: what comes out goes in again
// unchanged. bin/pi-hand.mjs needs it before Pi loads, so nothing of Pi is imported here.
import { posix } from "node:path";

export type Command = {
  name: string;
  /** Another way to type it. */
  short?: string;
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
    about: "Go on with the latest session",
    to: ["--continue"],
    options: true,
    wasm: true,
  },
  {
    name: "resume",
    short: "-r",
    takes: "[ID]",
    about: "Open a saved session; without an ID, pick from a list",
    to: ["--open=resume"],
    options: true,
    wasm: true,
  },
  {
    name: "wasm",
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
    about: "Show every option",
    to: ["--help"],
    care: true,
  },
];
/** The word that may follow a command and belongs to it. */
const second = new Map([
  ["config", "show"],
  ["help", "flags"],
]);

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
  ].map((name) => [name, false] as const),
]);
const client = new Set(["--wasm", "--no-wasm"]);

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

const find = (word = "") =>
  commands.find(({ name, short = name }) => word === name || word === short);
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
  const near = commands
    .map(({ name }) => ({ name, far: distance(word, name) }))
    .toSorted((a, b) => a.far - b.far)[0];
  // In a short word, two other letters make another word.
  const most = word.length > 4 ? 2 : 1;
  return meant.get(word) ?? (near && near.far <= most ? near.name : undefined);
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

type Place = { called: string; after?: string };
/** A word where only options can be. */
function stray(word: string, { called, after }: Place) {
  const command = after === undefined ? find(word) : undefined;
  if (command) {
    const first = `${called} ${command.name}`;
    return new Mistake(`A command comes first: ${first}`, first);
  }
  return new Mistake(
    `Unexpected word${after === undefined ? "" : ` after ${after}`}: ${shown(word)}. See ${called} help.`,
    `${called} help`,
  );
}
/** `--config PATH config show` has always worked. */
const shows = (argv: ReadonlyArray<string>, at: number) =>
  argv[at] === "config" &&
  argv[at + 1] === "show" &&
  argv
    .slice(0, at)
    .every(
      (arg, i) =>
        client.has(arg) ||
        arg.startsWith("--config") ||
        argv[i - 1] === "--config",
    );
/** Looks at options, and answers them as they are. */
function options(argv: ReadonlyArray<string>, place: Place) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "-h") {
      return ["--help"];
    }
    if (known.get(arg)) {
      i++;
    } else if (shows(argv, i)) {
      i++;
    } else if (!arg.startsWith("-") || find(arg)) {
      throw stray(arg, place);
    } else if (!known.has(arg) && !/^--(?:config|hand-settings)=/u.test(arg)) {
      const all = `${place.called} help flags`;
      throw new Mistake(`Unsupported option: ${shown(arg)}\nSee ${all}.`, all);
    }
  }
  return [...argv];
}
/** What follows a command that takes no options. Which client does not matter to it. */
function nothing(argv: ReadonlyArray<string>, place: Place) {
  const more = options(argv, place);
  const extra = more.find((arg) => !client.has(arg) && arg !== "--help");
  if (extra !== undefined) {
    throw new Mistake(
      `${place.after ?? ""} takes no options: ${shown(extra)}. See ${place.called} help.`,
      `${place.called} help`,
    );
  }
  return more;
}
type Ask = { rest: ReadonlyArray<string>; called: string };
const isWord = (arg: string | undefined) =>
  arg !== undefined && !arg.startsWith("-");
/** `wasm` and another command. */
function preview({ rest, called }: Ask) {
  const [next = "", ...more] = rest;
  const inner = find(next);
  if (!inner) {
    throw unknown(next, called);
  }
  if (!inner.wasm && isWord(next)) {
    throw stray(next, { called, after: "wasm" });
  }
  return ["--wasm", ...expand(inner, { rest: more, called })];
}
/** A command with its second word, such as `config show`. */
function longer({ name, to }: Command, { rest, called }: Ask) {
  const [next = "", ...more] = rest;
  const own = options(more, { called, after: `${name} ${next}` });
  return name === "help" ? [...to, next] : [...to, ...own];
}
function expand(command: Command, ask: Ask): Array<string> {
  const { name, to } = command;
  const { rest, called } = ask;
  const place = { called, after: name };
  const [next, ...more] = rest;
  if (name === "wasm" && (isWord(next) || find(next))) {
    return preview(ask);
  }
  if (name === "resume" && next !== undefined && isWord(next)) {
    return ["--resume", next, ...options(more, place)];
  }
  if (next !== undefined && next === second.get(name)) {
    return longer(command, ask);
  }
  const own = command.options ? options(rest, place) : nothing(rest, place);
  return [...to, ...own];
}

/** Today's options for what the user typed. Throws a `Mistake`. */
export function words(
  argv: ReadonlyArray<string>,
  called: string = typed,
): Array<string> {
  // They win over anything else.
  const help = argv.indexOf("--help");
  if (help >= 0) {
    return argv[help + 1] === "flags" ? ["--help", "flags"] : ["--help"];
  }
  const [first, ...rest] = argv;
  // It has never looked at what follows.
  if (first === undefined || first === "--self-test") {
    return [...argv];
  }
  const command = find(first);
  if (!command && !first.startsWith("-")) {
    throw unknown(first, called);
  }
  const all = command
    ? expand(command, { rest, called })
    : options(argv, { called });
  // -h can be anywhere, too.
  return all.includes("--help") && !all.includes("flags") ? ["--help"] : all;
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
