// Which client to start: a program of its own, or the modules, as `wasm` in Bun and
// `wasm-node` in Node. `wasm:FOLDER` takes others than the committed ones.
import { join } from "node:path";
import { bunFlags } from "../tui/platform.ts";

/** The folder of the modules, or nothing if it is a program. */
export function modulesOf(client: string) {
  const [all, , folder] = /^wasm(-node)?(?::(.+))?$/u.exec(client) ?? [];
  return all && (folder ?? join(import.meta.dirname, "../wasm"));
}
export function program(client: string) {
  const folder = modulesOf(client);
  if (!folder) {
    return [client];
  }
  const host = join(import.meta.dirname, "../tui/wasm-client.ts");
  return client.startsWith("wasm-node")
    ? [Bun.which("node") ?? "node", host, folder]
    : [process.execPath, ...bunFlags, host, folder];
}
