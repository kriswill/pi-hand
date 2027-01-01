// What `pi-hand --self-test` prints, and the exit code that scripts rely on.
import { afterAll, expect, test } from "bun:test";
import { cpSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { checklist, whole } from "../tui/checklist.ts";
import { tree } from "./config-fixture.ts";

function list(color = false) {
  let text = "";
  const checks = checklist((more) => (text += more), { color });
  // The time is the only part that differs between two runs.
  return { ...checks, text: () => text.replace(/\d+\.\d s/u, "0.0 s") };
}
const broken = (message: string) => () => {
  throw Error(message);
};

test("the list has a line for each check, and passes with a warning", async () => {
  const { section, check, end, text } = list();
  section("Installation");
  await check("Runtime", () => "Bun 1.5.0");
  section("Your settings");
  await check("Settings file", () => ({ warning: "ignored: client.wam." }));
  expect(end()).toBe(0);
  expect(text()).toBe(`Installation
  ✓ Runtime               Bun 1.5.0
Your settings
  ! Settings file         ignored: client.wam.

2 checks passed in 0.0 s, 1 with a warning.
`);
});
test("a failed check says what to do, and only what needs it is skipped", async () => {
  const { check, end, text } = list();
  await check("Bash", broken("not found"), { help: "Install Bash." });
  let ran = false;
  const run = () => String((ran = true));
  await check("Bash command", run, { needs: ["Bash"] });
  await check("File names", run, { needs: ["Bash command"] });
  expect(ran).toBe(false);
  await check("Resume", () => "4 messages back");
  await check("No tools", broken("1 offered\n  with --no-tools"));
  expect(end()).toBe(1);
  expect(text()).toBe(`  ✗ Bash                  not found
                          Install Bash.
  – Bash command          skipped: needs Bash
  – File names            skipped: needs Bash
  ✓ Resume                4 messages back
  ✗ No tools              1 offered with --no-tools

2 of 5 checks failed.
`);
});
test("one check that passes and one that fails are counted as such", async () => {
  const good = list();
  await good.check("Runtime", () => "Bun");
  expect(good.end()).toBe(0);
  expect(good.text()).toEndWith("\n1 check passed in 0.0 s.\n");
  const bad = list();
  await bad.check("Runtime", broken("old"));
  expect(bad.end()).toBe(1);
  expect(bad.text()).toEndWith("\n1 of 1 check failed.\n");
});
test("long texts fit in 80 columns, and a path stays in one piece", async () => {
  const { check, text } = list();
  const path = `/home/${"long/".repeat(16)}config.toml`;
  const words = "several words that go on for a while ".repeat(4);
  await check("Settings file", broken(`The file ${path}: ${words}`));
  const lines = text().trimEnd().split("\n");
  expect(lines.length).toBeGreaterThan(3);
  expect(lines.filter((line) => line.length >= 80)).toEqual([
    `${" ".repeat(26)}${path}:`,
  ]);
});
test("a path with spaces stays as it is and in one piece", async () => {
  const { check, text } = list();
  const folder = "/home/My  Name/a folder (1)";
  const path = `${folder}/some more words/config.toml`;
  await check("Bash", () => whole(path));
  const words = "several words that go on for a while";
  const wrong = `The file ${path}: ${words}, and "${folder}" ${words}.`;
  await check("Settings file", () => {
    throw Error(wrong, { cause: path });
  });
  const lines = text()
    .split("\n")
    .map((line) => line.slice(26));
  expect(lines[0]).toBe(path);
  expect(lines).toContain(`${path}:`);
  expect(lines.filter((line) => line.includes(`"${folder}"`))).toHaveLength(1);
});
test("marks have color only when asked", async () => {
  for (const color of [false, true]) {
    const { check, text } = list(color);
    await check("Runtime", () => "Bun");
    // Without colors in this process, there is nothing to ask for.
    const plain = !!process.env.NO_COLOR || process.env.TERM === "dumb";
    expect(text().includes("\u001b[")).toBe(color && !plain);
  }
});
test("no row appears after an interruption", async () => {
  const stop = new AbortController();
  let text = "";
  const { check } = checklist((more) => (text += more), {
    color: false,
    signal: stop.signal,
  });
  const during = check("Start", () => {
    stop.abort();
    throw Error("Pi exited");
  });
  await expect(during).rejects.toThrow();
  await expect(check("Resume", () => "fine")).rejects.toThrow();
  expect(text).toBe("");
});

// The real thing, as `bun start --self-test`, in a home of its own.
const t = tree();
afterAll(t.remove);
const checkout = join(import.meta.dir, "..");
function selfTest(name: string, settings?: string, root = checkout) {
  const home = t.dir(name);
  const temporary = t.dir(name, "tmp");
  if (settings !== undefined) {
    t.write(`${name}/.config/pi-hand/config.toml`, settings);
  }
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "--config=/dev/null",
      join(root, "start.ts"),
      "--self-test",
    ],
    {
      cwd: root,
      env: {
        HOME: home,
        TMPDIR: temporary,
        PATH: process.env.PATH,
        // Bun keeps large sources there that it has read, in any program.
        BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const file = t.at(name, ".config/pi-hand/config.toml");
  return { child, left: () => readdirSync(temporary), home, file };
}
const unix = test.skipIf(process.platform === "win32");
unix(
  "the self-test passes, and names ignored settings without values",
  async () => {
    const settings = "[client]\nwam = 'SECRET'\n";
    const { child, left, home, file } = selfTest("My  Name", settings);
    const text = await new Response(child.stdout).text();
    expect(await child.exited).toBe(0);
    expect(text).toMatch(/^pi-hand \S+ · Bun \S+ · source\n\nInstallation\n/u);
    expect(text).toMatch(/^ {2}! Settings file /mu);
    expect(text).toMatch(/,\s+ignored: client\.wam\.$/mu);
    expect(text).toContain(`${file},`);
    expect(text).not.toContain("SECRET");
    expect(text).not.toContain("\u001b");
    expect(text.match(/^ {2}✓ /gmu)).toHaveLength(12);
    expect(text).toMatch(
      /\n\n13 checks passed in \S+ s, 1 with a warning\.\n$/u,
    );
    expect(left()).toEqual([]);
    expect(readdirSync(home).toSorted()).toEqual([".config", "tmp"]);
  },
  60_000,
);
unix(
  "./pi-hand --self-test in a checkout does the same",
  async () => {
    const child = Bun.spawn([join(checkout, "pi-hand"), "--self-test"], {
      cwd: t.dir("script"),
      env: { HOME: t.dir("script"), PATH: process.env.PATH },
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(await new Response(child.stdout).text()).toContain(
      "\n\n13 checks passed in ",
    );
    expect(await child.exited).toBe(0);
  },
  60_000,
);
unix(
  "settings that stop a launch fail the self-test, and nothing else does",
  async () => {
    const settings = "[client]\nwasm = 'SECRET'\n";
    const { child, left, file } = selfTest("My  broken one", settings);
    const text = await new Response(child.stdout).text();
    expect(await child.exited).toBe(1);
    expect(text.replaceAll(/\s+/gu, " ")).toContain(
      "config.toml: wasm must be true or false. Nothing was started.",
    );
    expect(text).toContain(`${file}:`);
    expect(text).not.toContain("SECRET");
    expect(text.match(/^ {2}[✗–] .{13}/gmu)).toEqual(["  ✗ Settings file"]);
    expect(text).toEndWith("\n1 of 13 checks failed.\n");
    expect(left()).toEqual([]);
  },
  60_000,
);
unix(
  "an interrupted self-test removes its folder",
  async () => {
    const { child, left } = selfTest("stopped");
    let text = "";
    for await (const chunk of child.stdout) {
      text += new TextDecoder().decode(chunk);
      if (text.includes("stand-in")) {
        // Its first Pi is starting.
        await Bun.sleep(100);
        child.kill("SIGINT");
        break;
      }
    }
    expect(await child.exited).toBe(130);
    expect(left()).toEqual([]);
  },
  60_000,
);
unix(
  "a Pi that answers and then ends with an error fails the self-test",
  async () => {
    const copy = t.dir("copy");
    for (const name of [
      "package.json",
      "start.ts",
      "src",
      "tui",
      "wasm",
      "tests/fixture.ts",
      "tests/native-rpc.ts",
      "tests/node-loopback.ts",
    ]) {
      cpSync(join(checkout, name), join(copy, name), { recursive: true });
    }
    symlinkSync(join(checkout, "node_modules"), join(copy, "node_modules"));
    const cli = "@earendil-works/pi-coding-agent/dist/bun/cli.js";
    t.write(
      "copy/scripts/bun-bin/pi",
      `#!/bin/sh
bun --no-env-file --config=/dev/null "${copy}/node_modules/${cli}" "$@"
exit 17
`,
      0o755,
    );
    const { child, left } = selfTest("exits", undefined, copy);
    const text = await new Response(child.stdout).text();
    expect(text).toMatch(/^ {2}✗ Start +Pi exited \(17\)/mu);
    expect(text).toMatch(/^ {2}– No tools +skipped: needs Start$/mu);
    expect(await child.exited).toBe(1);
    expect(left()).toEqual([]);
  },
  60_000,
);
