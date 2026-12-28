import { required } from "./required.ts";
import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { discoverProviders } from "../tui/login.ts";
import { CommandMenu } from "../tui/commands.ts";
import { filter } from "../tui/filter.ts";

const compareArgs = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  String(a).localeCompare(String(b));
test("login mirrors every interactive method in the isolated Pi CLI registry", async () => {
  const dir = await realpath(
    await mkdtemp(join(tmpdir(), "pi-hand-providers-")),
  );
  try {
    const pi = await ModelRuntime.create({
      modelsPath: null,
      authPath: join(dir, "auth.json"),
      refreshOnCreate: false,
      allowModelNetwork: false,
    });
    const rows = await discoverProviders(pi);
    const expected = pi
      .getProviders()
      .flatMap(({ id, auth }) => [
        ...(auth.oauth ? [[id]] : []),
        ...(auth.apiKey?.login ? [[id, "--api-key"]] : []),
      ]);
    expect(
      rows.flatMap((r) => (r.args ? [r.args] : [])).sort(compareArgs),
    ).toEqual(expected.sort(compareArgs));
    expect(new Set(rows.map((r) => r.name)).size).toBe(rows.length);
    const first = (q: string) => filter(rows, q)[0]?.name;
    expect(first("CLAUDE subscription")).toBe("Anthropic Claude Pro/Max");
    expect(first("anthropic api key")).toBe("Anthropic API key");
    expect(first("openai-codex")).toContain("ChatGPT");
    expect(first("github-copilot oauth")).toBe("GitHub Copilot OAuth");
    expect(first("gemini")).toBe("Google API key");
    expect(first("Grok")).toBe("xAI OAuth");
    expect(first("OpenRouter OAuth")).toBe("OpenRouter OAuth");
    expect(first("nonexistent-method")).toBeUndefined();
    const sample = required(pi.getProvider("anthropic"));
    const custom = await discoverProviders({
      getProviders: () => [
        { ...sample, id: "sample", name: "Sample" },
        { ...sample, id: "second", name: "Sample" },
        { ...sample, id: "ambient", name: "External", auth: {} },
        { ...sample, id: "--flag", name: "Flag" },
        { ...sample, id: "bad\nname", name: "Bad" },
        { ...sample, id: "external", name: "Shadowed" },
      ],
      getModels: () => [],
      listCredentials: async () => [{ providerId: "sample", type: "oauth" }],
    });
    expect(custom.map((r) => r.args)).toEqual([
      ["sample"],
      ["sample", "--api-key"],
      ["second"],
      ["second", "--api-key"],
      undefined,
    ]);
    expect(required(custom[0]).description).toContain("saved");
    expect(custom.slice(1).every((r) => !r.description.includes("saved"))).toBe(
      true,
    );
    expect(new Set(custom.map((r) => r.name)).size).toBe(custom.length);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Pi profile providers and their local models are searchable without a live connection", async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-profile-")));
  try {
    const modelsPath = join(dir, "models.json");
    await writeFile(
      modelsPath,
      JSON.stringify({
        providers: {
          "lab-provider": {
            name: "Lab Sandbox",
            baseUrl: "http://127.0.0.1:1/v1",
            api: "openai-completions",
            models: [{ id: "synthetic-model" }],
          },
        },
      }),
    );
    const pi = await ModelRuntime.create({
      modelsPath,
      authPath: join(dir, "auth.json"),
      refreshOnCreate: false,
      allowModelNetwork: false,
    });
    const rows = await discoverProviders(pi);
    for (const term of ["lab-provider", "Lab Sandbox", "synthetic-model"]) {
      expect(filter(rows, term).map((row) => row.name)).toEqual([
        "Lab Sandbox API key",
      ]);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a late provider response cannot reopen a cancelled or replaced picker", () => {
  const menu = new CommandMenu(() => 20);
  const loading = () =>
    menu.choose("Loading", [], () => {
      throw Error("no choice");
    });
  const current = loading();
  menu.change("anthropic");
  expect(current()).toBe(true);
  menu.handle(
    "\u001b",
    "",
    () => {},
    () => {},
  );
  expect(current()).toBe(false);
  const next = loading();
  loading();
  expect(next()).toBe(false);
});
