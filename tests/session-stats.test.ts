import { expect, test } from "bun:test";
import { fixture, state } from "./session-fixture.ts";
for (const command of ["/status", "/usage"]) {
  test(`${command} renders its snapshot without rolling back live effort`, () => {
    const { session, events, sync, submit, client } = fixture();
    session.ready = true;
    session.state = { ...state.data };
    const { chat } = client;
    const before = chat.children.length;
    submit(command);
    sync.response({ ...state, data: { ...state.data } });
    events.receive({ type: "thinking_level_changed", level: "high" });
    sync.response({
      type: "response",
      id: "2",
      command: "get_session_stats",
      success: true,
      data: {
        sessionId: state.data.sessionId,
        sessionFile: undefined,
        userMessages: 0,
        assistantMessages: 0,
        toolCalls: 0,
        toolResults: 0,
        totalMessages: 0,
        cost: 0,
        tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0 },
      },
    });
    expect(session.state.thinkingLevel).toBe("high");
    expect(chat.children.length).toBeGreaterThan(before);
  });
}
