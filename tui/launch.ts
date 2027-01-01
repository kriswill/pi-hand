import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import { readChanged } from "../src/config/flags.ts";
import { pinFlag, reopening } from "../src/config/source.ts";
import { strategies } from "../src/context/strategy.ts";
import type { Options } from "./rpc.ts";
import { noModel } from "./login.ts";
import { field, objectJSON } from "../src/values.ts";
import { checkoutLauncher, quotePosix } from "./platform.ts";

// Forwarded flags. Reload replaces selectors from the live snapshot. Printed
// resume commands only include policy flags, never arbitrary argument values.
type Policy = {
  value?: boolean;
  reload?: "model" | "replace";
  resume?: "always" | "experiment";
};
const flags = new Map<string, Policy>([
  ["--provider", { value: true, reload: "model" }],
  ["--model", { value: true, reload: "model" }],
  ["--thinking", { value: true, reload: "replace" }],
  ["--session", { value: true, reload: "replace" }],
  ["--continue", { reload: "replace" }],
  ["--no-session", {}],
  ["--tools", { value: true, resume: "always" }],
  ["--no-tools", { resume: "always" }],
  ["--no-mcp", { resume: "always" }],
  ["--no-extensions", { resume: "always" }],
  ["--hand-simple-context", { resume: "always" }],
  ["--hand-read-only", { resume: "always" }],
  ["--hand-confirm-edits", { resume: "always" }],
  ["--hand-feedback", { resume: "always" }],
  ["--hand-recall", { resume: "experiment" }],
  ["--hand-batch", { resume: "experiment" }],
  ["--hand-pictx", { resume: "experiment" }],
  ["--hand-proposals", { resume: "experiment" }],
  ["--hand-strategy", { value: true, resume: "experiment" }],
  // Which settings files this session may read, chosen by our launchers. Live
  // reloads forward it; a printed resume command names just an explicit file.
  [pinFlag, { value: true }],
]);

function option(arg: string, input: Iterator<string, undefined>, usage = "") {
  const policy = flags.get(arg);
  if (!policy) {
    throw Error(`Unsupported option: ${arg}\n${usage}`);
  }
  const tokens = [arg];
  if (policy.value) {
    const value = input.next().value;
    if (!value || value.startsWith("-")) {
      throw Error(`Missing value for ${arg}`);
    }
    if (arg === "--hand-strategy" && !strategies.includes(value)) {
      throw Error(
        `Expected one of ${strategies.join(", ")} for --hand-strategy`,
      );
    }
    tokens.push(value);
  }
  return { policy, tokens };
}
// Ours alone: only bun start hands it over on a command line.
function typed(arg: string, input: Iterator<string, undefined>, usage: string) {
  if (arg === pinFlag && !checkoutLauncher) {
    throw Error(`Unsupported option: ${arg}\n${usage}`);
  }
  return option(arg, input, usage).tokens;
}
function* forwarded(argv: Array<string>) {
  const input = argv.values();
  for (const arg of input) {
    yield option(arg, input);
  }
}

const opening = (arg: string) =>
  arg === "--open=resume"
    ? ("resume" as const)
    : arg === "--open=login"
      ? ("login" as const)
      : undefined;
function refuseMix(args: ReadonlyArray<string>) {
  const at = args.lastIndexOf("--hand-strategy");
  if (args[at + 1] === "selective" && args.includes("--hand-pictx")) {
    throw Error("Use --hand-strategy selective without --hand-pictx.");
  }
}
export function parseLaunch(argv: Array<string>, usage: string) {
  const args: Array<string> = [];
  let workspace = false;
  let telemetry: boolean | undefined;
  let short: string | undefined;
  let open: Options["open"];
  const input = argv.values();
  for (const arg of input) {
    if (arg === "--resume") {
      if (short !== undefined) {
        throw Error("Use --resume only once.");
      }
      short = input.next().value ?? "";
    } else if (opening(arg)) {
      open = opening(arg);
    } else if (arg === "--workspace") {
      workspace = true;
    } else if (arg === "--hand-telemetry" || arg === "--no-hand-telemetry") {
      const requested = arg === "--hand-telemetry";
      if (telemetry !== undefined && telemetry !== requested) {
        throw Error(
          "Use only one of --hand-telemetry and --no-hand-telemetry.",
        );
      }
      telemetry = requested;
    } else {
      args.push(...typed(arg, input, usage));
    }
  }
  refuseMix(args);
  return {
    args,
    workspace,
    telemetry,
    short,
    open,
  };
}

