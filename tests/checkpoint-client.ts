import { rpcTransport } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { join } from "node:path";
import { promptFor } from "./context-rpc.ts";
export const modes = ["stock", "hand", "working"] as const;
export type Mode = (typeof modes)[number];
export function checkpointClient(home: string, cwd: string, agent: string) {
  const root = join(import.meta.dir, "..");
  const env = {
    HOME: home,
    PATH: process.env.PATH,
    PI_OFFLINE: "1",
    PI_CODING_AGENT_DIR: agent,
    TMPDIR: home,
  };

  return async function client(
    mode: Mode,
    path: string,
    fn: (
      prompt: ReturnType<typeof promptFor>,
      abort: () => void,
    ) => Promise<void>,
    treeProbe = false,
  ) {
    const events: Array<Event> = [];
    const rpc = rpcTransport(
      {
        bin: join(root, "scripts/bun-bin/pi"),
        cwd,
        env,
        args: [
          "--no-extensions",
          "--no-mcp",
          "--tools",
          "bash",
          "--provider",
          "localtest",
          "--model",
          "fixture",
          "--session",
          path,
          ...profile(mode, root),
          ...(treeProbe
            ? ["-e", join(root, "tests/checkpoint-tree-probe.ts")]
            : []),
        ],
      },
      (e) => events.push(e),
    );
    const running = rpc.run();
    try {
      await fn(promptFor(rpc, events), () => {
        rpc.send({ type: "abort" });
      });
    } finally {
      rpc.close();
      await running;
    }
  };
}

function profile(mode: Mode, root: string) {
  const extension =
    mode === "working" ? "tests/working-checkpoint.ts" : "src/index.ts";
  return mode === "stock"
    ? []
    : [
        "-e",
        join(root, extension),
        "--hand",
        "--hand-read-only",
        "--no-hand-telemetry",
      ];
}
