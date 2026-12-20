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
import type { activity } from "./tool-view.ts";
import { compactBash } from "./tool-view.ts";
import { ShellOutput } from "./output.ts";
import { shellOnly } from "./profile.ts";

import { reserved } from "./context/inventory.ts";
import type { Helper } from "./context/pictx.ts";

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

export function registerBash(
  pi: ExtensionAPI,
  cwd: string,
  group?: ReturnType<typeof activity>,
  completed?: (id: string) => void,
  helper?: Helper,
  canReload?: (ctx: ExtensionContext) => boolean,
) {
  const builtin = createBashToolDefinition(cwd);
  const tool: ToolDefinition<BashParameters, BashToolDetails | undefined> = {
    name: "bash",
    label: "Bash",
    parameters,
    description:
      "Run Bash in the working directory. Returns combined output, status and elapsed time. Long output shows both ends and a local file path when saved.",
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
    ...(group ? compactBash(defaultTimeout, group) : {}),
    async execute(
      id,
      { command, timeout = defaultTimeout },
      signal,
      update,
      ctx,
    ) {
      if (canReload && command.trim() === "pi-hand:reload") {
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
              type: "text",
              text: accepted
                ? "Reload queued for when idle. Finish this turn; no further call is needed."
                : "Reload unavailable for this session.",
            },
          ],
          details: undefined,
          isError: !accepted,
        };
      }
      if (helper && reserved(command)) {
        return helper(command.trimStart(), id, ctx, signal);
      }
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
      const start = performance.now();
      let status: string;
      let isError = true;
      try {
        const result = await tool.execute(
          id,
          { command, timeout },
          signal,
          update,
          ctx,
        );
        const data = result.structuredContent;
        if (
          !data ||
          typeof data !== "object" ||
          !("exit_code" in data) ||
          typeof data.exit_code !== "number"
        ) {
          throw new Error("Missing Bash exit code");
        }
        const code = data.exit_code;
        status = `Exit code: ${code}`;
        isError = code !== 0;
      } catch (error) {
        status = error instanceof Error ? error.message : String(error);
      }
      const { text, path, error } = output.finish(signal?.aborted);
      const elapsed = ((performance.now() - start) / 1000).toFixed(3);
      const artifact = path
        ? `Full output: ${path}`
        : error
          ? `Could not save full output: ${error}`
          : "";
      const body = [text, artifact, `${status} · ${elapsed}s`]
        .filter(Boolean)
        .join("\n\n");
      if (!signal?.aborted) {
        completed?.(id);
      }
      return {
        content: [{ type: "text", text: body }],
        details: undefined,
        isError,
      };
    },
  };
  pi.registerTool(tool);
  let active = false;
  return (titles: boolean) => {
    if (active === titles) {
      return;
    }
    // Pi refreshes the entire registry on registration, reactivating every
    // --tools match. Preserve the pre-refresh selection, even if Bash is off.
    const selected = shellOnly(pi.getActiveTools());
    pi.registerTool({
      ...tool,
      parameters: titles
        ? Type.Object({
            ...parameters.properties,
            sessionTitle: Type.Optional(
              Type.String({
                description:
                  "On the first needed Bash call, give this session a short topic in the user’s language (≤60 characters, no secrets or paths). Revise only when the topic changes substantially. Never call Bash just to name a session.",
              }),
            ),
          })
        : parameters,
    });
    pi.setActiveTools(selected);
    active = titles;
  };
}
