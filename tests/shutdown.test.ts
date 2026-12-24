import { expect, test } from "bun:test";
import { host } from "./keyboard-fixture.ts";
import { fixture } from "./session-fixture.ts";

const signals = ["SIGTERM", "SIGINT"] as const;
const listeners = () => signals.map((name) => process.listeners(name));
for (const windows of [false, true]) {
  test(`signals: one listener each, removed afterwards; windows=${windows}`, () => {
    const { keys } = fixture(undefined, windows);
    const before = listeners();
    let stops = 0;
    const shutdown = () => void stops++;
    const remove = keys.listenForShutdown(shutdown);
    try {
      const [term = [], int = []] = listeners().map((all, i) =>
        all.filter((listener) => !before[i]?.includes(listener)),
      );
      expect([term.length, int.length]).toEqual([1, 1]);
      // A Windows console Ctrl+C is a key press, not a request to exit.
      expect([term[0] === shutdown, int[0] === shutdown]).toEqual([
        true,
        !windows,
      ]);
      expect(stops).toBe(0);
    } finally {
      remove();
    }
    expect(listeners()).toEqual(before);
  });
}
for (const action of ["exit", "shutdown"] as const) {
  test(`${action} without a waiting list aborts the job and closes once`, () => {
    using h = host();
    let closes = 0;
    h.client.api.close = () => void closes++;
    h[action]();
    h[action]();
    expect(h.session.closing).toBe(true);
    expect(h.sent).toEqual([{ type: "abort" }]);
    expect(closes).toBe(1);
  });
}
