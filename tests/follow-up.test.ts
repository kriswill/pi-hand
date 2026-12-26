import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { describe, expect, test } from "bun:test";
import { catalog, helpPanel } from "../tui/commands.ts";
import { followUpKey } from "../tui/platform.ts";
import { ReloadDraft } from "../tui/reload.ts";
import {
  acceptImages,
  altEnter,
  ctrlQ,
  enter,
  finishSwitch,
  host,
  idle,
  notes,
  notSent,
  pixel,
  prompts,
  reply,
  uncertain,
  up,
} from "./keyboard-fixture.ts";
import type { Host } from "./keyboard-fixture.ts";
import { fixture } from "./session-fixture.ts";

const enhanced = "\u001b[113;5u",
  repeat = "\u001b[113;5:2u",
  release = "\u001b[113;5:3u";
const newlines = {
  "Shift+Enter": "\u001b[13;2u",
  "Ctrl+J": "\n",
  "enhanced Ctrl+J": "\u001b[106;5u",
};
const prompt = (message: string, streamingBehavior: string) => ({
  type: "prompt",
  message,
  streamingBehavior,
});

const undo = ["\u001f", "\u001b[45;5u"];
function sendWithPicture(open: Open, key: string) {
  const h = open();
  acceptImages(h);
  h.drafts.pictures.add(pixel, "one");
  h.key("check", key);
  expect(h.sent).toMatchObject([
    { ...prompt("check", "followUp"), images: [pixel] },
  ]);
  return h;
}
function undoAfterSend(open: Open, key: string) {
  const send = () => sendWithPicture(open, key);
  for (const accepted of [undefined, true]) {
    test(`undo cannot return a sent follow-up: accepted=${accepted}`, () => {
      using h = send();
      if (accepted) {
        reply(h, true);
      }
      // Check every press: a second one would undo the typing and hide a return.
      for (const press of [...undo, ...undo]) {
        h.key(press);
        expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["", 0]);
      }
      // Undo still covers the next draft, and history still has the sent one.
      h.key("next", " words", "\u001f");
      expect(h.editor.getText()).toBe("next");
      h.editor.setText("");
      h.key(up);
      expect(h.editor.getText()).toBe("check");
      expect(h.sent).toHaveLength(1);
    });
  }
}
// Nothing written and an unanswered write need opposite advice.
function deliveryLabels(open: Open, key: string) {
  test("no submission ID returns the text and picture as not sent", () => {
    using h = open();
    acceptImages(h);
    let calls = 0;
    h.client.api.send = () => {
      calls++;
      return undefined;
    };
    h.drafts.pictures.add(pixel, "one");
    h.key("check", key);
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["check", 1]);
    expect(h.drafts.pending).toBe(false);
    expect(calls).toBe(1);
    expect(notes(h)).toContain(notSent);
    expect(notes(h)).not.toContain(uncertain);
  });
  test("a session change before Pi replies warns about the sent draft only", () => {
    using h = sendWithPicture(open, key);
    h.key("newer");
    h.sync.refresh(true);
    finishSwitch(h, "other");
    // A late refusal must not reach the new session.
    reply(h, false);
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["", 0]);
    h.drafts.recover("parked");
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["newer", 0]);
    expect(notes(h)).not.toContain(uncertain);
    h.editor.setText("");
    h.drafts.recover("parked");
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["check", 1]);
    expect(notes(h)).toContain(uncertain);
    expect(notes(h)).not.toContain(notSent);
    expect(prompts(h)).toHaveLength(1);
  });
}
// Ctrl+Q and an existing forwarded Alt+Enter share these guarantees.
function sentDrafts(open: Open, key: string) {
  const send = () => sendWithPicture(open, key);
  undoAfterSend(open, key);
  deliveryLabels(open, key);
  test("a refusal returns the text and picture", () => {
    using h = send();
    reply(h, false);
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["check", 1]);
    expect(h.drafts.pending).toBe(false);
    expect(notes(h)).toContain("Synthetic refusal");
    expect(notes(h)).not.toContain(notSent);
    expect(notes(h)).not.toContain(uncertain);
  });
  test("a refusal never replaces a newer draft", () => {
    using h = send();
    h.key("newer");
    reply(h, false);
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["newer", 0]);
    h.editor.setText("");
    h.drafts.recover();
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["check", 1]);
  });
  test("a model without images keeps the text and picture", () => {
    using h = open();
    h.drafts.pictures.add(pixel, "one");
    h.key("check", key);
    expect(h.sent).toEqual([]);
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["check", 1]);
  });
}

