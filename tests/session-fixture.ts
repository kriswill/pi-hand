import type { ReloadDraft } from "../tui/reload.ts";
import { wire } from "../tui/client.ts";
import type { Reply } from "../tui/client.ts";
export function fixture(
  reloadId?: string,
  windows?: boolean,
  startup?: ReloadDraft,
  open?: "resume" | "login",
) {
  const sent: Array<unknown> = [];
  const {
    client,
    drafts,
    sync,
    submit,
    events,
    stats,
    restart,
    keys,
    actions,
  } = wire(
    {
      args: open ? [] : ["--no-session"],
      open,
      cwd: process.cwd(),
      env: {},
      bin: "unused",
      devReload: !!reloadId,
    },
    {
      send(command) {
        return String(sent.push(command));
      },
      close() {},
      async run() {},
    },
    {
      scripted: false,
      windows,
      startup,
      boot: { reloadStarted: 0, reloadId, incoming: undefined },
    },
  );
  client.ui.requestRender = () => {};
  client.status = () => {};
  return {
    sent,
    actions,
    keys,
    // As the screen delivers a key: its guard first, then the client.
    press: (data: string) =>
      client.ui.inputGuard?.(data) ? { consume: true } : keys.handle(data),
    restart,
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
