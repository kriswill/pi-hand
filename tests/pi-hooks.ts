import { DEFAULT_COMPACTION_SETTINGS } from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ExtensionEvent,
  ExtensionContext,
  ContextEventResult,
  ExtensionHandler,
  MessageEndEventResult,
} from "@earendil-works/pi-coding-agent";
import { context, testModel } from "./pi-fixture.ts";
import { assistantMessage } from "./messages.ts";
type Event<K extends ExtensionEvent["type"]> = Extract<
  ExtensionEvent,
  { type: K }
>;
type Selected =
  | "context"
  | "context_with_system"
  | "message_end"
  | "message_update"
  | "session_compact"
  | "session_before_compact"
  | "session_shutdown"
  | "agent_start"
  | "agent_settled"
  | "session_start"
  | "session_tree"
  | "model_select"
  | "before_agent_start"
  | "tool_result"
  | "tool_execution_start"
  | "agent_end";
type Registration =
  | {
      [K in Selected]: [K, Registered<K>];
    }[Selected]
  | [Exclude<ExtensionEvent["type"], Selected>, unknown];
type Returned = ReturnType<Registered<"message_end">>;
type Registered<K extends Selected> = ExtensionHandler<
  Event<K>,
  K extends "context" | "context_with_system"
    ? ContextEventResult
    : K extends "message_end"
      ? MessageEndEventResult
      : unknown
>;
type Hook = (params: Payload, ctx: ExtensionContext) => void;
type Finalizer = (message: Message, ctx: ExtensionContext) => Returned;
type Projection = ExtensionHandler<Event<"context">, ContextEventResult>;
type WithSystem = ExtensionHandler<
  Event<"context_with_system">,
  ContextEventResult
>;
type Message = Event<"message_end">["message"];
const finalizer = ([type, change]: Registration): Array<Finalizer> =>
  type === "message_end"
    ? [(message, ctx) => change({ type, message }, ctx)]
    : [];
/** The message as Pi saves it, after all that may change it. */
const finalize = (
  finalizers: ReadonlyArray<Finalizer>,
  message: Message,
  ctx: ExtensionContext,
) =>
  finalizers.reduce((now, change) => {
    const next = change(now, ctx);
    if (next && "then" in next) {
      throw Error("Expected a synchronous change");
    }
    return next?.message ?? now;
  }, message);
