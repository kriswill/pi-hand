import { join } from "node:path";
import { layeredPin, stateHome } from "../src/config/source.ts";
import type { Files } from "../src/config/source.ts";
import { required } from "./required.ts";

// What our launchers pass to Pi with every session that can use settings, for
// a test that starts Pi itself.
export function pinFor(cwd: string, env: NodeJS.ProcessEnv, files?: Files) {
  const home = required(env.HOME),
    host = { platform: process.platform, home, env };
  return JSON.stringify({
    ...(files ?? layeredPin(cwd, host)),
    state: stateHome(host),
    agent: env.PI_CODING_AGENT_DIR ?? join(home, ".pi/agent"),
  });
}
