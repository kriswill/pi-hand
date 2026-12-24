import { test, expect } from "bun:test";
import { host, enter, esc } from "./queue-fixture.ts";
function settled(h: ReturnType<typeof host>) {
  h.client.run.event({ type: "agent_settled", aborted: false });
}
const confirm = Array.from("discard").concat(enter);
for (const windows of [false, true]) {
  for (const mode of ["revoked", "switch", "not ready", "pending"]) {
    test(`quit ${mode} windows=${windows}`, () => {
      using h = host(36, true, windows);
      h.key("secret", enter);
      settled(h);
      if (mode === "revoked") {
        h.owner.revoke();
      }
      if (mode === "switch" && h.session.state) {
        h.session.state = { ...h.session.state, sessionId: "elsewhere" };
        h.events.receive({ type: "queue_update", steering: [], followUp: [] });
      }
      if (mode === "not ready") {
        h.session.ready = false;
      }
      if (mode === "pending") {
        h.drafts.sent("id", { text: "waiting" });
      }
      h.key("/quit", enter);
      expect(h.session.closing).toBe(false);
      const frame = h.capture("warning");
      expect(frame).toContain("lose unsent work");
      expect(frame).not.toContain("secret");
      h.key(enter, enter, "/quit", enter, "\u0004", "\u0018", "\u0003");
      expect(h.session.closing).toBe(false);
      h.key(esc);
      expect(h.owner.count).toBe(1);
      expect(h.sent).toEqual([]);
      h.key("/exit", enter, ...confirm);
      expect(h.sent).toEqual([]);
      expect(h.session.closing).toBe(true);
    });
  }
}
const pixel = {
  type: "image" as const,
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};
const f6 = "\u001b[17~";
function question(h: ReturnType<typeof host>) {
  h.events.receive({
    type: "extension_ui_request",
    id: "check",
    method: "confirm",
    title: "Proceed?",
    message: "Choose",
  });
}
test("interrupted single edit and both attachment sets survive cancelling unavailable quit", () => {
  using h = host();
  h.drafts.pictures.add(pixel, "queued");
  const original = h.drafts.pictures.current;
  h.key("original", enter);
  h.drafts.pictures.add(pixel, "private");
  const draft = h.drafts.pictures.current;
  h.click("queued here");
  h.key(enter, " unfinished");
  question(h);
  h.key(f6, enter);
  expect(h.sent.splice(0)).toEqual([
    { type: "extension_ui_response", id: "check", confirmed: false },
  ]);
  h.session.ready = false;
  h.key("/quit", enter, esc, esc);
  expect(h.sent).toEqual([]);
  expect(h.session.closing).toBe(false);
  expect(h.drafts.pictures.current).toBe(draft);
  expect(h.owner.paused).toBe(true);
  h.session.ready = true;
  h.click("queued here");
  expect(h.capture("recovered")).toContain("original unfinished");
  h.key(esc);
  h.click("Done");
  expect(h.owner.take("steer")).toMatchObject({
    text: "original",
    pictures: original,
  });
});
for (const change of ["scope", "work", "ready", "question", "revoke"]) {
  test(`stale discard after ${change} never confirms or answers`, () => {
    using h = host();
    h.key("one", enter);
    settled(h);
    h.session.ready = false;
    h.key("/exit", enter, ...Array.from("discard"));
    expect(h.frame().join(" ")).toContain("Enter: discard");
    if (change === "scope" && h.session.state) {
      h.session.state = { ...h.session.state, sessionId: "other" };
    }
    if (change === "work") {
      h.owner.withdraw();
      h.owner.append({ text: "two", lane: "steer", pictures: [] });
    }
    if (change === "ready") {
      h.session.ready = true;
    }
    if (change === "question") {
      question(h);
    }
    if (change === "revoke") {
      h.owner.revoke();
    }
    h.key(enter, " ", enter);
    expect(h.sent).toEqual([]);
    expect(h.session.closing).toBe(false);
    expect(h.frame().join(" ")).toContain("F6");
    h.key(f6);
    expect(h.sent).toEqual([]);
  });
}
for (const windows of [false, true]) {
  test(`reachable and no-owner quit controls ${windows}`, () => {
    using h = host(92, true, windows);
    h.key("one", enter);
    settled(h);
    h.key("/quit", enter);
    expect(h.frame().join(" ")).toContain("remove or withdraw");
    expect(h.session.closing).toBe(false);
    h.key("\u001b[A");
    expect(h.editor.getText()).toBe("one");
    expect(h.sent).toEqual([]);
    using n = host(92, false, windows);
    settled(n);
    n.key("/exit", enter);
    expect(n.session.closing).toBe(true);
  });
}
test("Windows console keys do not quit, busy interrupt still aborts", () => {
  using h = host(92, true, true);
  h.key("one", enter);
  h.owner.revoke();
  h.key("\u0003");
  expect(h.sent.splice(0)).toEqual([{ type: "abort" }]);
  settled(h);
  h.key("\u0003", "\u0004", "\u0018");
  expect(h.session.closing).toBe(false);
  expect(h.frame().join(" ")).not.toContain("lose unsent");
  expect(h.sent).toEqual([]);
});
test("Unix EOF, repeated keys and clicks do not discard; cancel preserves editor", () => {
  using h = host();
  h.key("one", enter);
  settled(h);
  h.owner.revoke();
  h.key("\u0004", "\u0004");
  h.mouse(1, 2, "press");
  h.mouse(1, 2, "release");
  h.key(...Array.from("discard"), "\u001b[13;1:2u", esc);
  expect(h.session.closing).toBe(false);
  expect(h.owner.count).toBe(1);
  expect(h.sent).toEqual([]);
});
test("revoked during one inline edit: no disclosure, cancel then deliberate enhanced quit", () => {
  using h = host(36, true, true);
  h.key("private", enter);
  h.click("queued here");
  h.key(enter, " typing");
  h.owner.revoke();
  h.events.receive({ type: "agent_settled", aborted: false });
  expect(h.sent.splice(0)).toEqual([{ type: "get_state" }]);
  h.key(enter, " ", f6, "/quit", enter);
  const warning = h.capture("revoked");
  expect(warning).toContain("lose unsent");
  expect(warning).not.toContain("private");
  expect(warning).not.toContain("typing");
  h.key(esc);
  expect(h.owner.available).toBe(false);
  expect(h.owner.count).toBe(1);
  expect(h.owner.begin()).toBeUndefined();
  expect(h.owner.withdraw()).toBeUndefined();
  h.key(
    "/exit",
    enter,
    ...Array.from("discard", (c) => `\u001b[${c.charCodeAt(0)}u`),
    enter,
  );
  expect(h.session.closing).toBe(true);
  expect(h.sent).toEqual([]);
});
test("cancel retains draft and cursor; stale or hidden warning cannot discard", () => {
  using h = host();
  h.key("one", enter, "draft", "\u001b[D");
  const cursor = h.editor.getCursor();
  h.session.ready = false;
  h.exit();
  h.frame();
  h.key(...Array.from("discard"));
  Object.defineProperty(h.client.terminal, "rows", { value: 3 });
  h.key(enter, esc);
  expect(h.session.closing).toBe(false);
  expect(h.editor.getText()).toBe("draft");
  expect(h.editor.getCursor()).toEqual(cursor);
  expect(h.sent).toEqual([]);
});
test("busy cancel consumes repeated Esc; only a subsequent busy interrupt aborts", () => {
  using h = host();
  h.key("one", enter);
  h.owner.revoke();
  h.key("/quit", enter);
  expect(h.frame().join(" ")).toContain("lose unsent");
  h.key(esc, esc, esc);
  expect(h.sent).toEqual([]);
  expect(h.session.closing).toBe(false);
  h.key("\u0003");
  expect(h.sent).toEqual([{ type: "abort" }]);
});
