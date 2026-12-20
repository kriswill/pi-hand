import type { AssistantMessage, Usage } from "@earendil-works/pi-ai";
export function tokens(output = 0): Usage {
  return {
    input: 0,
    output,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: output,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}
export function assistantMessage(
  fields: Partial<AssistantMessage> = {},
): AssistantMessage {
  return {
    role: "assistant",
    api: "openai-completions",
    provider: "fixture",
    model: "test",
    timestamp: 1,
    usage: tokens(),
    stopReason: "stop",
    content: [],
    ...fields,
  };
}
