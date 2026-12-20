import { required } from "./required.ts";
import { assistantMessage, tokens } from "./messages.ts";
import { hooks as listeners } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";

import { expect, test } from "bun:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { timeline } from "../src/timeline.ts";
import { liveStatus } from "../src/live.ts";
import { visibleWidth, stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  footerLine,
  presentation,
  setupPresentation,
} from "../src/presentation.ts";

function select(
  mode: ExtensionContext["mode"],
  ui: string,
  hand = true,
  editor = false,
) {
  const pi = api({
    getFlag: (name: string) => (name === "hand" ? hand : ui),
    getCommands: () => [
      {
        source: "prompt",
        name: "open-tui",
        sourceInfo: {
          source: "fixture",
          path: "",
          scope: "user",
          origin: "top-level",
        },
      },
    ],
  });
  const ctx = context({
    signal: undefined,
    model: undefined,
    mode,
    ui: {
      getEditorComponent: () =>
        editor
          ? () => {
              throw Error("Unexpected editor creation");
            }
          : undefined,
    },
  });
  return presentation(pi, ctx);
}

test("presentation cannot activate the profile or mount outside an interactive terminal", () => {
  for (const mode of ["rpc", "json", "print"] as const) {
    expect(select(mode, "on").active).toBe(false);
  }
  expect(select("tui", "on", false).active).toBe(false);
  expect(select("tui", "invalid").active).toBe(false);
});

test("auto yields to an editor, not to a similarly named prompt", () => {
  expect(select("tui", "auto").active).toBe(true);
  expect(select("tui", "auto", true, true).label).toContain("custom editor");
  expect(select("tui", "on", true, true).active).toBe(true);
  expect(select("tui", "off").active).toBe(false);
});

test("footer distinguishes zero from unknown, fits narrow widths and preserves wide characters", () => {
  expect(footerLine(60, "Model", null)).toContain("context ?");
  expect(footerLine(60, "Model", 0)).toEndWith("0%");
  expect(footerLine(60, "Model", 50)).toContain("━━━━━━━━─────── 50%");
  for (const width of [1, 2, 9, 24, 40, 55, 80]) {
    expect(
      visibleWidth(footerLine(width, "🐈猫".repeat(30), 100)),
    ).toBeLessThanOrEqual(width);
  }
});

import { initTheme } from "@earendil-works/pi-coding-agent";
function activeUI() {
  initTheme("dark");
  const handlers = listeners();
  const pi = api({
    registerFlag() {},
    registerMarkdownTransformer() {},
    getFlag: (name: string) => (name === "hand" ? true : "on"),
    on: handlers.on,
  });
  const summaries: Array<string> = [];
  const ctx = context({
    signal: undefined,
    model: undefined,
    mode: "tui",
    ui: {
      setHeader() {},
      setFooter() {},
      setWorkingIndicator() {},
      setWorkingMessage() {},
      getEditorComponent: () => undefined,
      setEditorComponent() {},
      notify(text: string) {
        summaries.push(stripTerminalSequences(text));
      },
    },
  });
  const group = required(setupPresentation(pi).start(ctx));
  return { handlers, ctx, group, summaries };
}

test("empty text and thinking blocks preserve grouping, prose breaks it", () => {
  const { handlers, ctx, group } = activeUI();
  handlers.fire("agent_start", {}, ctx);
  const previous = { hidden: false };
  group.complete(previous, () => {});
  const content: ReturnType<typeof assistantMessage>["content"] = [
    { type: "text", text: "  " },
    { type: "thinking", thinking: "" },
    { type: "toolCall", name: "bash", id: "test", arguments: {} },
  ];
  handlers.fire("message_end", { message: assistantMessage({ content }) }, ctx);
  const second = { hidden: false };
  group.complete(second, () => {});
  expect(previous.hidden).toBe(true);
  handlers.fire(
    "message_end",
    {
      message: assistantMessage({
        content: [{ type: "text", text: "Update" }],
      }),
    },
    ctx,
  );
  group.complete({}, () => {});
  expect(second.hidden).toBe(false);
});

test("a length stop is incomplete unless recovered before the single settlement", () => {
  for (const recovered of [false, true]) {
    const { handlers, ctx, summaries } = activeUI();
    for (const stopReason of recovered
      ? (["length", "stop"] as const)
      : (["length"] as const)) {
      handlers.fire("agent_start", {}, ctx);
      handlers.fire(
        "message_end",
        { message: assistantMessage({ stopReason }) },
        ctx,
      );
      expect(summaries).toHaveLength(0);
    }
    handlers.fire("agent_settled", { aborted: false }, ctx);
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toContain(
      recovered ? "✓ Worked for" : "■ Reply cut short",
    );
  }
});

test("plain prose wraps inside a rail; leave block Markdown and inline code intact", () => {
  expect(timeline("One two three\n\nNext.", 12, false)).toBe(
    "├─ One two\n│  three\n│  \n│  Next.",
  );
  expect(timeline("One two three", 11, true)).toBe("› One two\n  three");
  for (const block of [
    "# Heading",
    "```ts\ntrue\n```",
    "1. item",
    "| table |",
    "Title\n===",
  ]) {
    expect(timeline(block, 10, false)).toBe(block);
  }
  for (const text of [
    "Use `first\nsecond` here.",
    "Para\n\nTitle\n===",
    "Para\n\nTitle\n---",
  ]) {
    expect(timeline(text, 10, false)).toBe(text);
  }
  expect(timeline("Use `one two three`.", 10, false)).toContain(
    "`one two three`",
  );
});

test("live state counts only reported output and clears on shutdown", () => {
  const handlers = listeners();
  const pi = api({ on: handlers.on });
  const live = liveStatus(pi);
  const messages: Array<string> = [];
  const ctx = context({
    signal: undefined,
    model: undefined,
    ui: { setWorkingMessage: (m: string) => messages.push(m) },
  });
  try {
    live.start(ctx, performance.now());
    expect(messages.at(-1)).toStartWith("Thinking…");
    expect(messages.at(-1)).not.toContain("tokens");
    handlers.fire("message_update", {
      assistantMessageEvent: {
        type: "text_delta",
        contentIndex: 0,
        delta: "x",
        partial: assistantMessage({ usage: tokens(10) }),
      },
    });
    expect(messages.at(-1)).toStartWith("Writing…");
    handlers.fire("message_end", {
      message: assistantMessage({ usage: tokens(12) }),
    });
    handlers.fire("tool_execution_start", {});
    expect(messages.at(-1)).toStartWith("Running…");
    expect(messages.at(-1)).toContain("↓ 12 tokens");
    handlers.fire("session_shutdown", {});
    expect(live.active).toBe(false);
  } finally {
    live.reset();
  }
});
