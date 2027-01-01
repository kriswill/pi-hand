// Settle configuration before Pi starts, where a mistake costs no request.
// Every client calls this: installed ones, the pi-hand script and bun start.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { printable, resolvePin, savedTrust } from "./resolve.ts";
import { clientSettings } from "./schema.ts";
import { answer } from "./answer.ts";
import { changed, choosesEdits, flagsFor, takeOut } from "./flags.ts";
import { named, order } from "./names.ts";
import type { Order } from "./names.ts";
import {
  currentHost,
  explicitPin,
  layeredPin,
  personalFile,
  pinFlag,
  stateHome,
} from "./source.ts";
import type { Files, Pin, Places } from "./source.ts";
import { personalState } from "./state.ts";

export const isClientFlag = (arg: string) =>
  arg === "--wasm" || arg === "--no-wasm";
/** Which client the command line asks for, if it does. */
export function clientFlag(argv: ReadonlyArray<string>) {
  const wasm = argv.includes("--wasm");
  const today = argv.includes("--no-wasm");
  if (wasm && today) {
    throw Error("Use only one of --wasm and --no-wasm.");
  }
  return wasm || today ? wasm : undefined;
}
/** Takes `--config` out, wherever it is. tui/words.ts does the same before Pi loads. */
export function options(argv: ReadonlyArray<string>) {
  const rest: Array<string> = [];
  let config: string | undefined;
  const input = argv.values();
  for (const arg of input) {
    if (arg !== "--config" && !arg.startsWith("--config=")) {
      rest.push(arg);
      continue;
    }
    if (config !== undefined) {
      throw Error("Use --config only once.");
    }
    const value =
      arg === "--config" ? input.next().value : arg.slice("--config=".length);
    if (value === undefined || (arg === "--config" && value.startsWith("-"))) {
      throw Error("--config needs a file path.");
    }
    config = value;
  }
  return { rest, config };
}
function choose(
  config: string | undefined,
  { launch, checkout }: Start,
): Files {
  const folder = checkout ?? launch;
  const selected = process.env.PI_HAND_CONFIG;
  if (config !== undefined) {
    return explicitPin(config, "--config", folder);
  }
  return selected === undefined
    ? layeredPin(folder)
    : explicitPin(selected, "PI_HAND_CONFIG", folder);
}
const places = (): Places => ({
  state: stateHome(currentHost()),
  agent: resolve(getAgentDir()),
});
function access({ state: home, agent }: Places) {
  const state = personalState(home);
  return {
    trusted: (dir: string) => savedTrust(dir, agent),
    approved: (file: string) => state.approved(file),
  };
}
export type Start = {
  // Where the user really started pi-hand. Relative paths begin here.
  launch: string;
  // bun start only: the checkout it works in and must be started from.
  checkout?: string;
  // bun start only: a live reload repeats this session's earlier choice.
  reload?: boolean;
  platform?: string;
  isolated?: boolean;
  // npm installs only: how to save trust with the Pi this package brought. The
  // full command goes to config show; a session would wrap and break it.
  trust?: { show: string; session: string };
};
export type Settled = {
  args: Array<string>;
  pin?: string;
  /** What the settings say about the client. Undefined if none were read. */
  wasm?: boolean;
};

// Bun reads .env and bunfig.toml from the current folder before our code runs.
// Our launchers pass both flags. Without them the folder may have chosen the
// very paths we would read, and nothing here can tell.
export const isolated = (
  bun = typeof Bun !== "undefined",
  flags: ReadonlyArray<string> = process.execArgv,
) =>
  !bun ||
  (flags.includes("--no-env-file") &&
    flags.some((flag) => /^--config=(?:\/dev\/null|nul)$/iu.test(flag)));

function samePath(a: string, b: string, platform: string) {
  if (a === b || platform !== "win32") {
    return a === b;
  }
  try {
    const [x, y] = [a, b].map((p) => realpathSync.native(p).toLowerCase());
    return x === y;
  } catch {
    return false;
  }
}
function unreadable({ launch, checkout, platform, ...start }: Start) {
  if (checkout === undefined) {
    return (start.isolated ?? isolated())
      ? undefined
      : "Bun ran this file without --no-env-file and --config=/dev/null, so this folder’s .env or bunfig.toml could have changed them. Start with the pi-hand command, or give Bun both flags.";
  }
  return samePath(launch, checkout, platform ?? process.platform)
    ? undefined
    : `Start from the checkout itself: cd ${checkout}, then bun start.`;
}

const standalone = new Set([
  "--version",
  "--doctor",
  "--setup",
  "--setup=herdr",
  "--icon",
  "--update",
  "--demo",
  "--help",
  "--completions",
  "--completions=bash",
  "--completions=zsh",
  "--completions=fish",
  "--completions=powershell",
]);
const local = (rest: ReadonlyArray<string>) =>
  rest.includes("--help") ||
  (rest.length === 1 && standalone.has(rest[0] ?? ""));

