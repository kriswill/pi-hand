// Tab in PowerShell, as far as it can be tested without one: what the script asks, and what
// the launchers answer. tests/completions.ps1 presses the key on Windows.
import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { typedWords } from "../tui/complete.ts";
import { completions } from "../tui/completions.ts";
import { tree } from "./config-fixture.ts";

const root = resolve(import.meta.dir, "..");
const script = completions("--completions=powershell");
// Without .cmd: cmd.exe would take a node.cmd of the folder that the terminal opens in.
const line =
  "\npi-hand completions powershell | Out-String | Invoke-Expression\n";
/** As the script does it: [Uri]::EscapeDataString also escapes !'()*. */
const sent = (...words: Array<string>) =>
  [
    "1",
    ...words.map((word) =>
      encodeURIComponent(word).replaceAll(
        /[!'()*]/gu,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
      ),
    ),
  ].join(" ");
const hostile = [
  'a" & echo.>ran & "',
  "%PATH% ^& $(touch ran) `touch ran`",
  "it's | <x> !x! 漢字 🦊",
  "line\r\nbreak\ttab",
  "",
];
/** Titles that would act in PowerShell or in cmd.exe. */
const title = 'it\'s $(touch ran) "q" & %PATH% ‘x’ 漢字 é';

function setup() {
  const t = tree();
  const project = t.dir("project");
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = t.at("agent");
  const dir = SessionManager.create(project).getSessionDir();
  if (old === undefined) {
    delete process.env.PI_CODING_AGENT_DIR;
  } else {
    process.env.PI_CODING_AGENT_DIR = old;
  }
  mkdirSync(dir, { recursive: true });
  const id = "01234567-89ab-7def-8000-000012345678";
  writeFileSync(
    join(dir, `2026-12-19T06-15-18-755Z_${id}.jsonl`),
    [
      { type: "session", id, cwd: project },
      { type: "message", message: { role: "user", content: "x" } },
      { type: "session_info", name: title },
    ]
      .map((entry) => `${JSON.stringify(entry)}\n`)
      .join(""),
  );
  const tab = (words: string | undefined, ...extra: Array<string>) => {
    const { stdout, stderr, exitCode } = Bun.spawnSync(
      [join(root, "pi-hand"), "--complete", "powershell", ...extra],
      {
        cwd: project,
        env: {
          PATH: process.env.PATH,
          HOME: t.at(),
          PI_CODING_AGENT_DIR: t.at("agent"),
          ...(words === undefined ? null : { PI_HAND_WORDS: words }),
        },
      },
    );
    return {
      out: stdout.toString(),
      error: stderr.toString(),
      code: exitCode,
    };
  };
  return { t, tab };
}

test("words come out of the variable as they were typed", () => {
  for (const words of [hostile, [""], ["resume", ""], ["a b", "-"]]) {
    expect(typedWords(sent(...words))).toEqual(words);
  }
  // Another version's form, and what is none at all.
  for (const other of [undefined, "", "1", "2 res", "res", "1 %E0%A4%A"]) {
    expect(() => typedWords(other)).toThrow();
  }
});
test.skipIf(process.platform === "win32")(
  "the launcher answers PowerShell from the variable, and only from there",
  () => {
    const { t, tab } = setup();
    const none = { out: "", error: "", code: 0 };
    try {
      expect(tab(sent("res"))).toEqual({
        ...none,
        out: "resume\tOpen a saved session; without an ID, pick from a list\n",
      });
      const { out } = tab(sent("resume", ""));
      expect(out).toStartWith(`12345678\t${title} · `);
      expect(out.trimEnd().split("\n")).toHaveLength(1);
      expect(tab(sent("resume", "f"))).toEqual(none);
      expect(tab(sent("--config", "x")).out).toBe(":files\n");
      for (const word of hostile) {
        const { out, error } = tab(sent("--model", word, "--thinking", "h"));
        expect([word, out, error]).toEqual([word, "high\n", ""]);
        expect(tab(sent(word || "nope", ""))).toEqual(none);
      }
      for (const words of [undefined, "", "1", "2 res", "1 %E0%A4%A"]) {
        expect(tab(words, "res")).toEqual(none);
      }
    } finally {
      t.remove();
    }
  },
  30_000,
);
test("the script survives an old code page and leaves the session alone", () => {
  // PowerShell 5.1 reads it in the console's code page.
  expect(script).toMatch(/^[\n\u0020-\u007e]+$/u);
  expect(script).toContain(
    "-Native -CommandName pi-hand, pi-hand.cmd, pi-hand.ps1, ph, ph.cmd ",
  );
  // The child's environment and encoding are set, never those of the shell.
  expect(script).toContain("$environment['PI_HAND_WORDS']");
  expect(script).toContain("StandardOutputEncoding");
  expect(script).not.toMatch(
    /\$env:\w+\s*=|\[Console\]|SetEnvironmentVariable|\$global:\w+\s*=|Invoke-Expression|\biex\b/iu,
  );
  // No typed word is part of a command line.
  expect(script.match(/--complete \w+/gu)).toEqual(["--complete powershell"]);
});
test("only what starts with a letter stays without quotes", () => {
  const pattern = /-notmatch '(\^[^']*\$)'/u.exec(script)?.[1] ?? "";
  const bare = new RegExp(pattern, "iu");
  for (const word of ["resume", "self-test", "f1234567", "--no-mcp"]) {
    expect([word, bare.test(word)]).toEqual([word, true]);
  }
  for (const word of [
    "0b101010",
    "12345678",
    "1234567d",
    "1234e567",
    "25ff63a8",
    "--",
    "-1",
    "--1",
    "a b",
    "a;b",
    "a$b",
    "a'b",
    "",
  ]) {
    expect([word, bare.test(word)]).toEqual([word, false]);
  }
});
test("the guide and both documents have the line for the profile", () => {
  const guide = completions("--completions");
  expect(guide).toContain("$PROFILE");
  expect(guide.replaceAll(/^ +/gmu, "")).toContain(line);
  for (const file of ["docs/WINDOWS.md", "docs/CLIENT.md"]) {
    expect(readFileSync(join(root, file), "utf8")).toContain(line);
  }
  for (const text of [
    guide,
    readFileSync(join(root, "docs/WINDOWS.md"), "utf8"),
  ]) {
    expect(text).toContain(
      "Set-ExecutionPolicy -Scope CurrentUser RemoteSigned",
    );
  }
});
