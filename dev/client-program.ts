// Which client to start: a program of its own, or the modules in a folder, as
// `wasm:FOLDER` in Bun and `wasm-node:FOLDER` in Node.
import { join } from "node:path";
import { bunFlags } from "../tui/platform.ts";

export function program(client: string) {
  const [, node, folder] = /^wasm(-node)?:(.+)$/u.exec(client) ?? [];
  if (!folder) {
    return [client];
  }
  const host = join(import.meta.dirname, "wasm-client.ts");
  return node
    ? [Bun.which("node") ?? "node", host, folder]
    : [process.execPath, ...bunFlags, host, folder];
}
