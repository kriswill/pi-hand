// Loaded only by the live dev RPC launcher, never by extension discovery or a release.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { setupStandalone } from "../src/standalone.ts";

export default function devProfile(pi: ExtensionAPI) {
  setupStandalone(pi, true);
}
