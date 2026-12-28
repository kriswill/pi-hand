// A summary that was written but not saved is offered again, until the Studio
// closes.
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { expect, test } from "bun:test";
import { setupContext } from "../src/context/commands.ts";
import { draftProgress, readSnapshot } from "../src/context/inspector.ts";
import { kind } from "../src/context/projection.ts";
import { pair, state, stop, user } from "./context-fixture.ts";
import { assistantMessage } from "./messages.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";

function drafting(text: string) {
  const registry = context().modelRegistry;
  const model = required(registry.getAll().find((m) => m.api !== "pi-virtual"));
  registry.streamSimple = () => {
    const stream = createAssistantMessageEventStream();
    stream.end(assistantMessage({ content: [{ type: "text", text }] }));
    return stream;
  };
  return { model, modelRegistry: registry };
}
type Step = {
  // The key on which entry, what is typed, and the answer to the confirmation.
  key: "e" | "s" | "u";
  title?: string;
  type?: string;
  yes?: boolean;
};
function command(s: ReturnType<typeof state>, saved: Array<unknown>) {
  const pi = api({
    on: hooks().on,
    getFlag: (key) => key === "hand-client",
    getActiveTools: () => [],
    appendUsage: () => {},
    appendEntry: (_, data) => {
      saved.push(data);
      s.append({ type: "custom", customType: kind, data });
    },
  });
  return setupContext(pi, () => true);
}
// Every step opens an editor. What it starts with is recorded.
async function studio(...sessions: Array<Array<Step>>) {
  const s = state([
    user,
    ...pair("a", "First"),
    ...pair("b", "Second"),
    stop,
    user,
    stop,
  ]);
  const offered: Array<string | undefined> = [];
  const details: Array<string> = [];
  const saved: Array<unknown> = [];
  let steps: Array<Step> = [];
  let step: Step | undefined;
  const ctx = context({
    sessionManager: s,
    mode: "rpc",
    hasUI: true,
    isIdle: () => true,
    hasPendingMessages: () => false,
    isProjectTrusted: () => true,
    ...drafting("Model draft"),
    ui: {
      notify() {},
      setStatus() {},
      select: async (title, options) => {
        if (title === draftProgress) {
          return new Promise(() => {});
        }
        const { proposal, entries } = required(readSnapshot(options));
        if (proposal) {
          return "e";
        }
        step = steps.shift();
        const name = step?.title ?? "First";
        const at = entries.findIndex((entry) => entry.title === name);
        return step?.key === "u" ? "undo" : step && `${step.key}:${at}`;
      },
      editor: async (_title, prefill) => {
        offered.push(prefill);
        return step?.type;
      },
      confirm: async (_title, detail) => {
        if (detail.startsWith("Send only")) {
          return true;
        }
        details.push(detail);
        return !!step?.yes;
      },
    },
  });
  const review = command(s, saved);
  for (steps of sessions) {
    await review("review", ctx);
  }
  return { offered, details, saved };
}

test("No and Esc keep the text for that entry, and saving ends it", async () => {
  const { offered, details, saved } = await studio([
    { key: "e", type: "A long thought" },
    { key: "e", title: "Second", type: undefined },
    // Esc in the editor: what was kept before stays.
    { key: "e", type: undefined },
    { key: "e", type: "A longer thought", yes: true },
    { key: "e", type: undefined },
  ]);
  expect(offered).toEqual([
    "",
    "",
    "A long thought",
    "A long thought",
    "A longer thought",
  ]);
  expect(details[0]).toContain("No keeps this text for e.");
  expect(saved).toMatchObject([{ text: "A longer thought" }]);
});
test("a text that is too long is kept too, and an emptied one is not", async () => {
  const long = "x".repeat(501);
  const { offered, saved } = await studio([
    { key: "e", type: long },
    { key: "e", type: " " },
    { key: "e" },
  ]);
  expect(offered).toEqual(["", long, ""]);
  expect(saved).toEqual([]);
});
test("closing the Studio forgets it", async () => {
  const { offered } = await studio(
    [{ key: "e", type: "Gone" }],
    [{ key: "e" }],
  );
  expect(offered).toEqual(["", ""]);
});
test("an edited model draft is kept, and stays the model's", async () => {
  const { offered, saved } = await studio([
    { key: "s", type: "Edited draft" },
    { key: "e", type: "Edited twice", yes: true },
  ]);
  expect(offered).toEqual(["Model draft", "Edited draft"]);
  expect(saved).toMatchObject([{ text: "Edited twice", author: "model" }]);
});
test("a saved summary keeps its author when opened again, undone and redone", async () => {
  const { details, saved } = await studio([
    { key: "s", type: "Edited draft", yes: true },
    { key: "e", type: "Edited draft", yes: true },
    { key: "u", yes: true },
    { key: "u", yes: true },
  ]);
  expect(details).toHaveLength(4);
  for (const detail of details) {
    expect(detail).toContain("[Model summary of Bash output] Edited draft");
  }
  for (const decision of saved) {
    expect(decision).toMatchObject({ author: "model" });
  }
  const own = await studio([
    { key: "e", type: "Written", yes: true },
    { key: "e", type: "Written again", yes: true },
  ]);
  expect(own.details[1]).toContain("[Manual summary of Bash output] Written");
});
test("a redone summary does not promise to keep a text", async () => {
  const { details } = await studio([
    { key: "e", type: "Written", yes: true },
    { key: "u", yes: true },
    { key: "u", yes: false },
  ]);
  expect(details[0]).toContain("No keeps this text for e.");
  expect(details[1]).toMatch(/~\d+ → ~\d+ tokens\n/);
  expect(details[2]).toContain("] Written");
  expect(details[2]).not.toContain("No keeps");
});
