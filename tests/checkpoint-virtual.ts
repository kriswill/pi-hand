import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
// Unspecified limits deliberately exercise the first turn before routing.
export default function virtualFixture(pi: ExtensionAPI) {
  pi.registerVirtualModel({
    provider: "localtest",
    id: "router",
    name: "Fixture router",
    route(_, ctx) {
      const model = ctx.modelRegistry.find("localtest", "fixture");
      if (!model || !/^http:\/\/127\.0\.0\.1:\d+\/v1$/u.test(model.baseUrl)) {
        throw Error("Expected loopback fixture");
      }
      return { model, thinkingLevel: "off" };
    },
  });
}
