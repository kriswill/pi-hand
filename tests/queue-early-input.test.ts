// After a switch to a busy session, input opens before the history has loaded.
import { expect, test } from "bun:test";
import { altEnter, enter, esc, up } from "./queue-fixture.ts";
import { required } from "./required.ts";
import {
  jump,
  later,
  list,
  noted,
  opens,
  queued,
  recovered,
  verify,
} from "./switch-fixture.ts";

function moved() {
  const h = queued("A");
  jump(h);
  h.pi.handles.add("/jump");
  opens(h, "next");
  expect(h.session.ready).toBe(false);
  verify(h, "next");
  h.key("early", enter);
  expect(h.editor.getText()).toBe("early");
  h.editor.setText("");
  h.pi.read();
  verify(h, "next");
  h.pi.signal();
  h.pi.commands.length = 0;
  expect(h.session.awaitingHistory).toBe(true);
  return h;
}
test("a prompt steers or queues there like any other", () => {
  using h = moved();
  expect(h.screen()).toContain("Earlier messages load when the run ends");
  expect(h.screen()).toContain("Drafts held in memory · /recover parked");
  expect(h.screen()).not.toContain("Input paused");
  h.type("now", enter, "after", altEnter);
  expect(h.pi.commands).toEqual([["now", "steering", 0], later("after")]);
  expect(h.screen()).toContain("[2 queued] ↑ review");
  h.type(up);
  expect(h.screen()).toContain(list);
  h.key(esc);
  h.pi.read();
  expect(h.pi.waiting).toEqual(["now", "after"]);
  // The old session's prompt never came along.
  expect(recovered(h, 1)).toEqual(["A"]);
});
test("the history arrives without closing input or touching a draft", () => {
  using h = moved();
  h.editor.setText("half a tho");
  h.pi.emit({ type: "agent_settled", aborted: false });
  expect(h.session.ready).toBe(true);
  h.key("u");
  verify(h, "next");
  h.key("ght");
  expect(h.session.awaitingHistory).toBe(false);
  expect(h.session.ready).toBe(true);
  expect(h.editor.getText()).toBe("half a thought");
  expect(h.screen()).not.toContain("Earlier messages load");
});
test("a history that fails to load closes input until /sync", () => {
  using h = moved();
  h.pi.emit({ type: "agent_settled", aborted: false });
  h.pi.emit({
    type: "response",
    command: "get_state",
    success: false,
    id: required(h.session.syncing),
    error: "Synthetic failure",
  });
  expect(h.session.ready).toBe(false);
  h.submit("/sync");
  verify(h, "next");
  expect(h.session.ready).toBe(true);
  expect(h.session.awaitingHistory).toBe(false);
});
test("the warning about a possible second send outlives the history", () => {
  using h = moved();
  const warning = "Pi may already have accepted this submission.";
  h.drafts.restore({ text: "sent?", uncertain: true });
  expect(noted(h, warning)).toBe(1);
  h.pi.emit({ type: "agent_settled", aborted: false });
  verify(h, "next");
  expect(noted(h, warning)).toBe(1);
});
test("a first sync still waits for its history", () => {
  using h = queued();
  h.session.firstSync = true;
  h.sync.refresh(true);
  opens(h, "next");
  h.sync.refresh(true);
  verify(h, "next");
  expect(h.session.ready).toBe(false);
  expect(h.screen()).toContain("Waiting for session history");
});
