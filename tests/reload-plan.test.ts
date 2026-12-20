import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { fixture, state } from "./session-fixture.ts";
import { reloadPlan } from "../tui/launch.ts";
import { options } from "../tui/options.ts";

for (const [kind, args, extra] of [
  ["explicit", ["--session", "saved.jsonl"], {}],
  ["named", [], { sessionName: "named" }],
  ["populated", [], { messageCount: 1 }],
] as const) {
  test(`reload binds ${kind} session identity for startup and late-draft reconnect`, () => {
    const snapshot = { ...state.data, sessionFile: "saved.jsonl", ...extra };
    const plan = reloadPlan(options([...args]), snapshot);
    expect(plan.args.slice(-2)).toEqual(["--session", resolve("saved.jsonl")]);
    expect(plan.id).toBe(snapshot.sessionId);
    for (const boot of [true, false]) {
      const { client, sync, restart } = fixture(boot ? plan.id : undefined);
      try {
        if (!boot) {
          client.config.resumeId = plan.id;
        }
        sync.refresh(true);
        expect(() =>
          sync.response({
            ...state,
            data: { ...snapshot, sessionId: "other" },
          }),
        ).toThrow("different session");
        expect(client.session.ready).toBe(false);
      } finally {
        restart.reload?.close();
      }
    }
  });
}
test("fresh launch with a lazy file remains empty and eligible for login", () => {
  const plan = reloadPlan(options([]), {
    ...state.data,
    sessionFile: "lazy.jsonl",
  });
  expect(plan.args).not.toContain("--session");
  expect(plan.id).toBe("empty");
});
