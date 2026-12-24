// Settle configuration before Pi starts, where a mistake costs no request.
import { resolvePin, savedTrust } from "./config-resolve.ts";
import { report } from "./config-show.ts";
import { explicitPin, layeredPin, pinFlag } from "./config-source.ts";
import type { Pin } from "./config-source.ts";
import { personalState } from "./config-state.ts";

function options(argv: ReadonlyArray<string>) {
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
function choose(config: string | undefined, root: string): Pin {
  const selected = process.env.PI_HAND_CONFIG;
  if (config !== undefined) {
    return explicitPin(config, "--config", root);
  }
  return selected === undefined
    ? layeredPin(root)
    : explicitPin(selected, "PI_HAND_CONFIG", root);
}
function access() {
  const state = personalState();
  return {
    trusted: savedTrust,
    approved: (file: string) => state.approved(file),
  };
}
const standalone = new Set([
  "--version",
  "--doctor",
  "--update",
  "--demo",
  "--help",
]);
// Launches that never read settings. A live reload already carries its choice,
// and local commands have none. Otherwise a selection must not go unnoticed.
function skipped(
  rest: Array<string>,
  launch: string,
  root: string,
  platform: string,
) {
  if (rest.includes(pinFlag)) {
    return { reason: "This session’s configuration is already selected." };
  }
  if (rest.length === 1 && standalone.has(rest[0] ?? "")) {
    return { reason: "This command does not read a configuration." };
  }
  const inherited = process.env.PI_HAND_CONFIG !== undefined;
  // Before the directory check: two spellings of one Windows path may differ.
  if (platform === "win32") {
    const reason = "Configuration files are not connected on Windows yet.";
    return { reason, inherited };
  }
  // Bun reads bunfig.toml and .env before our code runs, even for sessions
  // that do not read settings. Start where the session will work.
  if (launch !== root) {
    throw Error(`Start from the checkout itself: cd ${root}, then bun start`);
  }
  return rest.includes("--no-session")
    ? { reason: "A selected configuration needs a saved session.", inherited }
    : undefined;
}
function showing(rest: Array<string>) {
  if (rest[0] !== "config") {
    return false;
  }
  if (rest.length !== 2 || rest[1] !== "show") {
    throw Error("Usage: config show [--config PATH]");
  }
  return true;
}
// Returns arguments for the client, or undefined when there is nothing to run.
export function prepare(
  argv: ReadonlyArray<string>,
  launch: string,
  root: string,
  platform: string = process.platform,
) {
  const { rest, config } = options(argv);
  const show = showing(rest);
  const skip = skipped(rest, launch, root, platform);
  if (skip) {
    if (show || config !== undefined || skip.inherited) {
      throw Error(skip.reason);
    }
    return rest;
  }
  const pin = choose(config, root);
  if (show) {
    const { text, ok } = report(pin, access());
    process.stdout.write(text + "\n");
    process.exitCode = ok ? 0 : 1;
    return undefined;
  }
  const { problem } = resolvePin(pin, access());
  if (problem) {
    throw Error(`${problem} Nothing was started.`);
  }
  return [...rest, pinFlag, JSON.stringify(pin)];
}