type Open = () => Host;
function delivery(open: Open) {
  for (const key of [ctrlQ, enhanced]) {
    test(`busy ${JSON.stringify(key)} sends one follow-up with its picture`, () => {
      using h = open();
      acceptImages(h);
      h.drafts.pictures.add(pixel, "one");
      h.key("check", key, repeat, release);
      expect(h.sent).toMatchObject([prompt("check", "followUp")]);
      expect(h.sent[0]).toMatchObject({ images: [pixel] });
      expect(h.editor.getText()).toBe("");
      expect(h.drafts.pictures.count).toBe(0);
      // The first receipt is outstanding. Keep the next draft for a retry.
      h.key("next", key);
      expect(h.sent).toHaveLength(1);
      expect(h.editor.getText()).toBe("next");
      expect(h.screen()).toContain("Press Ctrl+Q again");
    });
  }
  test("a held or released key never sends a newer draft", () => {
    using h = open();
    h.key("newer", repeat, release);
    expect(h.sent).toEqual([]);
    expect(h.editor.getText()).toBe("newer");
  });
  test("Enter still steers and a forwarded Alt+Enter still follows up", () => {
    using steer = open();
    steer.key("now", enter);
    expect(steer.sent).toMatchObject([prompt("now", "steer")]);
    using later = open();
    later.key("later", altEnter);
    expect(later.sent).toMatchObject([prompt("later", "followUp")]);
  });
}
function drafting(open: Open) {
  test("idle keeps the draft, cursor and picture", () => {
    using h = open();
    idle(h);
    h.drafts.pictures.add(pixel, "one");
    h.key("draft", "\u001b[D");
    const cursor = h.editor.getCursor();
    h.key(ctrlQ, enhanced, repeat, release);
    expect(h.sent).toEqual([]);
    expect(h.editor.getText()).toBe("draft");
    expect(h.editor.getCursor()).toEqual(cursor);
    expect(h.drafts.pictures.count).toBe(1);
    expect(h.session.closing).toBe(false);
  });
  for (const [name, newline] of Object.entries(newlines)) {
    test(`${name} adds a line, never submits`, () => {
      using h = open();
      h.key("one", newline, "two");
      expect(h.editor.getText()).toBe("one\ntwo");
      expect(h.sent).toEqual([]);
      h.key(ctrlQ);
      expect(h.sent).toMatchObject([prompt("one\ntwo", "followUp")]);
    });
  }
}
const neverRun = [
  ["/quit", "Press Enter to run a command"],
  ["/exit", "Press Enter to run a command"],
  ["/new now", "Press Enter to run a command"],
  ["/x y", "needs the exact name"],
  ["/hand x", "Press Enter to run a command"],
  ["!ls", "Press Enter to run a command"],
] as const;
function commands(open: Open) {
  for (const [text, cue] of neverRun) {
    test(`never runs ${text}`, () => {
      using h = open();
      h.client.menu.items.push({
        name: "hand",
        source: "extension",
        description: "",
        group: "Pi",
      });
      h.editor.setText(text);
      h.client.menu.dismiss();
      h.key(ctrlQ);
      expect(h.sent).toEqual([]);
      expect(h.session.closing).toBe(false);
      expect(h.editor.getText()).toBe(text);
      expect(h.screen()).toContain(cue);
    });
  }
  test("a prompt template can follow up without the staged picture", () => {
    using h = open();
    h.client.menu.items.push({
      name: "review",
      source: "prompt",
      description: "",
      group: "Pi",
    });
    h.drafts.pictures.add(pixel, "one");
    h.editor.setText("/review tests");
    h.key(ctrlQ);
    expect(h.sent).toMatchObject([prompt("/review tests", "followUp")]);
    // Like Enter, a template leaves the picture for the next ordinary prompt.
    expect(h.sent[0]).toMatchObject({ images: undefined });
    expect(h.drafts.pictures.count).toBe(1);
  });
  test("an unsent prompt template waits behind the staged picture", () => {
    using h = open();
    h.client.menu.items.push({
      name: "review",
      source: "prompt",
      description: "",
      group: "Pi",
    });
    h.client.api.send = () => undefined;
    h.drafts.pictures.add(pixel, "one");
    h.editor.setText("/review tests");
    h.key(ctrlQ);
    expect([h.editor.getText(), h.drafts.pictures.count]).toEqual(["", 1]);
    expect(notes(h)).toContain("Staged images block recovery.");
    expect(notes(h)).toContain(notSent);
    h.submit("/detach");
    h.submit("/recover");
    expect(h.editor.getText()).toBe("/review tests");
    expect(notes(h)).not.toContain(uncertain);
  });
}
const covers: Record<string, (h: Host) => void> = {
  "partial slash name": (h) => {
    h.client.menu.items = catalog([]);
    h.key(...Array.from("/stat"));
    expect(h.client.menu.active).toBe(true);
  },
  picker: (h) => {
    h.client.menu.choose("Pick", [], () => {});
    h.key("draft");
  },
  "shortcut panel": (h) => h.key("?"),
  "pasted image path": (h) => {
    h.key("draft", "\u001b[200~/tmp/synthetic.png\u001b[201~");
    expect(h.drafts.paste.active).toBe(true);
  },
  "approval dialog": (h) => {
    h.key("draft");
    h.events.receive({
      type: "extension_ui_request",
      id: "question",
      method: "confirm",
      title: "Check?",
      message: "Choose",
    });
    h.screen();
  },
  "file suggestions": (h) => {
    h.key("draft");
    h.editor.isShowingAutocomplete = () => true;
  },
  "clipboard read": (h) => {
    h.key("draft");
    Object.defineProperty(h.drafts, "readingClipboard", { value: true });
  },
  "session not ready": (h) => {
    h.key("draft");
    h.session.ready = false;
  },
  closing: (h) => {
    h.key("draft");
    h.session.closing = true;
  },
};
function guards(open: Open) {
  for (const [name, cover] of Object.entries(covers)) {
    test(`${name} is not submitted, answered or dismissed`, () => {
      using h = open();
      cover(h);
      const before = [h.editor.getText(), h.client.menu.active];
      h.key(ctrlQ, enhanced, repeat, release);
      expect(h.sent).toEqual([]);
      expect([h.editor.getText(), h.client.menu.active]).toEqual(before);
      expect(h.client.dialog.active).toBe(name === "approval dialog");
      expect(h.drafts.paste.active).toBe(name === "pasted image path");
    });
  }
}
for (const windows of [true, false]) {
  const open: Open = () => host(windows, "Ctrl+Q");
  describe(windows ? "native Windows" : "WSL", () => {
    delivery(open);
    describe("Ctrl+Q", () => sentDrafts(open, ctrlQ));
    describe("forwarded Alt+Enter", () => sentDrafts(open, altEnter));
    drafting(open);
    commands(open);
    guards(open);
    test("text held during reload is kept apart and never sent", () => {
      const held = new ReloadDraft();
      const { keys, sent, client } = fixture("synthetic", windows, held);
      client.menu.followUpKey = "Ctrl+Q";
      client.session.firstSync = true;
      for (const key of ["first", ctrlQ, "second", enhanced]) {
        keys.handle(key);
      }
      expect(held.text).toBe("first\nsecond");
      expect(sent).toEqual([]);
    });
  });
}

