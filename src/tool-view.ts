import type {
  ToolDefinition,
  BashToolDetails,
} from "@earendil-works/pi-coding-agent";
import {
  Text,
  stripTerminalSequences,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import { purpose, splitReceipt, outcome } from "./intent.ts";
import { ink } from "./colors.ts";
import type { BashParameters } from "./bash.ts";

export type Row = { count?: number; hidden?: boolean };
type Renderers = Pick<
  ToolDefinition<BashParameters, BashToolDetails | undefined, Row>,
  "renderShell" | "renderCall" | "renderResult"
>;

// Only keep the last live success. Older rows still expand individually with Ctrl+O.
export function activity() {
  let last: { row: Row; redraw: () => void } | undefined;
  return {
    break() {
      last = undefined;
    },
    complete(row: Row, redraw: () => void) {
      if (row.count) {
        return;
      }
      row.count = (last?.row.count ?? 0) + 1;
      if (last) {
        last.row.hidden = true;
        last.redraw();
      }
      last = { row, redraw };
    },
  };
}

export const compactBash = (
  defaultTimeout: number,
  group: ReturnType<typeof activity>,
  simple = false,
): Renderers => ({
  renderShell: "self",
  renderCall(args, theme, ctx) {
    const title = callTitle(args?.description, simple);
    const rail = ink(theme, "dim", "├─ ");
    if (!simple && ctx.executionStarted && !ctx.isPartial && !ctx.isError) {
      group.complete(ctx.state, ctx.invalidate);
    }
    if (!ctx.expanded && !ctx.isError) {
      if (ctx.state.hidden) {
        return new Text("", 0, 0);
      }
      const n = ctx.state.count ?? 1;
      const text = n > 1 ? `Ran ${n} shell commands` : title;
      return new Text(
        rail + ink(theme, ctx.isPartial ? "accent" : "muted", text),
        ctx.outputPad,
        0,
      );
    }
    return renderCommand(args, theme, ctx, defaultTimeout, title, rail);
  },
  renderResult: simple ? intentResult : renderResult,
});

const renderResult: NonNullable<Renderers["renderResult"]> = (
  result,
  options,
  theme,
  ctx,
) => {
  if (options.isPartial || (!options.expanded && !ctx.isError)) {
    return new Text("", 0, 0);
  }
  const output = result.content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n");
  const lines = stripTerminalSequences(output).trimEnd().split("\n");
  const body = options.expanded
    ? lines
    : lines.slice(-7).map((line) => truncateToWidth(line, 120));
  if (body.length < lines.length) {
    const key = ctx.keyText("app.tools.expand");
    body.unshift(
      `… +${lines.length - body.length} earlier lines${key ? ` (${key})` : ""}`,
    );
  }
  return new Text(
    theme.fg(
      ctx.isError ? "error" : "toolOutput",
      "│    " + body.join("\n│    "),
    ),
    ctx.outputPad,
    0,
  );
};
type Call = Parameters<NonNullable<Renderers["renderCall"]>>;
function renderCommand(
  args: Call[0],
  theme: Call[1],
  ctx: Call[2],
  defaultTimeout: number,
  title: string,
  rail: string,
) {
  const timer =
    ctx.durationMs === undefined
      ? ""
      : ` · ${(ctx.durationMs / 1000).toFixed(1)}s`;
  const timeout =
    typeof args?.timeout === "number" ? args.timeout : defaultTimeout;
  const command = stripTerminalSequences(String(args?.command ?? ""));
  const preview = ctx.expanded
    ? command
    : truncateToWidth(command.replaceAll(/\s+/g, " "), 64);
  const text =
    rail +
    theme.fg(ctx.isError ? "error" : "muted", title) +
    `\n│  $ ${preview}` +
    theme.fg("dim", ` · timeout ${timeout}s${timer}`);
  return new Text(text, ctx.outputPad, 0);
}

const intentResult: NonNullable<Renderers["renderResult"]> = (
  result,
  options,
  theme,
  ctx,
) => {
  if (options.isPartial) {
    return new Text("", 0, 0);
  }
  const text = result.content
    .map((p) => (p.type === "text" ? p.text : "[Image]"))
    .join("\n");
  const receipt = splitReceipt(text, result.details);
  const output = stripTerminalSequences(receipt?.output ?? text);
  const state = outcome(ctx.isError, output, receipt);
  const rows = options.expanded || ctx.isError ? output.split("\n") : [];
  const body = options.expanded ? rows : rows.slice(-5);
  if (body.length < rows.length) {
    body.unshift(
      `… +${rows.length - body.length} earlier lines (${ctx.keyText("app.tools.expand")})`,
    );
  }
  return new Text(
    [
      ...body.map((line) => theme.fg("toolOutput", `│    ${line}`)),
      theme.fg(ctx.isError ? "error" : "dim", `╰─ ${state}`),
    ].join("\n"),
    ctx.outputPad,
    0,
  );
};

function callTitle(description: unknown, simple: boolean) {
  if (simple) {
    return purpose(description);
  }
  return stripTerminalSequences(
    typeof description === "string" ? description : "Bash",
  ).replaceAll(/\s+/gu, " ");
}
