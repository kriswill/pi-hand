import { test, expect } from "bun:test";
import { host, up, enter, altEnter, esc } from "./queue-fixture.ts";
import { interruption } from "../tui/interruption.ts";
function append(q: ReturnType<typeof host>["owner"]) {
  q.append({ text: "same", lane: "steer", pictures: [] });
}
const f6 = "\u001b[17~";
function interrupt(h: ReturnType<typeof host>) {
  h.events.receive({
    type: "extension_ui_request",
    id: "question",
    method: "confirm",
    title: "Check?",
    message: "Choose",
  });
  h.frame();
}
for (const seq of [
  [" "],
  ["\u001b[C", enter],
  ["\u001b[C", " "],
  [altEnter, enter, enter, "\u001b[13;1:2u"],
]) {
  test(`correction: confirmation ${JSON.stringify(seq)}`, () => {
    using h = host();
    h.key("first", enter, "two", enter, "private", "\u001b[D");
    const pos = h.editor.getCursor();
    h.click("queued here");
    h.key(enter, " unfinished");
    interrupt(h);
    h.key(...seq);
    h.mouse(4, 9, "press");
    h.mouse(4, 9, "release");
    expect(h.sent).toEqual([]);
    expect(h.capture("guard")).toContain("F6");
    expect(h.editor.getText()).toBe("private");
    expect(h.editor.getCursor()).toEqual(pos);
    expect(h.owner.paused).toBe(true);
    h.key(f6);
    expect(h.sent).toEqual([]);
    h.key("\u001b[C", enter);
    expect(h.sent).toEqual([
      { type: "extension_ui_response", id: "question", confirmed: true },
    ]);
    h.click("queued here");
    expect(h.capture("recover")).toContain("first unfinished");
    h.key(esc);
    h.click("Done");
    expect(h.owner.take("steer")?.text).toBe("first");
  });
}
for (const seq of [[altEnter], [up, enter]]) {
  test("correction: revoked while busy " + JSON.stringify(seq), () => {
    using h = host();
    h.key("a", enter, "b", enter, "draft");
    h.click("queued here");
    h.key(enter, " pending");
    h.owner.revoke();
    h.events.receive({ type: "queue_update", steering: [], followUp: [] });
    h.key(...seq);
    expect(h.sent).toEqual([]);
    expect(h.editor.getText()).toBe("draft");
    expect(h.owner.count).toBe(2);
    expect(h.frame().join(" ")).toContain("F6");
  });
}
for (const rows of [8, 9, 10, 18]) {
  test(`correction: stop hit ${rows}`, () => {
    using h = host();
    h.key("a", enter, "b", enter, up);
    Object.defineProperty(h.client.terminal, "rows", { value: rows });
    const visible = h.frame()[1]?.includes("[Stop]");
    h.mouse(3, 1, "press");
    h.mouse(3, 1, "release");
    expect(h.sent).toEqual(visible ? [{ type: "abort" }] : []);
  });
}
test("correction: no letter Stop", () => {
  using h = host();
  h.key("a", enter, "b", enter, up, "s", "S", "\u001b[115u");
  expect(h.sent).toEqual([]);
});
test("correction: lane and no latent undo", () => {
  using h = host();
  h.key("review", altEnter, "\u001f");
  expect(h.editor.getText()).toBe("");
  h.key(up, "!");
  expect(h.capture("edited recall")).toContain("Alt+Enter later");
  h.key(altEnter);
  expect(h.owner.take("followUp")?.text).toBe("review!");
});
test("correction: persistent hint", () => {
  using h = host();
  h.key("review", altEnter, up, "!");
  expect(h.frame().join(" ")).toContain("Alt+Enter later");
});
for (const cmd of ["/new", "/fork", "/quit"]) {
  test(`correction: block ${cmd}`, () => {
    using h = host();
    append(h.owner);
    h.client.run.event({ type: "agent_settled", aborted: false });
    h.editor.setText(cmd);
    h.key(enter);
    expect(h.sent).toEqual([]);
    expect(h.session.closing).toBe(false);
    expect(h.owner.count).toBe(1);
  });
}
test("correction: busy interrupt with older work", () => {
  using h = host();
  append(h.owner);
  h.owner.stop();
  h.click("queued here");
  h.key("\u0003");
  expect(h.sent).toEqual([{ type: "abort" }]);
});
test("single interrupted hold recovered intentionally, never released by focus return", () => {
  using h = host();
  append(h.owner);
  h.click("queued here");
  h.key(enter, " unfinished");
  interrupt(h);
  h.key(f6, enter);
  expect(h.owner.take("steer")).toBeUndefined();
  h.key(up);
  expect(h.capture("recovery")).toContain("same unfinished");
  h.key(enter, esc, up);
  expect(h.editor.getText()).toBe("same unfinished");
  expect(h.owner.paused).toBe(false);
  h.key(altEnter);
  expect(h.owner.take("followUp")?.text).toBe("same unfinished");
});
test("reload, resume and quit protect local work until explicitly resolved", () => {
  using h = host();
  append(h.owner);
  h.client.run.event({ type: "agent_settled", aborted: false });
  for (const action of ["resume", "reload"] as const) {
    expect(interruption(action, h.client, h.drafts)).toContain("queued");
  }
  h.exit();
  expect(h.session.closing).toBe(false);
  h.click("1 queued here");
  h.click("[Remove]");
  h.click("[Done]");
  h.exit();
  expect(h.session.closing).toBe(true);
});
test("intentional identical follow-ups keep distinct tickets after undo guard", () => {
  using h = host();
  h.key("same", altEnter, "same", altEnter);
  expect(h.owner.take("followUp")?.id).toBe(1);
  expect(h.owner.take("followUp")?.id).toBe(2);
});
