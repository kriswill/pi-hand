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
  let tools = 0;
  let streaming = false;
  let reported = 0;
  let current = 0;

  function reset() {
    clearInterval(timer);
    timer = undefined;
    refresh = undefined;
    tools = reported = current = 0;
    streaming = false;
  }
  pi.on("session_shutdown", reset);
  pi.on("tool_execution_start", () => {
    if (!refresh) {
      return;
    }
    tools++;
    refresh();
  });
  pi.on("tool_execution_end", () => {
    if (!refresh) {
      return;
    }
    tools = Math.max(0, tools - 1);
    refresh();
  });
  pi.on("message_update", ({ assistantMessageEvent: event }) => {
    if (!refresh || !("partial" in event)) {
      return;
    }
    current = event.partial.usage.output;
    if (event.type === "text_delta" && !streaming) {
      streaming = true;
      refresh();
    }
  });
  pi.on("message_end", ({ message }) => {
    if (!refresh || message.role !== "assistant") {
      return;
    }
    reported += message.usage.output;
    current = 0;
    streaming = false;
    refresh();
  });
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
        const phase = tools ? "Running" : streaming ? "Writing" : "Thinking";
        const elapsed = Math.floor((performance.now() - start) / 1000);
        const tokens = reported + current;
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