/** What the launcher settled. */
function pinOf(args: Array<string>) {
  const at = args.indexOf(pinFlag);
  return at < 0 ? undefined : (args[at + 1] ?? "");
}
// An explicit file is part of what makes a session reproducible. Print its
// absolute path, or no hint at all if a terminal could misread it or it leads elsewhere now.
function selectedFile(args: Array<string>, windows: boolean) {
  const settled = pinOf(args);
  const pin = settled === undefined ? "{}" : reopening(settled);
  if (pin === undefined) {
    return undefined;
  }
  const file = field(objectJSON(pin), "explicit");
  if (typeof file !== "string") {
    return [];
  }
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(file)) {
    return undefined;
  }
  if (!windows) {
    return ["--config", quotePosix(file)];
  }
  // PowerShell also ends a string at a curly quote.
  return /[\u2018-\u201b]/u.test(file)
    ? undefined
    : ["--config", `'${file.replaceAll("'", "''")}'`];
}
// Only an explicit choice: without one, the next launch uses its default.
function telemetryFlag({ telemetry }: Options) {
  if (telemetry === undefined) {
    return [];
  }
  return [telemetry ? "--hand-telemetry" : "--no-hand-telemetry"];
}
/** Two strategies are for every session, the others only for the experiment. */
const repeats = (
  { resume }: Policy,
  [flag, value = ""]: ReadonlyArray<string>,
  experiment: boolean,
) =>
  resume === "always" ||
  (resume === "experiment" && experiment) ||
  (flag === "--hand-strategy" && ["passive", "selective"].includes(value));
export function resumeFlags(
  config: Options,
  windows = process.platform === "win32",
) {
  const experiment = config.args.includes("--hand-pictx");
  const selected = selectedFile(config.args, windows);
  if (!selected) {
    return undefined;
  }
  // The settings say it again next time. What the user typed, only this command does.
  const { added, typed: alsoTyped } = readChanged(pinOf(config.args));
  const result = telemetryFlag(config).filter((flag) => !added.includes(flag));
  result.push(...selected);
  for (const { policy, tokens } of forwarded(config.args)) {
    if (
      added.includes(tokens[0] ?? "") ||
      !repeats(policy, tokens, experiment)
    ) {
      continue;
    }
    if (tokens[0] !== "--tools") {
      result.push(...tokens);
      continue;
    }
    // Do not print arbitrary values or suggest a less restricted command.
    const list = tokens[1] ?? "";
    if (
      !list
        .split(",")
        .every((name) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/u.test(name))
    ) {
      return undefined;
    }
    result.push("--tools", `'${list}'`);
  }
  return [...result, ...alsoTyped];
}

export function standaloneArgs(config: Options) {
  return [
    "--hand",
    "--hand-client",
    "--hand-review-v1",
    ...(config.telemetry ? ["--hand-telemetry"] : []),
    ...config.args,
  ].map((arg) => arg.replace(/^--hand(?=-|$)/, "--standalone-hand"));
}
// Never use --continue: another process can make a different session the newest.
export function reloadPlan(config: Options, state: RpcSessionState) {
  const args: Array<string> = [];
  if (config.workspace) {
    args.push("--workspace");
  }
  args.push(...telemetryFlag(config));
  for (const { policy, tokens } of forwarded(config.args)) {
    if (
      policy.reload === "replace" ||
      (state.model && policy.reload === "model")
    ) {
      continue;
    }
    args.push(...tokens);
  }
  if (state.model && !noModel(state.model)) {
    args.push("--provider", state.model.provider, "--model", state.model.id);
  }
  args.push("--thinking", state.thinkingLevel);
  const session = reloadSession(config, state);
  if (session) {
    args.push("--session", session);
  }
  return { args, id: reloadIdentity(session, state) };
}

function reloadIdentity(session: string | undefined, state: RpcSessionState) {
  // Pi gives a lazy session a new ID on reopen until it writes the file.
  const persisted = session && (state.messageCount > 0 || existsSync(session));
  return persisted ? state.sessionId : "empty";
}
function reloadSession(config: Options, state: RpcSessionState) {
  // Do not turn a fresh, unsaved launch into an explicit resume: /login
  // requires an empty session with neither --session nor --continue.
  if (
    state.sessionFile &&
    (state.messageCount ||
      state.sessionName ||
      config.args.includes("--session"))
  ) {
    return resolve(config.cwd, state.sessionFile);
  }
  return undefined;
}