function ordered(rest: ReadonlyArray<string>): Order | undefined {
  if (rest[0] !== "config") {
    return undefined;
  }
  if (named(rest)) {
    const found = order(rest, printable);
    if (typeof found === "string") {
      throw Error(found);
    }
    return found;
  }
  if (rest.length === 2 && rest[1] === "strategy") {
    return { verb: "strategy" };
  }
  if (rest.length !== 2 || rest[1] !== "show") {
    throw Error("Usage: config show [--config PATH]");
  }
  return { verb: "show" };
}
// The pin is ours. Accepting one from a user would skip every check below.
const internal = (arg: string) =>
  arg === pinFlag || arg.startsWith(`${pinFlag}=`);

// Launches that never read settings. A selection must not go unnoticed there.
function skipped(rest: ReadonlyArray<string>, start: Start) {
  const inherited = process.env.PI_HAND_CONFIG !== undefined;
  const why = unreadable(start);
  if (why && start.checkout && start.platform !== "win32") {
    // The session would work in a folder other than the one Bun loaded.
    throw Error(why);
  }
  if (why) {
    return { reason: `pi-hand settings are off. ${why}`, inherited, why };
  }
  return rest.includes("--no-session")
    ? { reason: "A selected configuration needs a saved session.", inherited }
    : undefined;
}
// Arguments for the client and its pinned files, or undefined when there is
// nothing to run.
export async function prepare(
  argv: ReadonlyArray<string>,
  given: Start,
): Promise<Settled | undefined> {
  const { rest, config } = options(argv);
  if (rest.some(internal)) {
    if (given.reload && given.checkout) {
      return { args: rest };
    }
    throw Error(`${pinFlag} is internal. Use --config PATH.`);
  }
  if (local(rest)) {
    if (config !== undefined) {
      throw Error("This command does not read a configuration.");
    }
    return { args: rest };
  }
  return settle(rest, config, { platform: process.platform, ...given });
}
async function usable(files: Files, where: Places) {
  const found = await resolvePin(files, access(where));
  if (found.problem) {
    // The cause is the path in the message, which the self-test keeps whole.
    const bad = found.rows.find(({ state }) => state === "invalid");
    const cause = printable(bad?.path ?? "");
    throw Error(`${found.problem} Nothing was started.`, { cause });
  }
  return found;
}
/** For `--self-test`: the user's own settings as a launch reads them, without a
 * project's. Fails where a launch would stop because of them. */
export async function ownSettings(
  given: Start,
): Promise<{ off?: string; path?: string; ignored?: string | undefined }> {
  const start = { platform: process.platform, ...given };
  const skip = skipped([], start);
  if (skip?.inherited) {
    throw Error(skip.reason);
  }
  if (skip) {
    return { off: skip.reason };
  }
  const files =
    process.env.PI_HAND_CONFIG === undefined
      ? { personal: personalFile(currentHost()) }
      : choose(undefined, start);
  const { rows } = await usable(files, places());
  return rows.find(({ state }) => state === "used") ?? {};
}
// The model can edit context in these sessions too. Then `edits` must hold, or the user
// must hear that it does not.
const unheard =
  " The setting edits does not apply either: the model can edit context without asking, unless you start with --hand-confirm-edits or --hand-read-only.";
function unread(why: string, argv: ReadonlyArray<string>) {
  const pin: Pin = {
    unread: why + (choosesEdits(argv) ? "" : unheard),
    ...changed([], takeOut(argv).typed),
  };
  return JSON.stringify(pin);
}
async function unsaved(argv: ReadonlyArray<string>) {
  if (choosesEdits(argv)) {
    return [];
  }
  try {
    const own = { personal: personalFile(currentHost()) };
    const { edits } = clientSettings((await usable(own, places())).layers);
    return flagsFor({ edits }, argv);
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw Error(
      `${why} Its edits setting also counts with --no-session. To start without it, add --hand-auto-edits, --hand-confirm-edits or --hand-read-only.`,
      { cause: error },
    );
  }
}
async function say(command: Order, files: Files, where: Places) {
  const { text, ok } = await answer(command, files, access(where));
  process.stdout.write(text + "\n");
  process.exitCode = ok ? 0 : 1;
  return undefined;
}
async function settle(
  given: Array<string>,
  config: string | undefined,
  start: Start,
): Promise<Settled | undefined> {
  const { rest, typed } = takeOut(given);
  const command = ordered(rest);
  const skip = skipped(rest, start);
  if (skip && (command || config !== undefined || skip.inherited)) {
    throw Error(skip.reason);
  }
  if (skip) {
    return skip.why === undefined
      ? { args: [...(await unsaved(given)), ...rest] }
      : { args: rest, pin: unread(skip.why, given) };
  }
  const files = choose(config, start),
    where = places();
  if (command) {
    return say(
      command,
      "explicit" in files ? files : { ...files, trust: start.trust?.show },
      where,
    );
  }
  const { layers } = await usable(files, where);
  const client = clientSettings(layers);
  const added = flagsFor(client, given);
  const pin: Pin = {
    ...("explicit" in files
      ? files
      : { ...files, trust: start.trust?.session }),
    ...where,
    ...changed(added, typed),
  };
  return {
    args: [...added, ...rest],
    pin: JSON.stringify(pin),
    wasm: client.wasm.value,
  };
}
