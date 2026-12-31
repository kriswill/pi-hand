import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { DevCommand } from "./bash.ts";
import { installGuide } from "./config/guide.ts";
import { pinFlag } from "./config/source.ts";
import { answerTrust } from "./config/trusted.ts";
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
  answerTrust(pi);
  const client: ExtensionAPI = {
    ...pi,
    registerFlag: (name, options) =>
      pi.registerFlag(`standalone-${name}`, options),
    getFlag: (name) => pi.getFlag(`standalone-${name}`),
    registerCommand: (name, options) =>
      pi.registerCommand(`standalone-${name}`, options),
  };
  client.registerFlag("hand-color", {
    type: "boolean",
    default: false,
    description: "The client shows color in formulas",
  });
  client.registerFlag(pinFlag.slice(2), {
    type: "string",
    description: "Pinned settings files, set by the pi-hand launcher",
  });
  registerProfile(client, true, dev, extra, installGuide);
}