type Payload = {
  message?: Event<"message_end">["message"];
  aborted?: boolean;
  // A session that was forked from this file.
  previousSessionFile?: string;
  compactionEntry?: Partial<Event<"session_compact">["compactionEntry"]>;
  systemPromptOptions?: Event<"before_agent_start">["systemPromptOptions"];
  input?: { sessionTitle?: string };
  assistantMessageEvent?: Event<"message_update">["assistantMessageEvent"];
};
export function hooks() {
  const all = new Map<string, Array<Hook>>();
  let project: Projection | undefined;
  let system: WithSystem | undefined;
  const finalizers: Array<Finalizer> = [];
  const on: ExtensionAPI["on"] = (...registration: Registration) => {
    const [name, callback] = registration;
    if (name === "context") {
      project = callback;
    } else if (name === "context_with_system") {
      system = callback;
    } else {
      finalizers.push(...finalizer(registration));
      const listener = dispatch(registration);
      if (listener) {
        all.set(name, [...(all.get(name) ?? []), listener]);
      }
    }
    return () => {
      all.delete(name);
    };
  };
  function fire(name: string, params: Payload = {}, ctx = contextForEvent()) {
    const listeners = all.get(name);
    if (!listeners) {
      throw Error("Missing listener: " + name);
    }
    listeners.forEach((listener) => listener(params, ctx));
  }
  return {
    on,
    fire,
    saved: finalize.bind(null, finalizers),
    maybe(name: string, ctx: ExtensionContext) {
      if (all.has(name)) {
        fire(name, {}, ctx);
      }
    },
    project(messages: Event<"context">["messages"], ctx: ExtensionContext) {
      if (!project) {
        throw Error("Missing context listener");
      }
      return project({ type: "context", messages }, ctx);
    },
    system(
      messages: Event<"context_with_system">["messages"],
      ctx: ExtensionContext,
    ) {
      if (!system) {
        throw Error("Missing system listener");
      }
      const result = system({ type: "context_with_system", messages }, ctx);
      if (result && "then" in result) {
        throw Error("Expected synchronous projection");
      }
      return result;
    },
  };
}
function contextForEvent(): ExtensionContext {
  return context();
}
const started = (previousSessionFile?: string): Event<"session_start"> => ({
  type: "session_start",
  reason: previousSessionFile ? "fork" : "startup",
  previousSessionFile,
});
function dispatch(r: Registration): Hook | undefined {
  const [type, fn] = r;
  switch (type) {
    case "session_start":
      return ({ previousSessionFile: file }, ctx) => fn(started(file), ctx);
    case "session_tree":
      return (_, ctx) => fn({ type, newLeafId: null, oldLeafId: null }, ctx);
    case "session_shutdown":
      return (_, ctx) => fn({ type, reason: "quit" }, ctx);
    case "model_select":
      return (_, ctx) =>
        fn(
          { type, model: testModel(), previousModel: undefined, source: "set" },
          ctx,
        );
    case "session_before_compact":
      return (_, ctx) =>
        fn(
          {
            type,
            reason: "manual",
            willRetry: false,
            branchEntries: [],
            signal: new AbortController().signal,
            preparation: preparation(),
          },
          ctx,
        );
    case "session_compact":
      return ({ compactionEntry }, ctx) =>
        fn(
          {
            type,
            reason: "manual",
            fromExtension: false,
            willRetry: false,
            compactionEntry: {
              type: "compaction",
              id: "last",
              parentId: null,
              timestamp: "",
              summary: "",
              firstKeptEntryId: "first",
              tokensBefore: 0,
              ...compactionEntry,
            },
          },
          ctx,
        );
    default:
      return agentEvent(r);
  }
}
function agentEvent([type, fn]: Registration): Hook | undefined {
  switch (type) {
    default:
      return undefined;
    case "agent_start":
      return (_, ctx) => fn({ type }, ctx);
    case "agent_settled":
      return ({ aborted = false }, ctx) => fn({ type, aborted }, ctx);
    case "agent_end":
      return (_, ctx) => fn({ type, messages: [] }, ctx);
    case "tool_execution_start":
      return (_, ctx) =>
        fn({ type, toolCallId: "call", toolName: "bash", args: {} }, ctx);
    case "message_end":
      return ({ message }, ctx) => {
        if (!message) {
          throw Error("Missing message");
        }
        void fn({ type, message }, ctx);
      };
    case "message_update":
      return ({ assistantMessageEvent }, ctx) => {
        if (!assistantMessageEvent) {
          throw Error("Missing update");
        }
        return fn(
          { type, message: assistantMessage(), assistantMessageEvent },
          ctx,
        );
      };
    case "tool_result":
      return ({ input = {} }, ctx) =>
        fn(
          {
            type,
            input,
            toolCallId: "call",
            toolName: "bash",
            content: [],
            isError: false,
            details: undefined,
          },
          ctx,
        );
    case "before_agent_start":
      return ({ systemPromptOptions }, ctx) =>
        fn(
          {
            type,
            messageType: "user",
            prompt: "",
            systemPrompt: "",
            systemPromptOptions: systemPromptOptions ?? promptOptions(),
          },
          ctx,
        );
  }
}

export function promptOptions(
  fields: Partial<Event<"before_agent_start">["systemPromptOptions"]> = {},
): Event<"before_agent_start">["systemPromptOptions"] {
  return {
    cwd: process.cwd(),
    selectedTools: [],
    hiddenTools: [],
    toolSnippets: {},
    toolGuidelines: {},
    promptGuidelines: [],
    appendSystemPrompt: "",
    sections: {},
    contextFiles: [],
    skills: [],
    ...fields,
  };
}

function preparation(): Event<"session_before_compact">["preparation"] {
  return {
    settings: DEFAULT_COMPACTION_SETTINGS,
    firstKeptEntryId: "first",
    messagesToSummarize: [],
    turnPrefixMessages: [],
    isSplitTurn: false,
    tokensBefore: 0,
    fileOps: {
      read: new Set(),
      written: new Set(),
      edited: new Set(),
    },
  };
}
