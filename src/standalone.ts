import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { DevCommand } from "./bash.ts";
import { registerProfile } from "./index.ts";

// Only the RPC launcher loads this entry. Pi can discover another version of
// the public extension before or after resolving project trust. Leave it in
// off-mode: it must neither claim our flags nor handle our /hand commands.
export default function standalone(pi: ExtensionAPI) {
  setupStandalone(pi, false);
}

export function setupStandalone(
  pi: ExtensionAPI,
  dev: boolean,
  extra?: DevCommand,
) {
  const client: ExtensionAPI = {
    ...pi,
    registerFlag: (name, options) =>
      pi.registerFlag(`standalone-${name}`, options),
    getFlag: (name) => pi.getFlag(`standalone-${name}`),
    registerCommand: (name, options) =>
      pi.registerCommand(`standalone-${name}`, options),
  };
  registerProfile(client, true, dev, extra);
}
