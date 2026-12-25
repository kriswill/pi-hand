import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { wire } from "../tui/client.ts";
import { WaitingQueue } from "../tui/waiting.ts";
import type { FollowUpKey } from "../tui/platform.ts";
import { fakeTerminal } from "./fake-terminal.ts";
import { state } from "./session-fixture.ts";
import { required } from "./required.ts";

const up = "\u001b[A",
  down = "\u001b[B",
  enter = "\r",
  altEnter = "\u001b[13;3u",
  esc = "\u001b",
  del = "\u001b[3~";
function host(
  cols = 92,
  owned = true,
  windows = false,
  followUp: FollowUpKey = windows ? "Ctrl+Q" : "Alt+Enter",
  isolated = true,
) {
  const sent: Array<unknown> = [];
  const app = wire(
    { cwd: process.cwd(), bin: "unused", args: ["--no-session"], env: {} },
    { send: (v) => String(sent.push(v)), close() {}, async run() {} },
    {
      boot: { reloadStarted: 0, reloadId: undefined, incoming: undefined },
      scripted: !owned,
      windows,
      followUp,
    },
  );
  const { client, drafts } = app,
    { ui, editor, terminal, session } = client;
  const fake = fakeTerminal();
  for (const [key, value] of Object.entries(fake.terminal)) {
    Object.defineProperty(terminal, key, {
      value,
      writable: true,
      configurable: true,
    });
  }
  Object.defineProperty(terminal, "columns", {
    value: cols,
    configurable: true,
  });
  Object.defineProperty(terminal, "rows", { value: 18, configurable: true });
  session.state = state.data;
  const owner = listOnly(app, isolated);
  session.ready = true;
  client.run.event({ type: "agent_start" });
  ui.start();
  return {
    ...app,
    owner,
    sent,
    editor,
    drafts,
    session,
    ...gestures(ui, fake, cols),
    [Symbol.dispose]() {
      client.clock(false);
      ui.stop();
    },
  };
}
// The list by itself: every prompt is held here, as it is once Pi has returned
// its queue, and nothing goes back. queue-handoff.test.ts covers Pi's side.
function listOnly({ queue }: ReturnType<typeof wire>, isolated: boolean) {
  const owner = queue?.owner ?? new WaitingQueue();
  owner.adopt(state.data.sessionId);
  if (queue && isolated) {
    Object.defineProperty(queue.handoff, "holding", { get: () => true });
    queue.handoff.advance = () => undefined;
  }
  return owner;
}
function gestures(
  ui: ReturnType<typeof wire>["client"]["ui"],
  fake: ReturnType<typeof fakeTerminal>,
  cols: number,
) {
  function frame() {
    ui.renderNow();
    return ui.getScreenLines().map((s) => plain(s).trimEnd());
  }
  function key(...keys: Array<string>) {
    for (const k of keys) {
      fake.input(k);
      ui.renderNow();
    }
  }
  function row(label: string) {
    const lines = frame(),
      i = lines.findIndex((s) => s.includes(label));
    if (i === -1) {
      throw Error(label + " missing:\n" + lines.join("\n"));
    }
    return i;
  }
  const mouse = (x: number, y: number, kind: "press" | "drag" | "release") =>
    key(
      `\u001b[<${kind === "drag" ? 32 : 0};${x + 1};${y + 1}${kind === "release" ? "m" : "M"}`,
    );
  function click(label: string) {
    const y = row(label),
      s = required(frame()[y]),
      x = visibleWidth(s.slice(0, s.indexOf(label))) + 1;
    mouse(x, y, "press");
    mouse(x, y, "release");
  }
  function capture(label: string) {
    const lines = frame();
    if (process.env.QUEUE_FRAMES === "1") {
      console.log(`FRAME ${cols} ${label}\n${lines.join("\n")}\nEND FRAME`);
    }
    return lines.join("\n");
  }
  frame();
  return {
    // One input event without the redraw that key() and mouse() add.
    raw: fake.input,
    key,
    row,
    mouse,
    click,
    frame,
    capture,
  };
}

export { host, up, down, enter, altEnter, esc, del };
