// Another extension that rewrites requests before pi-hand sees them.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function rewrite(pi: ExtensionAPI) {
  pi.on("context", ({ messages }) => ({
    messages: messages.map((m) =>
      m.role === "user" ? { ...m, content: "REWRITTEN" } : m,
    ),
  }));
}
