import { assistantMessage, tokens } from "./messages.ts";
import { hooks as listeners } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";

import { expect, test } from "bun:test";
import { branchStats } from "../src/accounting.ts";
import { setupMetrics } from "../src/metrics.ts";

const usage = {
  input: 20,
  cacheRead: 60,
  cacheWrite: 20,
  cacheWrite1h: 10,
  output: 12,
  reasoning: 4,
  totalTokens: 112,
  cost: { ...tokens().cost, total: 0.01 },
};
const message = {
  ...assistantMessage(),
  role: "assistant" as const,
  usage,
  stopReason: "stop" as const,
  durationMs: 500,
  content: [{ type: "text" as const, text: "PRIVATE_MARK" }],
};
const entry = {
  id: "entry",
  parentId: null,
  timestamp: "",
  type: "message",
  message,
} as const;
const tool = {
  type: "message" as const,
  message: {
    role: "toolResult" as const,
    toolCallId: "tool",
    toolName: "bash",
    timestamp: 1,
    isError: false,
    durationMs: 80,
    content: [{ type: "text" as const, text: "PRIVATE_MARK" }],
  },
};
const branch = (...entries: Parameters<typeof branchStats>[0]) =>
  branchStats(entries);
test("branch totals include pre-compaction ancestors, summary and auxiliary usage without counting subsets twice", () => {
  const { session, last } = branch(
    entry,
    tool,
    { type: "compaction", usage },
    { type: "usage", usage },
    entry,
  );
  expect(session.describe("session")).toContain(
    "calls 2 (1.00s) · tools 1 (0.08s) · aux 2",
  );
  expect(session.describe("session")).toContain(
    "in 80 · read 240 (60.0%) · write 80 · out 48 · cost ~$0.04",
  );
  expect(last?.describe("call")).toContain(
    "in 20 · read 60 (60.0%) · write 20 · out 12",
  );
  expect(JSON.stringify(session)).not.toContain("PRIVATE_MARK");
  expect(branch().session.describe("session")).toContain("no calls");
});

test("local branch summaries and compactions do not invent auxiliary usage", () => {
  const { session } = branch(
    entry,
    { type: "branch_summary", usage: undefined },
    { type: "compaction", usage: undefined },
  );
  expect(session.extra).toBe(0);
  expect(session.describe("branch")).toContain("cost ~$0.01");
});

test("unknown, partial, zero-priced catalog and explicit billed zero remain distinct", () => {
  const unreported = {
    type: "message" as const,
    message: { role: "assistant" as const, stopReason: "error" as const },
  };
  expect(branch(unreported).session.describe("s")).toContain(
    "calls 1 (?)\n  tokens unknown · cost unknown",
  );
  expect(branch(entry, unreported).session.describe("s")).toContain(
    "partial in 20",
  );
  const priced = (cost: { total: number; totalFromProvider?: boolean }) =>
    branch({ type: "usage", usage: { ...usage, cost } }).session.describe("s");
  expect(priced({ total: 0 })).toContain("cost unknown");
  expect(priced({ total: 0, totalFromProvider: true })).toContain("cost $0");
});

test("one observed run across retry, compaction and queued work; settlement freezes time and branch switches clear it", () => {
  const events = listeners();
  const pi = api({ on: events.on });
  const report = setupMetrics(pi, () => true);
  const ctx = context({
    signal: undefined,
    model: undefined,
    getContextUsage: () => undefined,
    sessionManager: { getBranch: () => [entry] },
  });
  const fire = events.fire;
  fire("agent_start");
  fire("session_compact", { compactionEntry: {} });
  expect(report(ctx)).not.toContain("aux");
  fire("message_end", { message: assistantMessage({ stopReason: "error" }) });
  events.maybe("agent_end", ctx);
  fire("session_compact", { compactionEntry: { usage } });
  for (let i = 0; i < 2; i++) {
    fire("agent_start");
    fire("message_end", {
      message: { role: "user", timestamp: 1, content: "" },
    });
    fire("message_end", entry);
    fire("message_end", tool);
    events.maybe("agent_end", ctx);
  }
  expect(report(ctx)).toContain("Run active");
  fire("agent_settled", { aborted: true });
  expect(report(ctx)).toMatch(
    /Run aborted · [\d.]+s wall · prompts 2 · calls 3 .*tools 2 .*aux 1/,
  );
  expect(report(ctx)).not.toContain("PRIVATE_MARK");
  fire("session_tree");
  expect(report(ctx)).toContain("Run · not observed");
});

test("branch telemetry reports inclusive totals and distinguishes unknown from a zero balance", () => {
  const missing = {
    type: "message" as const,
    message: {
      role: "assistant" as const,
      content: [{ type: "text" as const, text: "NEVER_SEND" }],
    },
  };
  expect(
    branch(entry, tool, { type: "compaction", usage }).session.snapshot(),
  ).toBe(
    "branch in 200 (cached 120, written 40) out 24 | cost ~$0.02 | work 0.58s",
  );
  expect(branch(missing).session.snapshot()).toBe(
    "branch tokens ? | cost ? | work ?",
  );
  expect(branch(entry, missing).session.snapshot()).toBe(
    "branch partial in 100 (cached 60, written 20) out 12 | cost ? | work ?",
  );
  expect(
    branch({
      type: "usage",
      usage: { ...usage, cost: { total: 0, totalFromProvider: true } },
    }).session.snapshot(),
  ).toContain("cost $0 |");
});

test("unpriced drafts preserve the known branch subtotal without implying a free request", () => {
  const missing = {
    type: "usage" as const,
    kind: "summary-draft",
    usage: tokens(),
  };
  const paid = { ...missing, usage };
  const { session } = branch(entry, missing, paid, missing);
  expect(session.describe("branch")).toContain(
    "partial in 40 · read 120 (60.0%) · write 40 · out 24 · cost ~$0.02 + 2 unreported",
  );
  expect(session.snapshot()).toContain(
    "branch partial in 200 (cached 120, written 40) out 24 | cost ~$0.02 + 2 unreported |",
  );
  const only = branch(missing).session;
  expect(only.describe("branch")).toContain("tokens unknown · cost unknown");
  expect(only.snapshot()).toContain("cost ? |");
  const free = {
    ...missing,
    usage: { ...tokens(), cost: { total: 0, totalFromProvider: true } },
  };
  expect(branch(free, missing).session.snapshot()).toContain(
    "cost $0 + 1 unreported |",
  );
  expect(branch(entry, free).session.snapshot()).toContain("cost ~$0.01 |");
  expect(
    branch(entry, missing, { ...missing, kind: "other" }).session.snapshot(),
  ).toContain("cost ? |");
});
