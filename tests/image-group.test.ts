import { expect, test } from "bun:test";
import { foldImages, setupImageWindow } from "../src/context/image-window.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { assistant, call, state, stop, user } from "./context-fixture.ts";
import { required } from "./required.ts";

function chart(data: string) {
  return {
    ...user,
    content: [{ type: "image" as const, mimeType: "image/png", data }],
  };
}
const a = chart("QUFB"),
  b = chart("QkJC");
const history = [a, b, stop, user];
function references(messages: typeof history) {
  return (
    JSON.stringify(foldImages(messages, new Map())).match(
      /img-[a-f0-9]{20}-\d+/gu,
    ) ?? []
  );
}
const keys = references(history);

test("groups resolve every member once, at source positions or not at all", () => {
  expect(keys).toHaveLength(2);
  expect(foldImages(history, new Map(), [...keys].reverse())).toEqual(history);
  for (const changed of [
    [a, stop, user],
    [a, a, b, stop, user],
  ]) {
    expect(foldImages(changed, new Map(), keys)).toEqual(
      foldImages(changed, new Map()),
    );
  }
  const pinned = new Map<string, Set<number>>();
  expect(foldImages(history, pinned, [...keys, "absent"])).toEqual(
    foldImages(history, pinned),
  );
});

test("aggregate decoded bytes include every member, boundary inclusive", () => {
  for (const extra of [0, 1]) {
    const big = chart(
      Buffer.alloc(2 * 1024 * 1024 - 3 + extra).toString("base64"),
    );
    const messages = [big, b, stop, user];
    const actual = foldImages(messages, new Map(), references(messages));
    expect(actual).toEqual(extra ? foldImages(messages, new Map()) : messages);
  }
});

async function pending() {
  const command = `pictx image ${keys.join(" ")}`;
  const request = {
    ...assistant,
    content: [{ ...call, arguments: { command } }],
  };
  const manager = state([...history, request]);
  const listeners = hooks();
  let enabled = true,
    aborted = false;
  const images = setupImageWindow(
    api({ on: listeners.on, getActiveTools: () => ["bash"] }),
    () => enabled,
  );
  const ctx = (id: string) =>
    context({
      sessionManager: manager,
      hasUI: true,
      isProjectTrusted: () => true,
      hasPendingMessages: () => false,
      model: { id, input: ["image", "text"] },
      abort: () => {
        aborted = true;
      },
      ui: { notify() {} },
    });
  const controller = new AbortController();
  const reply = await images.offer(
    command,
    call.id,
    ctx("one"),
    controller.signal,
  );
  expect(reply.isError).toBe(false);
  manager.append({
    type: "message",
    message: {
      role: "toolResult",
      toolCallId: call.id,
      toolName: "bash",
      timestamp: 3,
      content: reply.content,
      isError: false,
    },
  });
  return {
    cancel: () => controller.abort(),
    revoke: () => {
      enabled = false;
    },
    aborted: () => aborted,
    send: (id = "one") =>
      listeners.system(manager.buildSessionProjection().messages, ctx(id)),
  };
}

test("pending groups expire on delivery, cancellation or destination change", async () => {
  const ok = await pending();
  expect(JSON.stringify(required(ok.send()))).toContain("QUFB");
  expect(JSON.stringify(required(ok.send()))).not.toMatch(/QUFB|QkJC/u);
  const cancel = await pending();
  cancel.cancel();
  expect(JSON.stringify(required(cancel.send()))).not.toMatch(/QUFB|QkJC/u);
  const switched = await pending();
  expect(JSON.stringify(required(switched.send("two")))).not.toMatch(
    /QUFB|QkJC/u,
  );
  const revoked = await pending();
  revoked.revoke();
  expect(revoked.send()).toBeUndefined();
  expect(revoked.aborted()).toBe(true);
});
