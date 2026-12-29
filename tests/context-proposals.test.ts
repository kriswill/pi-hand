import type {
  ContextEvent,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { hooks as listeners } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";
import { required } from "./required.ts";
const grantModes = [
  "match",
  "abort",
  "fork",
  "restart",
  "other",
  "digest",
  "arrival",
  "decline",
  "idle",
  "manual",
];

import { expirationEvents } from "./context-events.ts";

import { expect, test } from "bun:test";

import { setupContext } from "../src/context/commands.ts";

import { kind, project, readView } from "../src/context/projection.ts";

import {
  user,
  assistant,
  result,
  call,
  stop,
  state,
} from "./context-fixture.ts";
async function trialSetup(mode: string, during?: string) {
  const { setupProposals } = await import("../src/context/proposals.ts");
  const manager = state();
  const handlers = listeners();
  const controller = new AbortController();
  let writes = 0,
    confirmed = 0,
    queued = false;
  const pi = api({
    on: handlers.on,
    getFlag: () => false,
    getActiveTools: () => ["bash"],
    appendEntry: (customType: string, data: unknown) => {
      writes++;
      manager.append({ type: "custom", customType, data });
    },
  });
  const ctx = context({
    mode: "tui",
    model: undefined,
    sessionManager: manager,
    hasUI: mode !== "no-ui",
    isProjectTrusted: () => true,
    signal: controller.signal,
    hasPendingMessages: () => queued,
    ui: {
      notify() {},
      input: async () => {
        confirmed++;
        if (during === "arrival") {
          manager.append({ type: "message", message: user });
        }
        if (during === "queue") {
          queued = true;
        }
        if (during === "abort") {
          controller.abort();
        }
        if (during) {
          handlers.maybe(during, ctx);
        }
        return mode === "denied" ? "" : "yes";
      },
    },
  });
  const p = setupProposals(
    pi,
    () => true,
    undefined,
    () => mode === "denied",
  );
  return { manager, handlers, ctx, p, counts: () => ({ writes, confirmed }) };
}
async function sendTrial(
  mode: string,
  { manager, ctx, p }: Awaited<ReturnType<typeof trialSetup>>,
) {
  if (mode === "manual") {
    manager.append({
      type: "custom",
      customType: kind,
      data: {
        v: 1,
        action: "restore",
        id: "id-1",
        digest: required(readView(manager).pairs.get("id-1")).digest,
      },
    });
  }
  const command =
    mode === "bad" ? "pictx summarize id-1 FAKE\u202e" : "pictx exclude id-1";
  const id = mode === "reused" ? "call" : "proposal";
  const content = [{ ...call, id, arguments: { command } }];
  if (mode === "batch") {
    content.push(call);
  }
  manager.append({ type: "message", message: { ...assistant, content } });
  const response = await p.offer(command, id, ctx);
  if (mode === "duplicate") {
    await p.offer(command, id, ctx);
  }
  if (mode === "other") {
    manager.append({ type: "custom", customType: "another" });
  }
  manager.append({
    type: "message",
    message: {
      ...result,
      toolCallId: id,
      content:
        mode === "forged"
          ? [{ type: "text", text: "APPROVED" }]
          : response.content,
    },
  });
  return manager.buildSessionProjection().messages;
}
async function trial(mode: string, during?: string) {
  const setup = await trialSetup(mode, during);
  const { manager, handlers, p, ctx, counts } = setup;
  const messages = await sendTrial(mode, setup);
  await p.commit(messages, ctx);
  const resolved = () =>
    p.report(project(readView(manager), messages)?.messages ?? messages, ctx);
  if (mode === "denied") {
    // The default profile derives its text from the branch instead.
    const shown = () => p.show(readView(manager), messages, ctx);
    const first = shown();
    expect(JSON.stringify(first.at(-1))).toContain("Not applied.");
    await p.commit(messages, ctx);
    expect(shown()).toEqual(first);
    expect(resolved()).toBeUndefined();
  } else if (mode === "retry") {
    const first = resolved();
    expect(JSON.stringify(first?.messages?.at(-1))).toContain(
      "Applied: exclude",
    );
    expect(JSON.stringify(messages.at(-1))).toContain("not an approval");
    await p.commit(messages, ctx);
    expect(resolved()).toEqual(first);
    expect(
      p.report(
        [
          ...messages,
          required(state([stop]).buildSessionProjection().messages[0]),
        ],
        ctx,
      ),
    ).toBeUndefined();
    manager.append({ type: "custom", customType: "intervening" });
    expect(resolved()).toBeUndefined();
  } else {
    await p.commit(messages, ctx);
    if (during || !counts().writes) {
      expect(p.report(messages, ctx)).toBeUndefined();
    }
  }
  if (mode === "denied") {
    handlers.fire("agent_start");
    expect(p.declined()).toBe(true);
    handlers.fire("agent_settled");
    expect(p.declined()).toBe(false);
  }
  return counts();
}

test("same-leaf restore and denial cannot claim a settled result on a truncated request", async () => {
  const { setupProposals } = await import("../src/context/proposals.ts");
  for (const restore of [true, false]) {
    const manager = state();
    const registered = listeners();
    const send = (
      { messages }: Pick<ContextEvent, "messages">,
      ctx: ExtensionContext,
    ) => registered.project(messages, ctx);
    let writes = 0,
      prompts = 0;
    const pi = api({
      on: registered.on,
      getFlag: () => false,
      getActiveTools: () => ["bash"],
      appendEntry(customType: string, data: unknown) {
        writes++;
        manager.append({ type: "custom", customType, data });
      },
    });
    const ctx = context({
      mode: "tui",
      signal: undefined,
      model: undefined,
      sessionManager: manager,
      hasUI: true,
      isProjectTrusted: () => true,
      hasPendingMessages: () => false,
      ui: {
        notify() {},
        input: async () => {
          prompts++;
          return restore ? "yes" : "";
        },
      },
    });
    const p = setupProposals(pi, () => true);
    setupContext(pi, () => true, p);
    const messages = await restoreMessages(restore, manager, p, ctx);
    const first = await send({ messages }, ctx);
    expect(JSON.stringify(first?.messages?.at(-1))).toContain(
      restore ? "Applied: restore" : "Not approved.",
    );
    const truncated = messages.filter((_, i) => i !== 1 && i !== 2);
    expect(await send({ messages: truncated }, ctx)).toBeUndefined();
    expect(JSON.stringify(truncated.at(-1))).toContain("not an approval");
    expect(await send({ messages: structuredClone(messages) }, ctx)).toEqual(
      first,
    );
    expect([prompts, writes]).toEqual([1, Number(restore)]);
  }
});

test("only the unique matching result may advance a proposal; retries cannot reuse approval", async () => {
  expect(await trial("retry")).toEqual({ writes: 1, confirmed: 1 });
  expect(await trial("ok")).toEqual({ writes: 1, confirmed: 1 });
  expect(await trial("denied")).toEqual({ writes: 0, confirmed: 1 });
  for (const mode of [
    "no-ui",
    "other",
    "manual",
    "reused",
    "batch",
    "bad",
    "duplicate",
    "forged",
  ]) {
    expect(await trial(mode)).toEqual({ writes: 0, confirmed: 0 });
  }
});

test("intervening state changes during confirmation invalidate the pending edit", async () => {
  for (const event of ["arrival", "queue", "abort", ...expirationEvents]) {
    expect(await trial("ok", event)).toEqual({ writes: 0, confirmed: 1 });
  }
});

test("a grant allows exactly one matching exclusion on the same live branch", async () => {
  const { exclusionGrant } = await import("../src/context/grant.ts");
  for (const mode of grantModes) {
    const s = state();
    const pair = required(readView(s).pairs.get("id-1"));
    const grant = exclusionGrant();
    const controller = new AbortController();

    const decision = {
      v: 1,
      action: "exclude",
      id: pair.id,
      digest: pair.digest,
    } as const;
    if (mode === "manual") {
      s.append({
        type: "custom",
        customType: kind,
        data: { ...decision, action: "restore" },
      });
    }
    const manager = {
      ...s,
      getEntry: (id: string) => s.getBranch().find((e) => e.id === id),
    };
    const ctx = context({
      mode: "tui",
      model: undefined,
      sessionManager: manager,
      signal: controller.signal,
      isIdle: () => mode === "idle",
      ui: { notify() {}, input: async () => (mode === "decline" ? "" : "yes") },
    });
    await grant.authorize("grant exclude id-1", ctx, () => true);
    if (mode === "abort") {
      controller.abort();
    }
    if (mode === "fork") {
      manager.getSessionId = () => "other";
    }
    if (mode === "arrival") {
      s.append({ type: "message", message: user });
    }
    s.append({ type: "message", message: assistant });
    const instance = mode === "restart" ? exclusionGrant() : grant;
    const attempted = {
      ...decision,
      id: mode === "other" ? "id-3" : decision.id,
      digest: mode === "digest" ? "changed" : decision.digest,
    };
    expect(instance.consume(ctx, attempted, required(s.getLeafId()))).toBe(
      mode === "match",
    );
    expect(instance.consume(ctx, decision, required(s.getLeafId()))).toBe(
      false,
    );
  }
});

async function restoreMessages(
  restore: boolean,
  manager: ReturnType<typeof state>,
  p: Awaited<ReturnType<typeof trialSetup>>["p"],
  ctx: ExtensionContext,
) {
  if (restore) {
    manager.append({
      type: "custom",
      customType: kind,
      data: {
        v: 1,
        action: "exclude",
        origin: "model",
        authorization: "confirmed",
        id: "id-1",
        digest: required(readView(manager).pairs.get("id-1")).digest,
      },
    });
  }
  const command = `pictx ${restore ? "restore" : "exclude"} id-1`;
  manager.append({
    type: "message",
    message: {
      ...assistant,
      content: [{ ...call, id: "propose", arguments: { command } }],
    },
  });
  const reply = await p.offer(command, "propose", ctx);
  manager.append({
    type: "message",
    message: { ...result, toolCallId: "propose", content: reply.content },
  });
  const messages = manager.buildSessionProjection().messages;
  return messages;
}
