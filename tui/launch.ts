import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import { strategies } from "../src/context/strategy.ts";
import type { Options } from "./rpc.ts";
import { noModel } from "./login.ts";
import { field, objectJSON } from "../src/values.ts";
import { checkoutLauncher, quotePosix } from "./platform.ts";

// Added by start.ts only: which configuration files this session may read.
// Live reloads forward it; a printed resume command names just an explicit file.
const pinned = "--hand-settings";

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
  ["--hand-feedback", { resume: "experiment" }],
  ["--hand-recall", { resume: "experiment" }],
  ["--hand-batch", { resume: "experiment" }],
  ["--hand-pictx", { resume: "experiment" }],
  ["--hand-proposals", { resume: "experiment" }],
  ["--hand-strategy", { value: true, resume: "experiment" }],
  ...(checkoutLauncher ? [[pinned, { value: true }] as const] : []),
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
function* forwarded(argv: Array<string>) {
  const input = argv.values();
  for (const arg of input) {
    yield option(arg, input);
  }
}

export function parseLaunch(argv: Array<string>, usage: string) {
  const args: Array<string> = [];
  let workspace = false;
  let telemetry: boolean | undefined;
  let short: string | undefined;
  const input = argv.values();
  for (const arg of input) {
    if (arg === "--resume") {
      if (short !== undefined) {
        throw Error("Use --resume only once.");
      }
      short = input.next().value ?? "";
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
      args.push(...option(arg, input, usage).tokens);
    }
  }
  return {
    args,
    workspace,
    telemetry: telemetry ?? true,
    short,
  };
}

// An explicit file is part of what makes a session reproducible. Print its
// absolute path, or no hint at all if a terminal could misread it.
function selectedFile(args: Array<string>) {
  const at = args.indexOf(pinned);
  const file =
    at < 0 ? undefined : field(objectJSON(args[at + 1] ?? ""), "explicit");
  if (typeof file !== "string") {
    return [];
  }
  return /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(file)
    ? undefined
    : ["--config", quotePosix(file)];
}
export function resumeFlags(config: Options) {
  const experiment = config.args.includes("--hand-pictx");
  const selected = selectedFile(config.args);
  if (!selected) {
    return undefined;
  }
  const result = config.telemetry === false ? ["--no-hand-telemetry"] : [];
  result.push(...selected);
  for (const { policy, tokens } of forwarded(config.args)) {
    if (
      policy.resume !== "always" &&
      !(experiment && policy.resume === "experiment")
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
  return result;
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
  if (config.telemetry === false) {
    args.push("--no-hand-telemetry");
  }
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
