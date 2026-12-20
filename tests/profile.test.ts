import { piDouble } from "./pi-double.ts";
import { expect, test } from "bun:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import piHand from "../src/index.ts";
import { contextLabel, PREAMBLE, shellOnly } from "../src/profile.ts";

function session(on: boolean, initial: Array<string>) {
  const handlers = new Map<
    string,
    (event: unknown, ctx: { hasUI: boolean }) => void
  >();
  let active = initial;
  piHand(
    piDouble<ExtensionAPI>({
      registerCommand() {},
      registerMarkdownTransformer() {},
      registerFlag() {},
      getFlag: () => on,
      getActiveTools: () => active,
      getAllTools: () => [],
      setActiveTools: (names: Array<string>) => {
        active = names;
      },
      on: handlers.set.bind(handlers),
    }),
  );
  handlers.get("session_start")!({}, { hasUI: false });
  return {
    active,
    start: (options: object) => {
      handlers.get("before_agent_start")!(
        { systemPromptOptions: options },
        { hasUI: false },
      );
      return options;
    },
  };
}

test("installation by itself does not change tools or instructions", () => {
  const tools = ["read", "edit", "bash"];
  const s = session(false, tools);
  expect(s.active).toEqual(tools);
  expect(s.start({ selectedTools: tools })).toEqual({ selectedTools: tools });
});

test("profile narrows tools without enabling Bash or mutating input arrays", () => {
  const selected = ["read", "bash", "edit"];
  expect(session(true, selected).active).toEqual(["bash"]);
  expect(selected).toHaveLength(3);
  expect(shellOnly([])).toEqual([]);
  expect(session(true, ["read"]).active).toEqual([]);
});

test("keeps project sections, skills and appended instructions", () => {
  const other = {
    contextFiles: ["project"],
    skills: ["sample"],
    appendSystemPrompt: ["review"],
  };
  const s = session(true, ["bash"]);
  expect(s.start({ ...other, selectedTools: ["read", "bash"] })).toEqual({
    ...other,
    selectedTools: ["bash"],
    customPrompt: PREAMBLE,
  });
});

test("respects custom and forced prompts", () => {
  for (const name of ["customPrompt", "forceSystemPrompt"]) {
    const cfg = { [name]: "operator prompt", selectedTools: ["bash"] };
    expect(session(true, ["bash"]).start({ ...cfg })).toEqual(cfg);
  }
});

test("unknown usage is not treated as an empty context", () => {
  expect(contextLabel()).toBe("context unknown");
  expect(contextLabel({ tokens: null, contextWindow: 100 })).toBe(
    "context unknown",
  );
  expect(contextLabel({ tokens: 0, contextWindow: 100 })).toBe(
    "context 0/100 tokens",
  );
});
