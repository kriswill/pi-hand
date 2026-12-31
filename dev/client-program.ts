// How to start the new client: `wasm` in Bun, or `wasm-node` in Node. `wasm:FOLDER` takes
// other modules than the committed ones.
import { join } from "node:path";
import { bunFlags } from "../tui/platform.ts";

export function program(client: string) {
  const [all, node, folder = join(import.meta.dirname, "../wasm")] =
    /^wasm(-node)?(?::(.+))?$/u.exec(client) ?? [];
  if (!all) {
    throw Error(`Expected wasm or wasm-node, not ${client}`);
  }
  const host = join(import.meta.dirname, "../tui/wasm-client.ts");
  return node
    ? [Bun.which("node") ?? "node", host, folder]
    : [process.execPath, ...bunFlags, host, folder];
}
