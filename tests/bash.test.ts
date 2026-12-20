import { context } from "./pi-fixture.ts";

import { expect, test } from "bun:test";
import { required } from "./required.ts";
import type { Bash } from "../src/bash.ts";
import { mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerBash } from "../src/bash.ts";

test("aborting a running Pi shell removes its partial overflow file", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-abort-")));
  const old = process.env.TMPDIR;
  const controller = new AbortController();
  try {
    process.env.TMPDIR = dir;
    await writeFile(join(dir, "log"), "x".repeat(250_000));
    const ctx = context({
      model: undefined,
      thinkingLevel: "off",
      cwd: dir,
      sessionManager: {
        getSessionId: () => "fixture",
        getSessionFile: () => undefined,
      },
    });
    const pending = registeredTool(dir).execute(
      "test",
      {
        description: "Wait for cancellation",
        command: "cat log; sleep 4",
        timeout: 3,
      },
      controller.signal,
      undefined,
      ctx,
    );
    const deadline = Date.now() + 1500;
    while ((await readdir(dir)).length === 1 && Date.now() < deadline) {
      await Bun.sleep(10);
    }
    const files = await readdir(dir);
    controller.abort();
    const result = await pending;
    expect(files.some((file) => file.startsWith("pi-hand-"))).toBe(true);
    expect(result.isError).toBe(true);
    const item = required(result.content[0]);
    expect(item.type === "text" && item.text).toContain("Command aborted");
    expect(await readdir(dir)).toEqual(["log"]);
  } finally {
    controller.abort();
    if (old === undefined) {
      delete process.env.TMPDIR;
    } else {
      process.env.TMPDIR = old;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

function registeredTool(dir: string) {
  const tools: Array<Bash> = [];
  registerBash(
    {
      getActiveTools: () => [],
      setActiveTools() {},
      getSettings: () => ({}),
      registerTool: (definition) => {
        tools.push(definition);
      },
    },
    dir,
  );
  return required(tools[0]);
}
