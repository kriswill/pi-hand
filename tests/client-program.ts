// Which client a terminal test starts: a program of its own, or the modules in a folder, as
// `wasm:FOLDER` in Bun and `wasm-node:FOLDER` in Node.
import { join } from "node:path";
import { bunFlags } from "../tui/platform.ts";

export function program(client: string) {
  const [, runtime, folder] = /^wasm(-node)?:(.+)$/u.exec(client) ?? [];
  if (!folder) {
    return [client];
  }
  const host = join(import.meta.dir, "../dev/wasm-client.ts");
  return runtime
    ? ["node", host, folder]
    : [process.execPath, ...bunFlags, host, folder];
}
