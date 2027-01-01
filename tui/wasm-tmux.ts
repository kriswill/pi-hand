import { execFileSync } from "node:child_process";
import { cleanEnv, findProgram } from "./wasm-env.ts";

/** Whether this is in a tmux that passes links on to the terminal around it. */
export function tmuxForwards({ env } = process) {
  if (!env.TMUX && !env.TERM?.startsWith("tmux")) {
    return false;
  }
  const tmux = findProgram("tmux");
  if (!tmux) {
    return false;
  }
  try {
    const said = execFileSync(
      tmux,
      ["display-message", "-p", "#{client_termfeatures}"],
      {
        encoding: "utf8",
        env: cleanEnv(),
        killSignal: "SIGKILL",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 250,
      },
    );
    return said.split(",").some((x) => x.trim() === "hyperlinks");
  } catch {
    return false;
  }
}
