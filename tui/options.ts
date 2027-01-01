import { parseLaunch } from "./launch.ts";
import { resolveShortSession } from "./resume.ts";
import { pinFlag } from "../src/config/source.ts";
import { backend, devPi, fixtureShell, isolatedEnv } from "./platform.ts";
import { strategies } from "../src/context/strategy.ts";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options } from "./rpc.ts";
import { testsItself, typed } from "./words.ts";

export const usage = `pi-hand [--demo | Pi session options]
  ph is short for pi-hand.
  --version         Print the local client version and exit
  --doctor          Show runtime, Pi, Bash and pi-hand launchers on PATH
${testsItself ? "  --self-test       Check this installation without an account or network\n" : ""}  --setup           Let a global Bun install start without Node (Linux, macOS)
  --update          Check and confirm a global npm or Bun upgrade outside a
                    session
  --wasm            Preview of the next client, which uses less memory
  --no-wasm         Today’s client, also if wasm = true under [client] in your
                    settings
  --demo            Scripted loopback model in a disposable project
  ${process.platform === "win32" ? "Windows: installed Pi via Node; --workspace unavailable" : "--workspace       Local one-file checkpoint, diff and undo in trusted\n                    projects"}
  --provider NAME   --model ID   --thinking LEVEL   --tools LIST
  --resume ID       Resume a short ID or full UUID in this project
  --session PATH    --continue   --no-session       --no-tools
  --no-mcp          --no-extensions
  --config PATH     Use exactly this settings file (or set PI_HAND_CONFIG)
  config show       Explain which settings files and values apply, then exit
  config get NAME   Print the value that applies in this folder
  config set NAME VALUE, config unset NAME
                    Change your own settings file, or the one of --config. NAME
                    is guide, introduction, wasm, telemetry, feedback, edits
                    or strategy
  Trusted UI with default prompt: automatic context edits and separately
  confirmed recall.
  Evidence-first pictx and individual Bash results are on by default.
  --hand-read-only  Disable model context edits and selective recall
  --hand-confirm-edits  Ask before model context edits
  --hand-auto-edits  Neither of these two, whatever your settings say
  --hand-recall     With --hand-pictx, preauthorize recall including on resume
  --hand-batch      With --hand-pictx and --hand-proposals, review 2-3
                    exclusions together
  --hand-proposals  With --hand-pictx, allow individual context proposals
  --hand-pictx      Protected rollover experiment; proposals, batch and
                    recall require explicit flags
  --hand-telemetry  Send per-call counters to compatible models in
                    trusted projects
  --no-hand-telemetry  Disable those counters for this launch and dev reloads
                    (default)
  --hand-feedback   Show estimated context use to the model after Bash
  --no-hand-feedback  Do not, whatever your settings say (default)
  --hand-strategy NAME  passive, or selective: the model judges each large
                    output when it arrives. With --hand-feedback and
                    --hand-pictx also ${strategies.slice(2, 4).join(", ")},
                    ${strategies.slice(4, -1).join(", ")} or ${strategies.at(-1)}
First run: /login connects a provider (including Anthropic); /model selects
a model.
Without --demo Pi uses your normal configuration. No prompt is sent at
startup.`;

export function options(argv: Array<string>, pin?: string): Options {
  const more = `See ${typed} help flags.`;
  const { args, workspace, telemetry, short, open } = parseLaunch(argv, more);
  if (pin) {
    args.push(pinFlag, pin);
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
    open,
    workspace,
    telemetry,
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
        ...backend(pi ?? undefined),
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
