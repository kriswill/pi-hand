import { wire } from "../tui/client.ts";
import type { Reply } from "../tui/client.ts";
export function fixture() {
  const sent: Array<unknown> = [];
  const { client, drafts, sync, submit, events, stats } = wire(
    { args: ["--no-session"], cwd: process.cwd(), env: {}, bin: "unused" },
    {
      send(command) {
        return String(sent.push(command));
      },
      close() {},
      async run() {},
    },
    {
      scripted: false,
      boot: { reloadStarted: 0, reloadId: undefined, incoming: undefined },
    },
  );
  client.ui.requestRender = () => {};
  client.status = () => {};
  return {
    sent,
    sync,
    submit,
    drafts,
    client,
    events,
    stats,
    editor: client.editor,
    session: client.session,
  };
}

export const state: Reply<"get_state"> = {
  type: "response",
  command: "get_state",
  success: true,
  id: "1",
  data: {
    sessionId: "synthetic",
    thinkingLevel: "off",
    steeringMode: "all",
    followUpMode: "all",
    messageCount: 0,
    pendingMessageCount: 0,
    isStreaming: false,
    isCompacting: false,
    autoCompactionEnabled: false,
  },
};
