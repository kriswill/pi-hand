import { expect, test } from "bun:test";
import { catalog } from "../tui/commands.ts";
import { ReloadDraft } from "../tui/reload.ts";
import { channelForInput } from "../tui/rpc.ts";
import { testModel } from "./pi-fixture.ts";
import { fixture, state } from "./session-fixture.ts";

const unsent = "Not sent: the connection to Pi was closing.";
const uncertain = "may already have accepted";
const held = "Draft held in memory until you exit.";
const blocked = "Staged images block recovery.";
const picture = "tests/assets/checks.png";
function open(startup?: ReloadDraft) {
  const f = fixture(startup && "synthetic", false, startup);
  f.session.ready = true;
  f.session.state = {
    ...state.data,
    model: testModel({ input: ["text", "image"] }),
  };
  const notes = () => f.client.chat.render(240).join(" ");
  return { ...f, notes };
}
const refusal = (id: string) =>
  ({
    type: "response",
    command: "prompt",
    success: false,
    error: "Synthetic refusal",
    id,
  }) as const;

for (const text of ["plain text", "/tidy now", "/context"]) {
  test(`a closing channel writes nothing and says so: ${text}`, () => {
    const h = open();
    h.client.menu.items = catalog([
      { name: "hand", source: "extension" },
      { name: "tidy", source: "prompt" },
    ]);
    const writes: Array<string> = [];
    const channel = channelForInput({
      stdin: { write: (data) => !!writes.push(data), end() {} },
      exited: Promise.resolve(0),
      kill() {},
    });
    h.client.api.send = channel.send;
    // The ID is local: it exists before Pi has replied to anything.
    h.submit(text);
    expect([writes.length, h.drafts.pending]).toEqual([1, true]);
    h.drafts.acknowledge("hand-1", true);
    channel.close();
    h.submit(text);
    expect([writes.length, h.drafts.pending]).toEqual([1, false]);
    expect(h.editor.getText()).toBe(text);
    expect(h.notes()).toContain(unsent);
    expect(h.notes()).not.toContain(uncertain);
  });
}

test("a draft returned with an error is held without claiming it was unsent or accepted", () => {
  const h = open();
  h.submit("first");
  h.editor.setText("newer");
  h.sync.response(refusal("1"));
  expect(h.editor.getText()).toBe("newer");
  expect(h.notes()).toContain(held);
  expect(h.notes()).toContain("Synthetic refusal");
  for (const claim of ["Rejected draft", "saved", unsent, uncertain, blocked]) {
    expect(h.notes()).not.toContain(claim);
  }
});

test("text typed during a reload is held without a delivery claim", () => {
  const startup = new ReloadDraft();
  startup.capture("  ");
  const h = open(startup);
  try {
    h.editor.setText("newer");
    h.restart.restoreInput();
    expect(h.drafts.hasRejected).toBe(true);
    expect(h.notes()).toContain(held);
    for (const claim of ["Rejected draft", unsent, uncertain]) {
      expect(h.notes()).not.toContain(claim);
    }
  } finally {
    h.restart.reload?.close();
  }
});

test("staged images block recovery without reordering or dropping held drafts", () => {
  const h = open();
  h.client.menu.items = catalog([{ name: "tidy", source: "prompt" }]);
  h.client.api.send = () => undefined;
  h.drafts.stagePath(picture);
  const staged = h.drafts.pictures.current;
  h.submit("/tidy one");
  h.submit("/tidy two");
  h.submit("/recover");
  expect(h.drafts.pictures.current).toBe(staged);
  expect(h.editor.getText()).toBe("");
  expect(h.notes()).toContain(blocked);
  h.submit("/detach");
  for (const text of ["/tidy two", "/tidy one"]) {
    h.submit("/recover");
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual([text, 0]);
    h.editor.setText("");
  }
  h.submit("/recover");
  expect(h.notes()).toContain("No held draft to recover.");
});

test("returning to a session keeps the warning for an unanswered prompt", () => {
  const h = open();
  h.submit("check me");
  h.drafts.changeSession("other", false);
  h.session.state = { ...state.data, sessionId: "other" };
  h.drafts.changeSession(state.data.sessionId, false);
  h.session.state = state.data;
  h.drafts.reportSwitch();
  expect(h.notes()).toContain("Use /recover for drafts held in this session.");
  expect(h.notes()).not.toContain("unsent work");
  h.submit("/recover");
  expect(h.editor.getText()).toBe("check me");
  expect(h.notes()).toContain(uncertain);
  expect(h.notes()).toContain("Check the original session before resending.");
  expect(h.notes()).not.toContain(unsent);
  expect(h.sent).toHaveLength(1);
});

for (const switched of [false, true]) {
  test(`a prompt blocked before any request makes no delivery claim: switched=${switched}`, () => {
    const h = open();
    h.drafts.stagePath(picture);
    const staged = h.drafts.pictures.current;
    h.submit("check me");
    h.events.receive({
      type: "extension_ui_request",
      method: "setStatus",
      id: "status",
      statusKey: "pi-hand:unsent",
      statusText: "1",
    });
    if (switched) {
      h.drafts.changeSession("other", false);
      h.session.state = { ...state.data, sessionId: "other" };
      h.drafts.recover("parked");
    } else {
      h.sync.response({
        type: "response",
        command: "prompt",
        success: true,
        id: "1",
        data: { disposition: "handled" },
      });
    }
    expect(h.editor.getText()).toBe("check me");
    expect(h.drafts.pictures.current).toEqual(staged);
    expect(h.drafts.pending).toBe(false);
    for (const claim of [unsent, uncertain]) {
      expect(h.notes()).not.toContain(claim);
    }
  });
}
