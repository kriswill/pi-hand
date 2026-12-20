import { promptOptions, hooks as listeners } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";

import { expect, test } from "bun:test";

import piHand from "../src/index.ts";
import { contextLabel, PREAMBLE, shellOnly } from "../src/profile.ts";

function session(on: boolean, initial: Array<string>) {
  const handlers = listeners();
  let active = initial;
  piHand(
    api({
      registerCommand() {},
      registerMarkdownTransformer() {},
      registerFlag() {},
      getFlag: () => on,
      getActiveTools: () => active,
      getAllTools: () => [],
      setActiveTools: (names: Array<string>) => {
        active = names;
      },
      on: handlers.on,
    }),
  );
  handlers.fire("session_start", {}, context({ hasUI: false }));
  return {
    active,
    start: (fields: Parameters<typeof promptOptions>[0]) => {
      const options = promptOptions(fields);
      handlers.fire(
        "before_agent_start",
        { systemPromptOptions: options },
        context({ hasUI: false }),
      );
      return options;
    },
  };
}

test("installation by itself does not change tools or instructions", () => {
  const tools = ["read", "edit", "bash"];
  const s = session(false, tools);
  expect(s.active).toEqual(tools);
  expect(s.start({ selectedTools: tools })).toEqual(
    promptOptions({ selectedTools: tools }),
  );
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
    contextFiles: [{ path: "test", content: "project" }],
    skills: [
      {
        name: "sample",
        description: "",
        filePath: "",
        baseDir: "",
        sourceInfo: {
          source: "fixture",
          path: "",
          scope: "user" as const,
          origin: "top-level" as const,
        },
        disableModelInvocation: false,
      },
    ],
    appendSystemPrompt: "review",
  };
  const s = session(true, ["bash"]);
  expect(s.start({ ...other, selectedTools: ["read", "bash"] })).toEqual(
    promptOptions({
      ...other,
      selectedTools: ["bash"],
      customPrompt: PREAMBLE,
    }),
  );
});

test("respects custom and forced prompts", () => {
  for (const name of ["customPrompt", "forceSystemPrompt"]) {
    const cfg = { [name]: "operator prompt", selectedTools: ["bash"] };
    expect(session(true, ["bash"]).start({ ...cfg })).toEqual(
      promptOptions(cfg),
    );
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
