import { describe, expect, test } from "bun:test";
import { catalog } from "../tui/commands.ts";
import {
  acceptImages,
  altEnter,
  ctrlQ,
  enter,
  esc,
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

const down = "\u001b[B",
  tab = "\t",
  undo = "\u001f",
  enhanced = "\u001b[113;5u",
  repeat = "\u001b[113;5:2u",
  release = "\u001b[113;5:3u";
const partial = "Ctrl+Q needs the exact name of a template or skill.";
const other = "Another suggestion is selected.";
const command = "Press Enter to run a command.";

// Names overlap, so an exact name still shows other suggestions.
function open(windows: boolean, followUp?: "Alt+Enter") {
  const h = host(windows, followUp ?? "Ctrl+Q");
  acceptImages(h);
  h.client.menu.items = catalog([
    { name: "hand", source: "extension" },
    { name: "handover", source: "prompt" },
    { name: "review", source: "prompt" },
    { name: "review-all", source: "prompt" },
    { name: "skill:tidy", source: "skill" },
    { name: "skill:tidy-up", source: "skill" },
  ]);
  h.drafts.pictures.add(pixel, "one");
  return h;
}
// One key at a time, as typed, with suggestions following every character.
function type(h: Host, text: string) {
  h.key(...Array.from(text));
  expect(h.client.menu.active).toBe(/^\/\S*$/.test(text));
}
const text = (h: Host) => h.editor.getText();
const queued = (message: string) => ({
  type: "prompt",
  message,
  streamingBehavior: "followUp",
  images: undefined,
});
function kept(h: Host, draft: string, cue?: string) {
  expect(prompts(h)).toEqual([]);
  expect(h.session.closing).toBe(false);
  expect([text(h), h.drafts.pictures.count]).toEqual([draft, 1]);
  for (const cues of [partial, other, command]) {
    expect(notes(h).includes(cues)).toBe(cues === cue);
  }
}

function exact(windows: boolean) {
  for (const name of ["/review", "/skill:tidy"]) {
    for (const key of [ctrlQ, enhanced]) {
      test(`${name} queues once with suggestions open: ${JSON.stringify(key)}`, () => {
        using h = open(windows);
        type(h, name);
        h.key(key, repeat, release, key);
        expect(prompts(h)).toEqual([queued(name)]);
        expect([text(h), h.client.menu.active]).toEqual(["", false]);
        expect(h.drafts.pictures.count).toBe(1);
        // The editor still has focus and the next draft waits for its turn.
        type(h, "next");
        h.key(key);
        expect([text(h), prompts(h).length]).toEqual(["next", 1]);
      });
    }
    test(`${name} still queues with arguments, after Tab and after Esc`, () => {
      for (const [keys, message] of [
        [" tests", `${name} tests`],
        [tab, name],
        [esc, name],
      ] as const) {
        using h = open(windows);
        type(h, name);
        h.key(...Array.from(keys), ctrlQ);
        expect(prompts(h)).toEqual([queued(message)]);
        expect(text(h)).toBe("");
      }
    });
    test(`${name} selected again after moving away queues as typed`, () => {
      using h = open(windows);
      type(h, name);
      h.key(down, up, ctrlQ);
      expect(prompts(h)).toEqual([queued(name)]);
    });
  }
  test("a refused name comes back with suggestions open and queues again after another key", () => {
    using h = open(windows);
    h.drafts.pictures.show();
    type(h, "/review");
    h.key(ctrlQ);
    reply(h, false);
    expect([text(h), h.client.menu.active]).toEqual(["/review", true]);
    // It may still be held down.
    h.key(ctrlQ, ctrlQ);
    expect(prompts(h)).toHaveLength(1);
    expect(notes(h)).toContain("Press another key first, then Ctrl+Q.");
    h.key("x", "\u007f", ctrlQ);
    expect(prompts(h)).toEqual([queued("/review"), queued("/review")]);
  });
}

function refusals(windows: boolean) {
  for (const [draft, cue] of [
    ["/", partial],
    ["/rev", partial],
    ["/Review", partial],
    ["/skill:tid", partial],
    ["/qui", partial],
    ["/quit", command],
    ["/hand", command],
    ["/status", command],
  ] as const) {
    test(`${draft} stays, with a cue and open suggestions`, () => {
      using h = open(windows);
      type(h, draft);
      h.key(ctrlQ, repeat, release);
      kept(h, draft, cue);
      expect(h.client.menu.active).toBe(true);
    });
  }
  for (const draft of ["/exit", "/quit ", "/new now", "/hand x", "!ls"]) {
    test(`${JSON.stringify(draft)} never runs`, () => {
      using h = open(windows);
      h.key(...Array.from(draft));
      h.key(ctrlQ);
      kept(h, draft, command);
    });
  }
  test("a different selection queues neither it nor the typed name", () => {
    using h = open(windows);
    type(h, "/review");
    h.key(down, ctrlQ);
    kept(h, "/review", other);
    // The selection survives, and Tab then uses it on purpose.
    h.key(tab, ctrlQ);
    expect(prompts(h)).toEqual([queued("/review-all")]);
  });
  test("a different selection, then Esc, queues the typed name", () => {
    using h = open(windows);
    type(h, "/review");
    h.key(down, esc, ctrlQ);
    expect(prompts(h)).toEqual([queued("/review")]);
  });
  test("a partial name never queues the suggestion moved to", () => {
    using h = open(windows);
    type(h, "/rev");
    h.key(down, ctrlQ);
    kept(h, "/rev", partial);
  });
}

// No command has this name, so Enter would only clear it and report an error.
function unsupported(windows: boolean) {
  for (const draft of [
    "/revew",
    "/REVIEW tests",
    "/review-al now",
    "/Quit now",
    "/tmp/notes.md",
    // Only a development checkout has this command.
    "/reload",
  ]) {
    test(`${draft} stays with the exact-name cue and no suggestions`, () => {
      using h = open(windows);
      h.key(...Array.from(draft));
      expect(h.client.menu.active).toBe(false);
      h.key(ctrlQ, repeat, release);
      kept(h, draft, partial);
      h.key(enter);
      expect([text(h), prompts(h).length]).toEqual(["", 0]);
      expect(notes(h)).toContain("Unsupported command.");
    });
  }
  test("a misspelling keeps the same cue with suggestions open or dismissed", () => {
    using h = open(windows);
    type(h, "/view");
    h.key(ctrlQ);
    kept(h, "/view", partial);
    h.key(esc, ctrlQ);
    expect(h.client.menu.active).toBe(false);
    kept(h, "/view", partial);
  });
  test("a development checkout keeps the Enter cue for /reload", () => {
    using h = open(windows);
    h.client.config.devReload = true;
    h.key(...Array.from("/reload"), ctrlQ);
    kept(h, "/reload", command);
  });
  test("correcting the spelling queues the name once", () => {
    using h = open(windows);
    h.key(...Array.from("/revew"), ctrlQ);
    kept(h, "/revew", partial);
    h.key("\u007f", "\u007f", ...Array.from("iew"), ctrlQ);
    expect(prompts(h)).toEqual([queued("/review")]);
  });
  test("an unsupported name stays silently when idle or under an overlay", () => {
    using h = open(windows);
    h.key(...Array.from("/revew"));
    const overlay = h.client.ui.showOverlay({
      render: () => ["overlay"],
      invalidate() {},
    });
    h.key(ctrlQ);
    overlay.hide();
    idle(h);
    h.key(ctrlQ);
    kept(h, "/revew");
  });
}

function owners(windows: boolean) {
  test("idle: an exact name stays, silently, and Enter sends it", () => {
    using h = open(windows);
    idle(h);
    type(h, "/review");
    h.key(ctrlQ, enhanced);
    kept(h, "/review");
    expect(h.client.menu.active).toBe(true);
    h.key(enter);
    expect(prompts(h)).toHaveLength(1);
  });
  test("a picker filter that looks like a template is not queued", () => {
    using h = open(windows);
    h.client.menu.choose("Pick", h.client.menu.items, () => {});
    h.key(...Array.from("/review"), ctrlQ);
    expect(h.client.menu.choosing).toBe(true);
    kept(h, "/review");
  });
  test("an overlay over open suggestions keeps the key", () => {
    using h = open(windows);
    type(h, "/review");
    const overlay = h.client.ui.showOverlay({
      render: () => ["overlay"],
      invalidate() {},
    });
    h.key(ctrlQ);
    kept(h, "/review");
    overlay.hide();
    h.key(ctrlQ);
    expect(prompts(h)).toEqual([queued("/review")]);
  });
  test("an exact name waits while the session is not ready", () => {
    using h = open(windows);
    type(h, "/review");
    h.session.ready = false;
    h.key(ctrlQ);
    kept(h, "/review");
    expect(notes(h)).toContain("Press Ctrl+Q again when ready.");
  });
}

for (const windows of [true, false]) {
  describe(windows ? "native Windows" : "WSL", () => {
    exact(windows);
    refusals(windows);
    unsupported(windows);
    owners(windows);
  });
}

// Undo after a follow-up, by the key each platform uses.
const systems = [
  ["WSL Ctrl+Q", () => open(false), ctrlQ],
  ["WSL forwarded Alt+Enter", () => open(false), altEnter],
  ["Linux and macOS Alt+Enter", () => open(false, "Alt+Enter"), altEnter],
] as const;
type Start = () => Host;
function staysSent(start: Start, key: string) {
  for (const draft of ["/review", "/review tests", "/skill:tidy"]) {
    for (const accepted of [undefined, true]) {
      test(`${draft} does not return: accepted=${accepted}`, () => {
        using h = start();
        type(h, draft);
        h.key(key);
        if (accepted) {
          reply(h, true);
        }
        for (let press = 0; press < 3; press++) {
          h.key(undo);
          expect([text(h), h.drafts.pictures.count]).toEqual(["", 1]);
        }
        h.key("next", " words", undo);
        expect(text(h)).toBe("next");
        h.editor.setText("");
        h.key(up);
        expect(text(h)).toBe(draft);
        expect(prompts(h)).toEqual([queued(draft)]);
      });
    }
  }
}
function staysRecoverable(start: Start, key: string) {
  test("a refused template returns, and newer typing keeps its place", () => {
    using h = start();
    h.drafts.pictures.show();
    type(h, "/review tests");
    h.key(key, "newer");
    reply(h, false);
    expect(text(h)).toBe("newer");
    h.editor.setText("");
    h.drafts.recover();
    expect(text(h)).toBe("/review tests");
    expect(notes(h)).not.toContain(notSent);
    expect(notes(h)).not.toContain(uncertain);
  });
  test("a template that was never written returns as not sent", () => {
    using h = start();
    h.drafts.pictures.show();
    h.client.api.send = () => undefined;
    type(h, "/review");
    h.key(key);
    expect(text(h)).toBe("/review");
    expect(notes(h)).toContain(notSent);
    expect(notes(h)).not.toContain(uncertain);
  });
  test("an unanswered template is recovered as uncertain after a session change", () => {
    using h = start();
    h.drafts.pictures.show();
    type(h, "/review");
    h.key(key);
    h.sync.refresh(true);
    finishSwitch(h, "other");
    h.key(undo);
    expect(text(h)).toBe("");
    h.drafts.recover("parked");
    expect(text(h)).toBe("/review");
    expect(notes(h)).toContain(uncertain);
    expect(notes(h)).not.toContain(notSent);
    expect(prompts(h)).toHaveLength(1);
  });
}
for (const [name, start, key] of systems) {
  describe(`undo: ${name}`, () => {
    staysSent(start, key);
    staysRecoverable(start, key);
  });
}
test("WSL undo stops at a returned template", () => {
  using h = open(false);
  h.drafts.pictures.show();
  type(h, "/review tests");
  h.key(ctrlQ);
  reply(h, false);
  expect(text(h)).toBe("/review tests");
  h.key(undo, undo);
  expect(text(h)).toBe("/review tests");
});
test("unsent edits still undo in WSL when nothing was queued", () => {
  using h = open(false);
  h.key("/review", " tests");
  idle(h);
  h.key(ctrlQ, undo);
  expect(text(h)).toBe("/review");
});
test("Alt+Enter still runs an extension command, whose text undo may return", () => {
  using h = open(false, "Alt+Enter");
  type(h, "/hand x");
  h.key(altEnter);
  expect(prompts(h)).toHaveLength(1);
  h.key(undo);
  expect(text(h)).toBe("/hand x");
});
