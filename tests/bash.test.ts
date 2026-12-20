import { piDouble } from "./pi-double.ts";
import { expect, test } from "bun:test";
import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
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
    let tool!: ToolDefinition;
    registerBash(
      piDouble<ExtensionAPI>({
        getSettings: () => ({}),
        registerTool: (definition: ToolDefinition) => {
          tool = definition;
        },
      }),
      dir,
    );
    const ctx = piDouble<ExtensionToolContext>({
      model: undefined,
      thinkingLevel: "off",
      cwd: dir,
      sessionManager: {
        getSessionId: () => "fixture",
        getSessionFile: () => undefined,
      },
    });
    const pending = tool.execute(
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
    expect(result.content[0]).toMatchObject({
      text: expect.stringContaining("Command aborted"),
    });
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
