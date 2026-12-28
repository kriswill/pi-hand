// A custom extension message starts a run without the user's input hook.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function trigger(pi: ExtensionAPI) {
  pi.registerCommand("fixture-trigger", {
    description: "Start a synthetic custom turn",
    handler: async () => {
      pi.sendMessage(
        { customType: "synthetic", content: "Check the tide.", display: true },
        { triggerTurn: true },
      );
    },
  });
}
