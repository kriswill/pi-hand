import { resolveShortSession } from "./resume.ts";
import { backend, devPi, fixtureShell, isolatedEnv } from "./platform.ts";
import { strategies } from "../src/context/strategy.ts";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options } from "./rpc.ts";

export const usage = `pi-hand [--demo | Pi session options]
  --version         Print the local client version and exit
  --doctor          Show runtime, Pi, Bash and pi-hand launchers on PATH
  --update          Check and confirm a global npm or Bun upgrade outside a session
  --demo            Scripted loopback model in a disposable project
  ${process.platform === "win32" ? "Windows: installed Pi via Node; --workspace unavailable" : "--workspace       Local one-file checkpoint, diff and undo in trusted projects"}
  --provider NAME   --model ID   --thinking LEVEL   --tools LIST
  --resume ID       Resume a short ID or full UUID in this project
  --session PATH    --continue   --no-session       --no-tools
  --no-mcp          --no-extensions
  Trusted UI with default prompt: automatic context edits and separately confirmed recall.
  --hand-read-only  Disable model context edits and selective recall
  --hand-confirm-edits  Ask before model context edits
  --hand-recall     With --hand-pictx, preauthorize recall including on resume
  --hand-batch      With --hand-pictx and --hand-proposals, review 2-3 exclusions together
  --hand-proposals  With --hand-pictx, allow individual context proposals
  --hand-pictx      Protected rollover experiment; proposals, batch and recall require explicit flags
  --hand-telemetry  Send per-call counters to compatible models in trusted projects (default)
  --no-hand-telemetry  Disable those counters for this launch and dev reloads
  --hand-feedback   Show estimated context use to the model after Bash
  --hand-strategy ${strategies.join("|")}  With --hand-feedback and --hand-pictx
First run: /login connects a provider (including Anthropic); /model selects a model.
Without --demo Pi uses your normal configuration. No prompt is sent at startup.`;

export function options(argv: Array<string>): Options {
  const args: Array<string> = [];
  let workspace = false;
  let telemetry: boolean | undefined;
  let short: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--resume") {
      if (short !== undefined) {
        throw Error("Use --resume only once.");
      }
      short = argv[++i] ?? "";
      continue;
    }
    if (arg === "--hand-telemetry" || arg === "--no-hand-telemetry") {
      const requested = arg === "--hand-telemetry";
      if (telemetry !== undefined && telemetry !== requested) {
        throw Error(
          "Use only one of --hand-telemetry and --no-hand-telemetry.",
        );
      }
      telemetry = requested;
      continue;
    }
    if (arg === "--workspace") {
      workspace = true;
      continue;
    }
    if (
      [
        "--provider",
        "--model",
        "--thinking",
        "--tools",
        "--session",
        "--hand-strategy",
      ].includes(arg)
    ) {
      const value = argv[++i];
      if (!value || value.startsWith("-")) {
        throw new Error(`Missing value for ${arg}`);
      }
      if (arg === "--hand-strategy" && !strategies.includes(value)) {
        throw new Error(
          `Expected one of ${strategies.join(", ")} for --hand-strategy`,
        );
      }
      args.push(arg, value);
    } else if (
      [
        "--no-tools",
        "--continue",
        "--no-session",
        "--no-mcp",
        "--no-extensions",
        "--hand-feedback",
        "--hand-read-only",
        "--hand-confirm-edits",
        "--hand-recall",
        "--hand-batch",
        "--hand-pictx",
        "--hand-proposals",
      ].includes(arg)
    ) {
      args.push(arg);
    } else {
      throw new Error(`Unsupported option: ${arg}\n${usage}`);
    }
  }
  if (workspace && process.platform === "win32") {
    throw Error("--workspace is not supported on Windows.");
  }
  if (
    short !== undefined &&
    args.some((arg) =>
      ["--session", "--continue", "--no-session"].includes(arg),
    )
  ) {
    throw Error("Use --resume without other session options.");
  }
  const target =
    short === undefined ? undefined : resolveShortSession(process.cwd(), short);
  if (target) {
    args.push("--session", target.path);
  }
  return {
    resumeId: target?.id,
    workspace,
    telemetry: telemetry ?? true,
    devReload: !!devPi && !args.includes("--no-session"),
    ...backend(),
    cwd: process.cwd(),
    args,
    env: process.env,
  };
}

export async function demo() {
  const { configure, fixture, pi, server } =
    await import("../tests/fixture.ts");
  const home = await mkdtemp(join(tmpdir(), "pi-hand-demo-"));
  const cwd = join(home, "sample");
  const agent = join(home, "agent");
  async function dispose() {
    await server.stop(true);
    await rm(home, { recursive: true, force: true });
  }
  try {
    await mkdir(cwd);
    await mkdir(agent);
    const { contextWindow, showcase } = await import("./showcase.ts");
    await configure(agent, false, contextWindow);
    fixtureShell(agent, {
      compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 64 },
    });
    fixture.demo = showcase;
    return {
      dispose,
      config: {
        ...backend(pi!),
        cwd,
        args: [
          "--no-extensions",
          "--no-mcp",
          "--no-session",
          "--hand-pictx",
          "--hand-proposals",
          "--provider",
          "localtest",
          "--model",
          "fixture",
        ],
        env: isolatedEnv(home, agent),
      },
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}
