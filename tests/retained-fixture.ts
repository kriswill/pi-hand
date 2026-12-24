import { SessionManager } from "@earendil-works/pi-coding-agent";
import { assistantMessage, tokens } from "./messages.ts";
import { call, result, user } from "./context-fixture.ts";
import { required } from "./required.ts";
import { readView } from "../src/context/projection.ts";
import { retainedSeries } from "../src/context/retained-series.ts";

export const allow = {
  current: () => true,
  permits: (_id: string) => true,
  visible: (_call: string, _result: string) => true,
};
export function read(sm: SessionManager, access = allow) {
  return required(retainedSeries(sm, access));
}
export function response(input: number) {
  return assistantMessage({
    usage: {
      ...tokens(5),
      input,
      cacheRead: 30,
      cacheWrite: 10,
      totalTokens: input + 45,
    },
    content: [{ type: "text", text: "PRIVATE_REPLY" }],
  });
}
export function invocation(id: string) {
  return assistantMessage({
    ...response(60),
    stopReason: "toolUse",
    content: [{ ...call, id, arguments: { command: "echo PRIVATE_COMMAND" } }],
  });
}
export function output(id: string) {
  return {
    ...result,
    toolCallId: id,
    content: [{ type: "text" as const, text: "PRIVATE_OUTPUT" }],
  };
}
export function command(sm: SessionManager, id: string) {
  const source = sm.appendMessage(invocation(id));
  const receipt = sm.appendMessage(output(id));
  return { source, receipt };
}
export function complete(count = 1) {
  const sm = SessionManager.inMemory();
  sm.appendMessage(user);
  const ids = Array.from({ length: count }, (_, i) => command(sm, "id-" + i));
  sm.appendMessage(response(960));
  sm.appendMessage(user);
  const view = readView(sm);
  const targets = ids.map(({ source: id }) => ({
    id,
    digest: required(view.pairs.get(id)).digest,
  }));
  return { sm, targets, one: required(targets[0]) };
}
