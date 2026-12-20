import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

const emptyKeys: Keys = () => "";

export type Keys = (
  id: "app.interrupt" | "app.tools.expand" | "tui.input.submit",
) => string;

// Reuse the native working indicator: Pi still owns retry and compaction states.
export function liveStatus(pi: ExtensionAPI) {
  let keys: Keys = emptyKeys;
  let timer: ReturnType<typeof setInterval> | undefined;
  let refresh: (() => void) | undefined;
  const run = { tools: 0, reported: 0, current: 0, streaming: false };
  function reset() {
    clearInterval(timer);
    timer = undefined;
    refresh = undefined;
    run.tools = run.reported = run.current = 0;
    run.streaming = false;
  }
  pi.on("session_shutdown", reset);
  observe(pi, () => refresh, run);
  return {
    reset,
    get active() {
      return !!refresh;
    },
    bind(getKeys: Keys) {
      keys = getKeys;
    },
    start(ctx: ExtensionContext, start: number) {
      if (refresh) {
        return;
      }
      refresh = () => {
        const phase = run.tools
          ? "Running"
          : run.streaming
            ? "Writing"
            : "Thinking";
        const elapsed = Math.floor((performance.now() - start) / 1000);
        const tokens = run.reported + run.current;
        const key = keys("app.interrupt");
        const usage = tokens > 0 ? ` · ↓ ${tokens} tokens` : "";
        ctx.ui.setWorkingMessage(
          `${phase}…  ${elapsed}s${usage}${key ? ` · ${key} to interrupt` : ""}`,
        );
      };
      refresh();
      timer = setInterval(refresh, 1000);
      timer.unref();
    },
  };
}

function observe(
  pi: ExtensionAPI,
  getRefresh: () => (() => void) | undefined,
  run: { tools: number; reported: number; current: number; streaming: boolean },
) {
  pi.on("tool_execution_start", () => {
    const refresh = getRefresh();
    if (!refresh) {
      return;
    }
    run.tools++;
    refresh();
  });
  pi.on("tool_execution_end", () => {
    const refresh = getRefresh();
    if (!refresh) {
      return;
    }
    run.tools = Math.max(0, run.tools - 1);
    refresh();
  });
  pi.on("message_update", ({ assistantMessageEvent: event }) => {
    const refresh = getRefresh();
    if (!refresh || !("partial" in event)) {
      return;
    }
    run.current = event.partial.usage.output;
    if (event.type === "text_delta" && !run.streaming) {
      run.streaming = true;
      refresh();
    }
  });
  pi.on("message_end", ({ message }) => {
    const refresh = getRefresh();
    if (!refresh || message.role !== "assistant") {
      return;
    }
    run.reported += message.usage.output;
    run.current = 0;
    run.streaming = false;
    refresh();
  });
}
