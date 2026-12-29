import { expect, test } from "bun:test";
import { join } from "node:path";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { afterAll } from "bun:test";

import { fixture, state } from "./session-fixture.ts";
import { reloadPlan, resumeFlags } from "../tui/launch.ts";
import { options } from "../tui/options.ts";

const root = mkdtempSync(join(tmpdir(), "reload-plan-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const saved = join(root, "saved.jsonl");
writeFileSync(
  saved,
  JSON.stringify({ type: "session", id: state.data.sessionId, cwd: root }) +
    "\n",
);
const lazy = join(root, "lazy.jsonl");
for (const [kind, args, extra] of [
  ["explicit", ["--session", lazy], {}],
  ["named", [], { sessionName: "named" }],
] as const) {
  test(`preserve ${kind} path without pinning a not-yet-created session`, () => {
    const plan = reloadPlan(options([...args]), {
      ...state.data,
      sessionFile: lazy,
      ...extra,
    });
    expect(plan.args.slice(-2)).toEqual(["--session", lazy]);
    expect(plan.id).toBe("empty");
  });
}
for (const [kind, args, extra] of [
  ["explicit", ["--session", saved], {}],
  ["named", [], { sessionName: "named" }],
  ["populated", [], { messageCount: 1 }],
] as const) {
  test(`reload binds ${kind} session identity for startup and late-draft reconnect`, () => {
    const snapshot = { ...state.data, sessionFile: saved, ...extra };
    const plan = reloadPlan(options([...args]), snapshot);
    expect(plan.args.slice(-2)).toEqual(["--session", saved]);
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
    sessionFile: lazy,
  });
  expect(plan.args).not.toContain("--session");
  expect(plan.id).toBe("empty");
});
test("reloads and printed hints carry an explicit telemetry choice, and nothing without one", () => {
  for (const args of [[], ["--hand-telemetry"], ["--no-hand-telemetry"]]) {
    const config = options(args);
    expect(resumeFlags(config)).toEqual(args);
    expect(reloadPlan(config, { ...state.data }).args).toEqual([
      ...args,
      "--thinking",
      "off",
    ]);
  }
});