describe("Linux and macOS Alt+Enter", () => sentDrafts(() => host(), altEnter));
test("Linux and macOS keep Alt+Enter and give Ctrl+Q no action", () => {
  using h = host();
  h.key("draft", ctrlQ, enhanced);
  expect(h.sent).toEqual([]);
  expect(h.editor.getText()).toBe("draft");
  h.key(altEnter);
  expect(h.sent).toMatchObject([prompt("draft", "followUp")]);
});

const linux = () => "Linux version 6.12.0 (gcc)",
  wsl = () => "Linux version 6.6.0-microsoft-standard-WSL2";
test("only Windows and WSL change the default", () => {
  expect(followUpKey("win32", {}, linux)).toBe("Ctrl+Q");
  expect(followUpKey("linux", {}, wsl)).toBe("Ctrl+Q");
  expect(followUpKey("linux", { WSL_DISTRO_NAME: "Ubuntu" }, linux)).toBe(
    "Ctrl+Q",
  );
  expect(followUpKey("linux", {}, linux)).toBe("Alt+Enter");
  expect(followUpKey("linux", { WT_SESSION: "x" }, linux)).toBe("Alt+Enter");
  expect(followUpKey("darwin", { WSLENV: "x" }, wsl)).toBe("Alt+Enter");
});

test("help and the shortcut panel name the active key once", () => {
  for (const key of ["Ctrl+Q", "Alt+Enter"] as const) {
    using h = host(false, key);
    h.key("?");
    const other = key === "Ctrl+Q" ? "alt+enter" : "ctrl+q";
    for (const text of [
      h.screen(),
      stripTerminalSequences(helpPanel([], key).render(92).join("\n")),
    ]) {
      expect(text).toMatch(
        new RegExp(`${RegExp.escape(key.toLowerCase())}\\s+queue follow-up`),
      );
      expect(text).not.toContain(other);
    }
  }
});
