import { piDouble } from "./pi-double.ts";
import { expect, test } from "bun:test";
import type {
  ContextEvent,
  ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { setupFeedback, withFeedback } from "../src/feedback.ts";

const unexpected = (): never => {
  throw new Error("unexpected guidance");
};
const unused = (): never => {
  throw new Error("should not request a projection");
};

type Messages = ContextEvent["messages"];
const messages: Messages = [
  { role: "user", content: "USER_MARK", timestamp: 1 },
  {
    role: "toolResult",
    toolName: "bash",
    toolCallId: "owned",
    isError: false,
    timestamp: 2,
    content: [{ type: "text", text: "RESULT_MARK" }],
  },
];
const usage = () => ({ tokens: 123, contextWindow: 1000, percent: 12.3 });

test("retry builds the same suffix from the unmodified call and leaves the prefix alone", () => {
  const first = withFeedback(messages, "owned", usage)!;
  expect(first.messages[0]).toBe(messages[0]);
  expect(first.messages[1]).toMatchObject({
    role: "toolResult",
    content: [
      {
        type: "text",
        text: "RESULT_MARK\n\n[pi-hand: context ~123/1000 tokens]",
      },
    ],
  });
  expect(withFeedback(messages, "owned", usage)).toEqual(first);
  expect(JSON.stringify(messages)).not.toContain("pi-hand");
});

test("skip unknown estimates and unrelated, multimodal or steered tails", () => {
  for (const tokens of [null, -1, Number.NaN, Infinity, 1.5]) {
    expect(
      withFeedback(messages, "owned", () => ({ ...usage(), tokens })),
    ).toBeUndefined();
  }
  expect(withFeedback(messages, "owned", () => undefined)).toBeUndefined();
  expect(
    withFeedback(messages, "owned", () => ({ ...usage(), contextWindow: 0 })),
  ).toBeUndefined();

  expect(withFeedback(messages, "other", unused)).toBeUndefined();
  expect(
    withFeedback([...messages, messages[0]!], "owned", unused),
  ).toBeUndefined();
  const last = messages[1]!;
  if (last.role !== "toolResult") {
    throw new Error("bad fixture");
  }
  expect(
    withFeedback([{ ...last, toolName: "other" }], "owned", unused),
  ).toBeUndefined();
  expect(
    withFeedback(
      [
        {
          ...last,
          content: [
            ...last.content,
            { type: "image", mimeType: "image/png", data: "" },
          ],
        },
      ],
      "owned",
      unused,
    ),
  ).toBeUndefined();
});

test("both flags required; branch, session, compaction and settle clear eligibility", () => {
  const handlers = new Map<
    string,
    (event: object, ctx?: object) => object | undefined
  >();
  let enabled = false,
    requested = true;
  const feedback = setupFeedback(
    piDouble<ExtensionAPI>({
      registerFlag() {},
      getFlag: () => requested,
      on: handlers.set.bind(handlers),
    }),
    () => enabled,
  );
  const project = () =>
    handlers.get("context")!({ messages }, { getContextUsage: usage });
  feedback.completed("owned");
  expect(project()).toBeUndefined();
  enabled = true;
  requested = false;
  feedback.completed("owned");
  expect(project()).toBeUndefined();
  requested = true;
  expect(project()).toBeUndefined();
  feedback.completed("owned");
  handlers.get("message_end")!({
    message: { role: "assistant", stopReason: "error", content: [] },
  });
  expect(project()).toBeDefined();
  handlers.get("message_end")!({
    message: {
      role: "assistant",
      content: [{ type: "toolCall", name: "bash", id: "owned", arguments: {} }],
    },
  });
  // A rejected call has the same ID, but did not enter the executor again.
  const rejected = {
    ...messages[1],
    isError: true,
    content: [{ type: "text", text: "Rejected" }],
  };
  expect(
    handlers.get("context")!(
      { messages: [rejected] },
      { getContextUsage: usage },
    ),
  ).toBeUndefined();
  for (const event of [
    "session_start",
    "session_tree",
    "session_compact",
    "agent_settled",
  ]) {
    feedback.completed("owned");
    expect(project()).toBeDefined();
    handlers.get(event)!({});
    expect(project()).toBeUndefined();
  }
});

test("unknown estimates cannot invoke guidance or spend a reminder", () => {
  expect(
    withFeedback(
      messages,
      "owned",
      () => ({ ...usage(), tokens: null }),
      unexpected,
    ),
  ).toBeUndefined();
  expect(
    withFeedback(messages, "owned", () => undefined, unexpected),
  ).toBeUndefined();
});

test("per-call telemetry respects the launch setting, trust and adapter support; unknown fields stay unknown", async () => {
  const state = await telemetryFixture();
  const { project, original, settings } = state;
  expect(project()).toBeUndefined();
  settings.enabled = true;
  settings.requested = false;
  expect(project()).toBeUndefined();
  settings.requested = true;
  settings.trusted = false;
  expect(project()).toBeUndefined();
  settings.trusted = true;
  settings.compatible = false;
  expect(project()).toBeUndefined();
  settings.compatible = true;
  const result = project()!.messages;
  expect(result.slice(0, -1)).toEqual(original);
  expect(result.at(-1)).toMatchObject({
    role: "system",
    content: expect.stringContaining("turn 1 | context ? |"),
  });
  expect(project()!.messages).toHaveLength(4);
  verifyCompaction(state);
  expect(result.at(-1)).toMatchObject({
    content: expect.stringContaining("elapsed ? |"),
  });
  verifyOverrides(state);
});
async function telemetryFixture() {
  const { setupTelemetry } = await import("../src/telemetry.ts");
  const handlers = new Map<
    string,
    (event: object, ctx: object) => { messages: Messages } | undefined
  >();
  const settings = {
    enabled: false,
    requested: true,
    trusted: true,
    compatible: true,
  };
  const telemetry = setupTelemetry(
    piDouble<ExtensionAPI>({
      registerFlag() {},
      getFlag: () => settings.requested,
      on: handlers.set.bind(handlers),
    }),
    () => settings.enabled,
    false,
  );
  const head = { role: "system" as const, content: "STATIC", timestamp: 1 };
  const original = [head, ...messages];
  const project = () =>
    handlers.get("context_with_system")!(
      { messages: original },
      {
        isProjectTrusted: () => settings.trusted,
        model: {
          compat: { supportsMidConvoSystemMessages: settings.compatible },
        },
        getContextUsage: () => ({ tokens: null, contextWindow: 1000 }),
        sessionManager: { getBranch: () => [], getHeader: () => null },
      },
    );
  const compact = () =>
    handlers.get("session_compact")!(
      { reason: "manual", compactionEntry: { tokensBefore: 900 } },
      {
        isProjectTrusted: () => settings.trusted,
        model: {
          compat: { supportsMidConvoSystemMessages: settings.compatible },
        },
        getContextUsage: () => ({ tokens: null, contextWindow: 1000 }),
        sessionManager: {
          buildSessionProjection: () => ({ messages: [head] }),
        },
      },
    );
  return { handlers, project, original, settings, compact, telemetry };
}
type TelemetryFixture = Awaited<ReturnType<typeof telemetryFixture>>;
function verifyCompaction({
  handlers,
  project,
  settings,
  compact,
  telemetry,
}: TelemetryFixture) {
  const tail = () => JSON.stringify(project()!.messages.at(-1));
  compact();
  expect(tail()).toContain(
    "manual; before ~900/1000 (90.0%); saved projection after ~2/1000 (0.2%)",
  );
  expect(tail()).not.toContain("context compacted");
  for (const event of ["session_tree", "session_start"]) {
    compact();
    handlers.get(event)!({}, {});
    expect(tail()).not.toContain("context compacted");
  }
  compact();
  telemetry.set(false);
  telemetry.set(true);
  expect(tail()).not.toContain("context compacted");
  compact();
  settings.compatible = false;
  expect(project()).toBeUndefined();
  settings.compatible = true;
  expect(tail()).not.toContain("context compacted");
  handlers.get("session_start")!({}, {});
}
function verifyOverrides({
  handlers,
  project,
  settings,
  telemetry,
}: TelemetryFixture) {
  settings.requested = false;
  const start = (systemPromptOptions: object) =>
    handlers.get("before_agent_start")!({ systemPromptOptions }, {});
  start({ forceSystemPrompt: "FIXED" });
  telemetry.set(true);
  expect(project()).toBeUndefined();
  start({});
  settings.trusted = false;
  expect(project()).toBeUndefined();
  settings.trusted = true;
  expect(project()).toBeDefined();
  handlers.get("session_tree")!({}, {});
  expect(project()).toBeDefined();
  handlers.get("session_start")!({}, {});
  expect(project()).toBeUndefined();
  settings.requested = true;
  telemetry.set(false);
  expect(project()).toBeUndefined();
  handlers.get("session_start")!({}, {});
  expect(project()).toBeDefined();
}
