import { required } from "./required.ts";
import { assistantMessage } from "./messages.ts";
import { promptOptions, hooks as listeners } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";

import { expect, test } from "bun:test";
import type { ContextEvent } from "@earendil-works/pi-coding-agent";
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
  const first = required(withFeedback(messages, "owned", usage));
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
    withFeedback([...messages, required(messages[0])], "owned", unused),
  ).toBeUndefined();
  const last = required(messages[1]);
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
  const handlers = listeners();
  let enabled = false,
    requested = true;
  const feedback = setupFeedback(
    api({
      registerFlag() {},
      getFlag: () => requested,
      on: handlers.on,
    }),
    () => enabled,
  );
  const project = () =>
    handlers.project(messages, context({ getContextUsage: usage }));
  feedback.completed("owned");
  expect(project()).toBeUndefined();
  enabled = true;
  requested = false;
  feedback.completed("owned");
  expect(project()).toBeUndefined();
  requested = true;
  expect(project()).toBeUndefined();
  feedback.completed("owned");
  handlers.fire("message_end", {
    message: assistantMessage({ stopReason: "error" }),
  });
  expect(project()).toBeDefined();
  handlers.fire("message_end", {
    message: assistantMessage({
      content: [{ type: "toolCall", name: "bash", id: "owned", arguments: {} }],
    }),
  });
  // A rejected call has the same ID, but did not enter the executor again.
  const rejected = {
    role: "toolResult" as const,
    toolName: "bash",
    toolCallId: "owned",
    timestamp: 2,
    isError: true,
    content: [{ type: "text" as const, text: "Rejected" }],
  };
  expect(
    handlers.project([rejected], context({ getContextUsage: usage })),
  ).toBeUndefined();
  for (const event of [
    "session_start",
    "session_tree",
    "session_compact",
    "agent_settled",
  ]) {
    feedback.completed("owned");
    expect(project()).toBeDefined();
    handlers.fire(event, {});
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
  const result = required(project()?.messages);
  expect(result.slice(0, -1)).toEqual(original);
  const tail = required(result.at(-1));
  if (tail.role !== "system") {
    throw Error("Expected system feedback");
  }
  expect(tail.content).toContain("turn 1 | context ? |");
  expect(required(project()?.messages)).toHaveLength(4);
  verifyCompaction(state);
  expect(tail.content).toContain("elapsed ? |");
  verifyOverrides(state);
});
async function telemetryFixture() {
  const { setupTelemetry } = await import("../src/telemetry.ts");
  const handlers = listeners();
  const settings = {
    enabled: false,
    requested: true,
    trusted: true,
    compatible: true,
  };
  const telemetry = setupTelemetry(
    api({
      registerFlag() {},
      getFlag: () => settings.requested,
      on: handlers.on,
    }),
    () => settings.enabled,
    false,
  );
  const head = { role: "system" as const, content: "STATIC", timestamp: 1 };
  const original = [head, ...messages];
  const project = () =>
    handlers.system(
      original,
      context({
        isProjectTrusted: () => settings.trusted,
        model: {
          compat: { supportsMidConvoSystemMessages: settings.compatible },
        },
        getContextUsage: emptyUsage,
        sessionManager: { getBranch: () => [], getHeader: () => null },
      }),
    );
  const compact = () =>
    handlers.fire(
      "session_compact",
      { compactionEntry: { tokensBefore: 900 } },
      context({
        isProjectTrusted: () => settings.trusted,
        model: {
          compat: { supportsMidConvoSystemMessages: settings.compatible },
        },
        getContextUsage: emptyUsage,
        sessionManager: {
          buildSessionProjection: () => ({
            messages: [head],
            entries: [],
            thinkingLevel: "off",
            model: null,
          }),
        },
      }),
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
  const tail = () => JSON.stringify(required(project()?.messages).at(-1));
  compact();
  expect(tail()).toContain(
    "manual; before ~900/1000 (90.0%); saved projection after ~2/1000 (0.2%)",
  );
  expect(tail()).not.toContain("context compacted");
  for (const event of ["session_tree", "session_start"]) {
    compact();
    handlers.fire(event, {});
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
  handlers.fire("session_start", {});
}
function verifyOverrides({
  handlers,
  project,
  settings,
  telemetry,
}: TelemetryFixture) {
  settings.requested = false;
  const start = (systemPromptOptions: { forceSystemPrompt?: string }) =>
    handlers.fire("before_agent_start", {
      systemPromptOptions: promptOptions(systemPromptOptions),
    });
  start({ forceSystemPrompt: "FIXED" });
  telemetry.set(true);
  expect(project()).toBeUndefined();
  start({});
  settings.trusted = false;
  expect(project()).toBeUndefined();
  settings.trusted = true;
  expect(project()).toBeDefined();
  handlers.fire("session_tree", {});
  expect(project()).toBeDefined();
  handlers.fire("session_start", {});
  expect(project()).toBeUndefined();
  settings.requested = true;
  telemetry.set(false);
  expect(project()).toBeUndefined();
  handlers.fire("session_start", {});
  expect(project()).toBeDefined();
}

function emptyUsage() {
  return { tokens: null, percent: null, contextWindow: 1000 };
}
