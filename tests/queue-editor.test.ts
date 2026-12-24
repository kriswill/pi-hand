import { test, expect } from "bun:test";
import { field } from "../src/values.ts";
import { WaitingQueue } from "../tui/waiting.ts";
import { state } from "./session-fixture.ts";
import { required } from "./required.ts";
import { host, up, down, enter, altEnter, esc, del } from "./queue-fixture.ts";
for (const cols of [92, 36]) {
  test(`real terminal queue ${cols}`, () => {
    using h = host(cols);
    const { key, owner, editor, click, capture, mouse, row, sent } = h;
    key("same", enter, "same", enter, "review", altEnter);
    expect(owner.count).toBe(3);
    capture("before");
    key(up);
    expect(capture("opened")).toContain("Queue paused");
    expect(owner.take("steer")).toBeUndefined();
    mouse(2, row("#2 Steer"), "press");
    mouse(2, row("#1 Steer"), "drag");
    expect(capture("insertion")).toContain("Drop above #1");
    mouse(2, row("#1 Steer"), "release");
    expect(row("#2 Steer")).toBeLessThan(row("#1 Steer"));
    click("Edit");
    key(" changed");
    capture("editing");
    key(enter, down, del, del);
    capture("staged");
    click("Done");
    expect(owner.count).toBe(1);
    expect(owner.paused).toBe(false);
    key(up);
    expect(editor.getText()).toBe("same changed");
    expect(owner.count).toBe(0);
    expect(capture("returned")).toContain("Unsent");
    expect(sent).toEqual([]);
  });
}
const pixel = {
  type: "image" as const,
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};
function append(owner: WaitingQueue, text = "same", later = false) {
  expect(
    owner.append({ text, lane: later ? "followUp" : "steer", pictures: [] }),
  ).toBe(true);
}
for (const move of [
  "\u001bk",
  "\u001b[1;3A",
  "\u001b[107;3u",
  "\u001b[1;3:2A",
]) {
  test(`equivalent move ${JSON.stringify(move)}`, () => {
    using h = host();
    const { owner, key, capture, editor, click, sent } = h;
    key("same", enter, "same", enter, "later", altEnter, "draft", "\u001b[D");
    const cursor = editor.getCursor();
    click("queued here");
    expect(owner.paused).toBe(true);
    key(down, move);
    expect(capture("moved")).toContain("› ⠿ #2 Steer");
    key(enter, " edited", enter);
    append(owner, "late");
    expect(capture("late arrival")).toContain("+1 held");
    key(esc, esc, "\u001b[27;1:2u");
    expect(sent).toEqual([]);
    expect(editor.getText()).toBe("draft");
    expect(editor.getCursor()).toEqual(cursor);
    expect(
      [
        owner.take("steer"),
        owner.take("steer"),
        owner.take("steer"),
        owner.take("followUp"),
      ].map((x) => [x?.id, x?.text]),
    ).toEqual([
      [2, "same edited"],
      [1, "same"],
      [4, "late"],
      [3, "later"],
    ]);
    expect(owner.count).toBe(0);
  });
}
for (const k of ["\u001bj", "\u001b[1;3B"]) {
  test("downward move keeps selection and rejects lane crossing", () => {
    using h = host();
    h.key("first", enter, "second", enter, "third", altEnter, up, k, k);
    expect(h.capture("priority")).toContain("Move within");
    expect(h.row("#2 Steer")).toBeLessThan(h.row("#1 Steer"));
    h.key(esc);
    expect(h.owner.take("steer")?.text).toBe("second");
  });
}
test("latest follow-up returns exactly once with ordered images, spaces and line breaks", () => {
  using h = host();
  const { editor, key, owner, drafts, sent } = h;
  editor.addToHistory("unrelated");
  key("remove", enter);
  drafts.pictures.add(pixel, "one");
  drafts.pictures.add(pixel, "two");
  const pics = drafts.pictures.current;
  editor.setText("  first\nsecond");
  key(altEnter, up, del, enter, "  revised  ", enter, esc, up);
  expect(editor.getText()).toBe("  first\nsecond  revised  ");
  expect(drafts.pictures.current).toEqual(pics);
  expect(owner.count).toBe(0);
  expect(h.capture("recovered follow-up")).toContain("Alt+Enter later");
  key(up, up, up, up);
  expect(editor.getText()).toBe("  first\nsecond  revised  ");
  expect(sent).toEqual([]);
});
test("cursor movement, history, whitespace, images and pending submissions do not take", () => {
  using h = host();
  const { key, editor, owner, drafts } = h;
  editor.addToHistory("old");
  key(up);
  expect(editor.getText()).toBe("old");
  append(owner);
  editor.setText("  ");
  key(up);
  expect(editor.getText()).toBe("  ");
  editor.setText("one\ntwo");
  key(up);
  expect(editor.getCursor().line).toBe(0);
  editor.setText("");
  drafts.pictures.add(pixel, "private");
  key(up);
  expect(drafts.pictures.count).toBe(1);
  drafts.pictures.show();
  editor.setText("");
  drafts.sent("pending", { text: "working" });
  key(up);
  expect(owner.count).toBe(1);
});
test("no owner: real Enter and Alt+Enter remain native; queued count cannot claim Up", () => {
  using h = host(82, false);
  const { key, editor, events, sent } = h;
  editor.addToHistory("prior");
  events.receive({ type: "queue_update", steering: ["native"], followUp: [] });
  key(up);
  expect(editor.getText()).toBe("prior");
  key(enter);
  expect(field(sent[0], "streamingBehavior")).toBe("steer");
  h.drafts.acknowledge("1", true);
  key("more", altEnter);
  expect(field(sent[1], "streamingBehavior")).toBe("followUp");
  expect(h.frame().join("\n")).not.toContain("queued here");
});
for (const when of ["during", "finishing", "after", "closed"]) {
  test(`stop fences offer ${when}`, () => {
    using h = host();
    const { owner, key } = h;
    key("one", enter, "two", enter, up, enter, " changed", enter);
    if (when !== "during") {
      owner.finish();
    }
    if (when === "after") {
      key(esc);
    }
    if (when === "closed") {
      owner.close();
    } else {
      owner.stop();
    }
    if (when !== "after") {
      key(esc);
    }
    expect(owner.take("steer")).toBeUndefined();
    expect(h.capture("held")).toContain("held");
    key(up, del, esc, up);
    expect(h.editor.getText()).toBe("two");
    expect(h.sent).toEqual([]);
  });
}
for (const reason of ["escape", "resize", "outside", "lane"]) {
  test(`drag ${reason} cancels only gesture`, () => {
    using h = host();
    const { key, row, mouse, client } = h;
    key("one", enter, "two", enter, "last", altEnter, up);
    mouse(2, row("#2 Steer"), "press");
    mouse(2, row("#1 Steer"), "drag");
    if (reason === "escape") {
      key(esc);
    }
    if (reason === "resize") {
      Object.defineProperty(client.terminal, "columns", { value: 48 });
      h.frame();
    }
    const y =
      reason === "outside"
        ? 0
        : row(reason === "lane" ? "#3 Later" : "#1 Steer");
    mouse(2, y, "release");
    expect(h.owner.paused).toBe(true);
    expect(row("#1 Steer")).toBeLessThan(row("#2 Steer"));
    key(enter, "discard", esc);
    expect(h.owner.paused).toBe(true);
    key(esc);
    expect(h.owner.paused).toBe(true);
    h.click("Done");
    expect(h.owner.take("steer")?.text).toBe("one");
  });
}
test("a stale lease cannot publish staged edits; blank or command edits rejected", () => {
  const q = new WaitingQueue("x");
  append(q);
  const lease = required(q.begin());
  expect(lease.edit(1, "   ")).toBe(false);
  expect(lease.edit(1, "! bad")).toBe(false);
  expect(lease.edit(1, "changed")).toBe(true);
  q.revoke();
  expect(lease.commit()).toBe(false);
  expect(q.count).toBe(1);
  expect(q.take("steer")).toBeUndefined();
});
test("focus loss to a real question abandons staged edits without answering or sending", () => {
  using h = host();
  const { key, events, owner, client } = h;
  key("one", enter, "two", enter, up, del);
  events.receive({
    type: "extension_ui_request",
    id: "dialog",
    method: "confirm",
    title: "Review synthetic change?",
    message: "Choose",
  });
  key(enter);
  key(enter, "\u001b[13;1:2u");
  expect(client.dialog.active).toBe(true);
  expect(h.sent).toEqual([]);
  expect(owner.paused).toBe(true);
  const view = required(owner.begin());
  expect(view.rows.map((x) => x.text)).toEqual(["one", "two"]);
  view.abandon();
});
test("Enter preserves the exact authored edges, single Up consumes no history or repeat", () => {
  using h = host();
  const original = "  same\n\nsecond  \n";
  h.editor.addToHistory("older");
  h.editor.setText(original);
  h.key(enter, up, up, up, up, up, "\u001b[1;1:2A");
  expect(h.editor.getText()).toBe(original);
  expect(h.sent).toEqual([]);
  expect(h.owner.count).toBe(0);
});
test("selection, autocomplete, active paste and stale session exclude Up", () => {
  using h = host();
  append(h.owner);
  h.drafts.paste.preview("fixture.png", () => {});
  h.key(up);
  h.drafts.paste.cancel();
  const { ui, editor } = h.client;
  const selection = ui.hasActiveSelection;
  ui.hasActiveSelection = () => true;
  h.key(up);
  ui.hasActiveSelection = selection;
  const autocomplete = editor.isShowingAutocomplete;
  editor.isShowingAutocomplete = () => true;
  h.key(up);
  editor.isShowingAutocomplete = autocomplete;
  h.session.state = { ...state.data, sessionId: "new" };
  h.key(up);
  expect(h.owner.count).toBe(1);
  expect(editor.getText()).toBe("");
  expect(h.sent).toEqual([]);
});
test("single private count click and undo keep occupied editor and images independent", () => {
  using h = host();
  append(h.owner, "old");
  h.editor.setText("  ");
  h.drafts.pictures.add(pixel, "draft");
  const images = h.drafts.pictures.current;
  h.click("queued here");
  h.click("Remove");
  expect(h.frame().join(" ")).toContain("No prompts");
  h.click("[Undo]");
  h.click("Edit");
  h.key(" saved");
  h.click("[Save]");
  h.click("Done");
  expect(h.editor.getText()).toBe("  ");
  expect(h.drafts.pictures.current).toBe(images);
  expect(h.owner.take("steer")?.text).toBe("old saved");
});
test("rejected inline editing stays local and retryable", () => {
  using h = host();
  append(h.owner, "A");
  h.click("queued here");
  h.key(enter, "\u007f", enter);
  expect(h.frame().join(" ")).toContain("Use plain prompt");
  expect(h.owner.paused).toBe(true);
  h.key("fixed", enter, esc);
  expect(h.owner.take("steer")?.text).toBe("fixed");
  expect(h.sent).toEqual([]);
});
test("busy Stop in list sends only abort; Ctrl+C after dismissal still works", () => {
  using h = host();
  h.key("first", enter, "next", enter, up, "\u0003", esc, esc);
  expect(h.sent).toEqual([{ type: "abort" }]);
  expect(h.owner.take("steer")).toBeUndefined();
  expect(h.owner.count).toBe(2);
});
test("explicit stop after completion wins; ordinary Windows idle Ctrl+C is not a Stop", () => {
  using h = host(40, true, true);
  append(h.owner);
  h.client.run.event({ type: "agent_settled", aborted: false });
  h.owner.finish();
  h.key("\u0003");
  expect(h.owner.blocked).toBe(false);
  h.click("queued here");
  h.key("\u0003");
  expect(h.owner.blocked).toBe(false);
  h.click("[Stop]");
  h.key(esc);
  expect(h.owner.take("steer")).toBeUndefined();
  expect(h.sent).toEqual([]);
});
test("only one transaction can commit, stale operations do not change remaining order", () => {
  const q = new WaitingQueue("test");
  append(q, "a");
  append(q, "b");
  const tx = required(q.begin());
  expect(q.begin()).toBeUndefined();
  expect(tx.move(2, 0)).toBe(true);
  expect(tx.commit()).toBe(true);
  expect(tx.commit()).toBe(false);
  expect(tx.remove(2)).toBe(false);
  expect(q.take("steer")?.text).toBe("b");
  expect(q.take("steer")?.text).toBe("a");
});
test("dismiss once; explicit busy interrupt after dismissal holds remaining work", () => {
  using h = host();
  h.key("a", enter, "b", enter, up, esc, esc);
  expect(h.sent).toEqual([]);
  h.key("\u0003");
  expect(h.sent).toEqual([{ type: "abort" }]);
  expect(h.owner.take("steer")).toBeUndefined();
});
test("session replacement cannot publish an old transaction", () => {
  using h = host();
  h.key("one", enter, "two", enter, up, del);
  h.session.state = { ...state.data, sessionId: "other" };
  h.key(esc);
  expect(h.owner.count).toBe(2);
  expect(h.owner.paused).toBe(true);
  expect(h.frame().join(" ")).not.toContain("queued here");
  expect(h.sent).toEqual([]);
});
