// Only the pinned synthetic loopback model may run this fixture.
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { setupCheckpoints } from "../dev/working-checkpoint.ts";
import profile from "../src/index.ts";
export default function experiment(pi: ExtensionAPI) {
  function allowed(ctx: ExtensionContext) {
    const model = ctx.model;
    return (
      pi.getFlag("hand") === true &&
      pi.getFlag("hand-read-only") === true &&
      !pi.getFlag("hand-pictx") &&
      model?.provider === "localtest" &&
      model.id === "fixture" &&
      model.api === "openai-completions" &&
      /^http:\/\/127\.0\.0\.1:\d+\/v1$/u.test(model.baseUrl)
    );
  }
  setupCheckpoints(
    pi,
    () => true,
    allowed,
    () => profile(pi),
  );
}
