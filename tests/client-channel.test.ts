import { test, expect } from "bun:test";
import { publish, readStatus } from "../src/client-channel.ts";
import { fixture } from "./session-fixture.ts";

test("all six signals use the established status keys and round-trip through Pi strings", () => {
  for (const [name, signal] of [
    ["auth", { kind: "auth", value: "configured" }],
    ["account", { kind: "account", value: "Local" }],
    ["mcp", { kind: "mcp", value: "0" }],
    ["dev-reload", { kind: "reload", value: "session" }],
    ["workspace", { kind: "workspace", value: { id: "a", cwd: "cwd" } }],
    [
      "edit-v1",
      {
        kind: "edit",
        value: { actor: "model", before: 42, after: 10, window: 100 },
      },
    ],
    ["workspace", { kind: "workspace", value: undefined }],
  ] as const) {
    const calls: Array<unknown> = [];
    publish(
      {
        setStatus(key, text) {
          calls.push([key, readStatus(key, text)]);
        },
      },
      signal,
    );
    expect(calls).toEqual([[`pi-hand:${name}`, signal]]);
  }
});
test("invalid workspace status revokes trust and unrelated extension statuses remain visible", () => {
  const { events, session } = fixture();
  const send = (statusKey: string, statusText?: string) =>
    events.receive({
      type: "extension_ui_request",
      id: "1",
      method: "setStatus",
      statusKey,
      statusText,
    });
  for (const invalid of [
    undefined,
    "{",
    '{"id":42}',
    '{"id":"a","cwd":"cwd","extra":1}',
  ]) {
    send("pi-hand:workspace", '{"id":"a","cwd":"cwd"}');
    expect(session.trustedSession?.id).toBe("a");
    send("pi-hand:workspace", invalid);
    expect(session.trustedSession).toBeUndefined();
  }
  send("other", "ready");
  expect(session.statuses.get("other")).toBe("ready");
  send("other");
  expect(session.statuses.has("other")).toBe(false);
});
