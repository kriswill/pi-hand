// `pi-hand resume` and `pi-hand login` in today's client. blood/client/client_tests.blood has
// the same for the next one, and tests/wasm-launch.ts plays both on real Pi.
import { expect, test } from "bun:test";
import { reloadPlan } from "../tui/launch.ts";
import { options } from "../tui/options.ts";
import type { Event } from "../tui/rpc.ts";
import { fixture, state } from "./session-fixture.ts";

const done = { type: "response", success: true } as const;
const messages = (id: string): Event => ({
  ...done,
  command: "get_messages",
  id,
  data: { messages: [] },
});
const commands = (id: string): Event => ({
  ...done,
  command: "get_commands",
  id,
  data: { commands: [] },
});

for (const open of ["resume", "login"] as const) {
  test(`${open} opens once, as soon as the session is there and a question is answered`, () => {
    const { client, events, sent, sync, editor } = fixture(
      undefined,
      false,
      undefined,
      open,
    );
    const { config, menu, dialog } = client;
    sync.refresh(true);
    events.receive(state);
    events.receive(messages("3"));
    expect(menu.choosing).toBe(false);
    events.receive({
      type: "extension_ui_request",
      id: "q",
      method: "confirm",
      title: "Sure?",
      message: "",
    });
    events.receive(commands("4"));
    expect(client.session.ready).toBe(true);
    expect([dialog.active, menu.choosing, config.open]).toEqual([
      true,
      false,
      open,
    ]);
    const before = sent.length;
    dialog.cancel();
    expect([menu.choosing, config.open]).toEqual([true, undefined]);
    // Only the answer to the question went to Pi.
    expect(sent.slice(before)).toEqual([
      { type: "extension_ui_response", id: "q", cancelled: true },
    ]);
    menu.dismiss();
    sync.refresh(true);
    client.session.settled?.();
    expect(menu.choosing).toBe(false);
    expect(editor.getText()).toBe("");
  });
}
test("a live reload does not open it again", () => {
  const config = options(["--open=login", "--no-mcp"]);
  expect(config.open).toBe("login");
  expect(config.args).toEqual(["--no-mcp"]);
  const { args } = reloadPlan(config, { ...state.data });
  expect(args).toEqual(["--no-mcp", "--thinking", "off"]);
});
