import { labeledReceipt } from "./intent.ts";
import { showCommand, showImage } from "./show-image.ts";
import { askCommand, askUser } from "./question.ts";
import { present } from "./values.ts";
import { publish } from "./client-channel.ts";
import {
  createBashToolDefinition,
  createLocalBashOperations,
} from "@earendil-works/pi-coding-agent";
import type {
  BashToolDetails,
  ToolDefinition,
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import type { activity, Row } from "./tool-view.ts";
import { compactBash } from "./tool-view.ts";
import { ShellOutput } from "./output.ts";
import { shellOnly } from "./profile.ts";

import { reserved } from "./context/inventory.ts";
import type { Helper } from "./context/pictx.ts";
import type { Before } from "./context/previous.ts";
import { withLine } from "./notes.ts";

const defaultTimeout = 120;
const parameters = Type.Object({
  description: Type.String({
    description:
      "Briefly describe the action in plain words in the person's language. Don't repeat the command.",
    minLength: 1,
    maxLength: 160,
    pattern: "\\S",
  }),
  command: Type.String({ description: "Bash command to execute" }),
  timeout: Type.Optional(
    Type.Number({
      description: `Timeout in seconds (default ${defaultTimeout}, maximum 3600)`,
      minimum: 0.001,
      maximum: 3600,
    }),
  ),
});

export type BashParameters = typeof parameters;

type NativeCall = NonNullable<
  ReturnType<typeof createBashToolDefinition>["renderCall"]
>;
export type Bash = ToolDefinition<
  BashParameters,
  | (BashToolDetails & {
      piHandSeparator?: number;
      piHandReceipt?: ReturnType<
        typeof labeledReceipt
      >["details"]["piHandReceipt"];
      piHandQuestion?: 1;
      piHandShow?: 1;
      /** Nothing ran and nothing was edited: see context/previous.ts. */
      piHandRefused?: 1;
      /** For the model only: see notes.ts. */
      piHandNote?: string;
    })
  | undefined,
  Row & Parameters<NativeCall>[2]["state"]
>;
export interface DevCommand {
  /** The whole first word of a command. */
  names: ReadonlyArray<string>;
  hint: string;
  enabled: (ctx: ExtensionContext) => boolean;
  run: (
    name: string,
    input: string,
    ctx: ExtensionContext,
    signal?: AbortSignal,
  ) => ReturnType<Bash["execute"]>;
  workspace?: (
    pi: ExtensionAPI,
    allowed: (ctx: ExtensionContext) => boolean,
  ) => Workspace;
}
// Compiles an edited copy to an ordinary proposal command, never an approval.
export interface Workspace {
  declined: () => boolean;
  pending: () => boolean;
  compile: (command: string, ctx: ExtensionContext) => string;
  route: (next: Helper, propose: Helper) => Helper;
}
type BashHost = Pick<
  ExtensionAPI,
  "getSettings" | "getActiveTools" | "setActiveTools"
> & { registerTool(tool: Bash): void };
export function registerBash(
  pi: BashHost,
  cwd: string,
  group?: ReturnType<typeof activity>,
  completed?: (id: string) => void,
  helper?: Helper,
  canReload?: (ctx: ExtensionContext) => boolean,
  extra?: DevCommand,
  questions?: (ctx: ExtensionContext) => boolean,
  simple = false,
  previous?: Before,
) {
  const builtin = createBashToolDefinition(cwd);
  const schema = bashSchema(simple);
  const tool: Bash = {
    name: "bash",
    label: "Bash",
    parameters: schema,
    description: simple
      ? "Bash in the working directory. Independent checks can be separate calls in one turn, each with its own purpose. One script or pipeline gives one combined result and status. Run edits and recall alone."
      : "Run Bash in the working directory. Returns combined output, status and elapsed time. Long output shows both ends and a local file path when saved.",
    promptSnippet: builtin.promptSnippet,
    promptGuidelines: builtin.promptGuidelines,
    renderCall(args, theme, ctx) {
      const description =
        typeof args.description === "string" ? args.description : "Bash";
      const command = ctx.expanded
        ? `${description}\n${args.command ?? ""}`
        : description;
      return present(builtin.renderCall)(
        { command, timeout: args.timeout },
        theme,
        ctx,
      );
    },
    renderResult: builtin.renderResult,
    ...(group ? compactBash(defaultTimeout, group, simple) : null),
    execute: executor(
      pi,
      cwd,
      completed,
      helper,
      canReload,
      extra,
      questions,
      simple,
      previous,
    ),
  };
  pi.registerTool(tool);
  return configure(pi, tool, schema);
}
function bashSchema(simple: boolean) {
  return simple
    ? Type.Object({
        ...parameters.properties,
        description: Type.String({
          description:
            "Short purpose or question in the person’s language, not the command or a predicted answer.",
          minLength: 1,
          maxLength: 160,
          pattern: "\\S",
        }),
      })
    : parameters;
}
const withPrevious = (description: string) =>
  description.replace(
    /\.$/u,
    ", except `pictx drop` and `pictx keep TEXT`: a command can start with them. Under keep the command is what stands below the line `pictx run`.",
  );
/** What can change until the first request: a field for the title, and two actions named. */
function configure(pi: BashHost, tool: Bash, schema: BashParameters) {
  let active = { titles: false, previous: false };
  return (titles: boolean, previous: boolean) => {
    if (active.titles === titles && active.previous === previous) {
      return;
    }
    // Pi refreshes the entire registry on registration, reactivating every
    // --tools match. Preserve the pre-refresh selection, even if Bash is off.
    const selected = shellOnly(pi.getActiveTools());
    pi.registerTool({
      ...tool,
      description: previous ? withPrevious(tool.description) : tool.description,
      parameters: titles
        ? Type.Object({
            ...schema.properties,
            sessionTitle: Type.Optional(
              Type.String({
                description:
                  "On the first needed Bash call, give this session a short topic in the user’s language (≤60 characters, no secrets or paths). Revise only when the topic changes substantially. Never call Bash just to name a session.",
              }),
            ),
          })
        : schema,
    });
    pi.setActiveTools(selected);
    active = { titles, previous };
  };
}

function developmentCommand(
  command: string,
  extra: DevCommand | undefined,
  ctx: ExtensionContext,
  canReload: ((ctx: ExtensionContext) => boolean) | undefined,
  signal?: AbortSignal,
): ReturnType<Bash["execute"]> | undefined {
  if (canReload && command.trim() === "pi-hand:reload") {
    return Promise.resolve(reload(ctx, canReload, signal));
  }
  const name = /^pi-hand:[a-z]+(?![\w-])/u.exec(command.trimStart())?.[0];
  if (extra && name && extra.names.includes(name)) {
    if (!signal?.aborted && canReload?.(ctx) && extra.enabled(ctx)) {
      return extra.run(
        name,
        command.trimStart().slice(name.length).trim(),
        ctx,
        signal,
      );
    }
    return Promise.resolve({
      content: [
        { type: "text" as const, text: "Development command unavailable." },
      ],
      details: undefined,
      isError: true,
    });
  }
  return undefined;
}
function interactive(
  command: string,
  ctx: ExtensionContext,
  allowed: ((ctx: ExtensionContext) => boolean) | undefined,
  timeout: number,
  signal?: AbortSignal,
) {
  if (showCommand.test(command.trimStart())) {
    return showImage(command, ctx, allowed, signal);
  }
  if (askCommand.test(command.trimStart())) {
    return askUser(command, ctx, allowed, timeout, signal);
  }
  return undefined;
}
const discover = (
  command: string,
  helper: Helper | undefined,
  id: string,
  ctx: ExtensionContext,
  signal?: AbortSignal,
) =>
  reserved(command)
    ? helper?.(command.trimStart(), id, ctx, signal)
    : undefined;
/** The result of a command that the shell has run. */
function finished(
  { body, details }: ReturnType<typeof receipt>,
  isError: boolean,
  note: string | undefined,
) {
  return {
    content: [{ type: "text" as const, text: body }],
    details: note ? withLine(details, note) : details,
    isError,
  };
}
function executor(
  pi: BashHost,
  cwd: string,
  completed?: (id: string) => void,
  helper?: Helper,
  canReload?: (ctx: ExtensionContext) => boolean,
  extra?: DevCommand,
  questions?: (ctx: ExtensionContext) => boolean,
  simple = false,
  previous?: Before,
): Bash["execute"] {
  return async (
    id,
    { command: whole, description, timeout = defaultTimeout },
    signal,
    update,
    ctx,
  ) => {
    const before = previous?.(whole, id, ctx, signal) ?? {
      command: whole,
    };
    if ("text" in before) {
      const { text, isError, refused } = before;
      const details = refused ? { piHandRefused: 1 as const } : undefined;
      return { content: [{ type: "text", text }], details, isError };
    }
    const { command } = before;
    const own =
      interactive(command, ctx, questions, timeout, signal) ??
      developmentCommand(command, extra, ctx, canReload, signal) ??
      discover(command, helper, id, ctx, signal);
    if (own) {
      return own;
    }
    const start = performance.now();
    const { tool, output } = shell(pi, cwd);
    const { status, isError } = await ended(() =>
      tool.execute(id, { command, timeout }, signal, update, ctx),
    );
    const aborted = signal?.aborted;
    const shown = receipt(output.finish(aborted), start, status, {
      simple,
      description,
    });
    if (!aborted) {
      completed?.(id);
    }
    return finished(shown, isError, before.note);
  };
}
/** How a command ended, in the words of its receipt. */
async function ended(run: () => Promise<{ structuredContent?: unknown }>) {
  try {
    const code = exitCode((await run()).structuredContent);
    return { status: `Exit code: ${code}`, isError: code !== 0 };
  } catch (error) {
    const status = error instanceof Error ? error.message : String(error);
    return { status, isError: true };
  }
}
function reload(
  ctx: ExtensionContext,
  canReload: (ctx: ExtensionContext) => boolean,
  signal?: AbortSignal,
) {
  const accepted = !signal?.aborted && canReload(ctx);
  if (accepted) {
    publish(ctx.ui, {
      kind: "reload",
      value: ctx.sessionManager.getSessionId(),
    });
  }
  return {
    content: [
      {
        type: "text" as const,
        text: accepted
          ? "Reload queued for when idle. Finish this turn; no further call is needed."
          : "Reload unavailable for this session.",
      },
    ],
    details: undefined,
    isError: !accepted,
  };
}
function shell(pi: BashHost, cwd: string) {
  const { shellPath, shellCommandPrefix } = pi.getSettings();
  const local = createLocalBashOperations({ shellPath });
  const output = new ShellOutput();
  // Let Pi construct the spawn context and handle termination. Divert the
  // stream before its accumulator so there is only one overflow artifact.
  const tool = createBashToolDefinition(cwd, {
    commandPrefix: shellCommandPrefix,
    operations: {
      exec: (cmd, dir, options) =>
        local.exec(cmd, dir, {
          ...options,
          onData: (chunk) => output.append(chunk),
        }),
    },
  });
  return { tool, output };
}
function exitCode(data: unknown) {
  if (
    !data ||
    typeof data !== "object" ||
    !("exit_code" in data) ||
    typeof data.exit_code !== "number"
  ) {
    throw new Error("Missing Bash exit code");
  }
  return data.exit_code;
}

function receipt(
  result: ReturnType<ShellOutput["finish"]>,
  start: number,
  status: string,
  { simple, description }: { simple: boolean; description: string },
) {
  const { text, path, error } = result;
  const elapsed = ((performance.now() - start) / 1000).toFixed(3);
  const artifact = path
    ? `Full output: ${path}`
    : error
      ? `Could not save full output: ${error}`
      : "";
  if (simple) {
    return labeledReceipt(
      [text, artifact].filter(Boolean).join("\n\n"),
      description,
      `${status} · ${elapsed}s`,
      !!path || !!error,
    );
  }
  const body = [text, artifact, `${status} · ${elapsed}s`]
    .filter(Boolean)
    .join("\n\n");
  // Preserve provider text exactly. Only the standalone display may share
  // the output's trailing newline with the separator we add here.
  const details = text.endsWith("\n")
    ? { piHandSeparator: text.length }
    : undefined;
  return { body, details };
}
