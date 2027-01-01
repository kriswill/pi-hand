// What Tab offers after ph and pi-hand, without a shell. tests/completions.test.ts presses
// the key in real ones.
import { expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import { prepare } from "../src/config/launch.ts";
import { strategies } from "../src/context/strategy.ts";
import { candidates } from "../tui/complete.ts";
import { savedSessions } from "../tui/complete-sessions.ts";
import { completions } from "../tui/completions.ts";
import { parseLaunch } from "../tui/launch.ts";
import { usage } from "../tui/options.ts";
import { resolveShortSession } from "../tui/resume.ts";
import { alone, commands, known, words } from "../tui/words.ts";
import { tree } from "./config-fixture.ts";

/** The last word is the one at the cursor. */
const offered = (line: string) => {
  const found = candidates(line.split(" "));
  return typeof found === "string"
    ? found
    : found.map(({ value }) => value).join(" ");
};
const levels: Record<RpcSessionState["thinkingLevel"], true> = {
  off: true,
  minimal: true,
  low: true,
  medium: true,
  high: true,
  xhigh: true,
  max: true,
};
const all = commands.map(({ name }) => name).join(" ");
const inner = "continue resume login demo";
const table: Record<string, string> = {
  "": all,
  res: all,
  "wasm ": inner,
  "wasm r": inner,
  "config ": "show get set unset",
  "config show ": "",
  "help ": "flags",
  "strategy ": "passive selective",
  "strategy --config a.toml ": "passive selective",
  "strategy selective ": "",
  "strategy -": "--config",
  "help flags ": "",
  "completions ": "bash zsh fish powershell",
  "completions bash ": "",
  "resume ": "sessions",
  "-r ": "sessions",
  "wasm resume ": "sessions",
  "wasm -r ": "sessions",
  "--resume ": "sessions",
  "wasm --resume ": "sessions",
  "--no-mcp --resume 25": "sessions",
  "resume 25ff63a8 ": "",
  "continue ": "",
  "wasm continue ": "",
  "doctor ": "",
  "doctor -": "",
  "doctor --thinking ": "",
  "nope ": "",
  "nope -": "",
  "--nope ": "",
  "--no-mcp ": "",
  "--thinking ": Object.keys(levels).join(" "),
  "resume 25ff63a8 --thinking h": Object.keys(levels).join(" "),
  "--hand-strategy ": strategies.join(" "),
  "--config ": "files",
  "config --config ": "files",
  "config show --config a": "files",
  "--session ": "files",
  "--session --config ": "files",
  "--session --no-wasm ": "files",
  "--thinking --config a.toml ": Object.keys(levels).join(" "),
  "--thinking --config=a.toml --wasm ": Object.keys(levels).join(" "),
  "--model --config a.toml ": "",
  "r ": "sessions",
  "w ": inner,
  "w r ": "sessions",
  "w resume ": "sessions",
  "w r 25ff63a8 ": "",
  "resume resume ": "",
  "resume --no-mcp ": "",
  "login --resume ": "",
  "wasm wasm ": "",
  "config --config a.toml ": "show get set unset",
  "completions --no-wasm ": "bash zsh fish powershell",
  "--model ": "",
  "--provider ": "",
  "--tools ": "",
  "--hand-settings ": "",
  "config -": "--config",
  "config --config a -": "",
  "config --config=a -": "",
  "--completions -": "",
  "--completions=zsh -": "",
  "--help ": "",
  "--self-test ": "",
  "--self-test -": "",
};
test("each place offers what can stand there", () => {
  for (const [line, want] of Object.entries(table)) {
    expect([line, offered(line)]).toEqual([line, want]);
  }
});
const choices = (line: string) =>
  offered(line)
    .split(" ")
    .filter((option) =>
      /^--(?:continue|resume|session|no-session)$/u.test(option),
    );
test("a command that opens a list goes with a new session", () => {
  expect(choices("-").length).toBe(4);
  for (const line of ["resume", "r", "w r", "resume --no-mcp"]) {
    expect([line, choices(`${line} -`)]).toEqual([line, []]);
    expect(offered(`${line} -`)).toContain("--model");
  }
  for (const line of ["login", "wasm login", "login --model m"]) {
    expect([line, choices(`${line} -`)]).toEqual([line, ["--no-session"]]);
  }
});
test("a file name switches nothing off, and --config=FILE counts as --config", () => {
  const after = offered("--config a.toml -");
  expect(after).toContain("--model");
  expect(after).not.toMatch(/--config|--no-session/u);
  for (const line of [
    "--config completions.toml -",
    "--config=completions.toml -",
    "--config=a.toml -",
  ]) {
    expect([line, offered(line)]).toEqual([line, after]);
  }
  expect(offered("--session completions.jsonl -")).toBe(
    offered("--session a.jsonl -"),
  );
});
test("what stands alone is not offered after a settings file", () => {
  for (const file of ["--config a.toml", "--config=a.toml"]) {
    const after = offered(`${file} -`).split(" ");
    expect(after).toContain("--model");
    expect(after.filter((option) => alone.has(option))).toEqual([]);
  }
  expect(offered("-").split(" ")).toContain("--version");
});
test("a short form from the table works, and only full words are offered", () => {
  const forms = commands.flatMap(({ name, short, letter }) =>
    [short ?? [], letter ?? []].flat().map((form) => ({ name, form })),
  );
  expect(forms.length).toBeGreaterThan(3);
  for (const { name, form } of forms) {
    for (const before of ["", "wasm "]) {
      const after = (word: string) =>
        ["", "-"].map((cursor) => offered(`${before}${word} ${cursor}`));
      expect([form, after(form)]).toEqual([form, after(name)]);
    }
    expect(`${all} ${inner}`.split(" ")).not.toContain(form);
  }
});
test("every option is offered where it starts, and no internal one", () => {
  const first = offered("-").split(" ");
  const listed = new Set(usage.match(/--[a-z][a-z-]*[a-z]/gu));
  if (process.platform === "win32") {
    listed.delete("--workspace");
  }
  expect(first.toSorted()).toEqual([...listed, "--help"].toSorted());
  for (const option of first) {
    expect(option === "--help" || known.has(option)).toBe(true);
  }
});
/** Fails for a command line that would start nothing. Reads no settings. */
async function launches(argv: Array<string>) {
  const rest = argv.filter((arg) => !/^--(?:no-)?wasm$/u.test(arg));
  expect(argv.length - rest.length).toBeLessThan(2);
  const at = rest.findIndex((arg) => /^--config(?:=|$)/u.test(arg));
  expect(at >= 0 && rest.includes("--no-session")).toBe(false);
  const plain =
    at < 0 ? rest : rest.toSpliced(at, rest[at] === "--config" ? 2 : 1);
  const [first = ""] = plain;
  if (first === "--self-test") {
    // It starts before anything looks at the settings.
    expect(argv).toEqual([first]);
    return;
  }
  if (alone.has(first) || first === "--help") {
    // With the settings file, which these refuse.
    const settled = await prepare(rest, { launch: "/", isolated: true });
    expect(settled?.args).toEqual(plain);
    return;
  }
  if (plain[0] === "config") {
    expect(plain).toEqual(["config", "show"]);
    return;
  }
  const settled = await prepare(
    plain.filter((arg) => /feedback|edits|read-only/u.test(arg)),
    { launch: "/", isolated: true },
  );
  expect(settled).toBeDefined();
  const { args, short } = parseLaunch(
    plain.filter(
      (arg) => !/^--(?:no-hand-feedback|hand-auto-edits)$/u.test(arg),
    ),
    "",
  );
  const choices = new Set(["--session", "--continue", "--no-session"]);
  const chosen = args.filter((arg) => choices.has(arg)).length;
  expect(chosen + (short === undefined ? 0 : 1)).toBeLessThan(2);
}
test("nothing is offered that a launch would refuse", async () => {
  for (const line of [
    "",
    "continue",
    "resume",
    "resume 25ff63a8",
    "login",
    "wasm",
    "wasm continue",
    "wasm resume 25ff63a8",
    "w login",
    "login --no-session",
    "--model --config a.toml m",
    "config",
    "demo",
    "--no-mcp",
    "--no-wasm",
    "--hand-telemetry",
    "--no-session",
    "--session a.jsonl",
    "--config a.toml",
    "--config=a.toml",
    "--no-wasm --config a.toml",
    "--thinking low --model m",
  ]) {
    const before = line.split(" ").filter(Boolean);
    const options = offered(`${line}${line ? " " : ""}-`).split(" ");
    for (const option of options.filter(Boolean)) {
      expect(before).not.toContain(option);
      const value = option === "--hand-strategy" ? "passive" : "low";
      const added = known.get(option) ? [option, value] : [option];
      await launches(words([...before, ...added]));
    }
  }
});

const nasty = [
  `it's "quoted" \`touch ran\` $(touch ran) \${HOME} a:b\\:c %F{red}`,
  "tab\there\nline\r\u001b[31mred\u001b]0;title\u0007 \u009b2J \u202eback\u2028",
  "🦊 família 👩‍👩‍👧 漢字",
  "x".repeat(300),
  "漢".repeat(300),
];
const uuid = (n: number) =>
  `01234567-89ab-7def-8000-${String(n).padStart(12, "0")}`;
/** A temporary profile with sessions of one folder, the last one the newest. */
function profile(t: ReturnType<typeof tree>) {
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = t.at("agent");
  const cwd = t.dir("project");
  const dir = SessionManager.create(cwd).getSessionDir();
  const save = (
    n: number,
    { name, folder = cwd, more = "", message = true }: Saved = {},
  ) => {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `2026-12-19T06-15-18-755Z_${uuid(n)}.jsonl`);
    const entries = [
      { type: "session", id: uuid(n), cwd: folder },
      ...(message
        ? [{ type: "message", message: { role: "user", content: "x" } }]
        : []),
      ...[name ?? []].flat().map((name) => ({ type: "session_info", name })),
    ];
    const text = entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
    writeFileSync(file, text + more);
    utimesSync(file, 1_790_000_000 + n, 1_790_000_000 + n);
    return file;
  };
  return {
    cwd,
    dir,
    save,
    restore() {
      if (old === undefined) {
        delete process.env.PI_CODING_AGENT_DIR;
      } else {
        process.env.PI_CODING_AGENT_DIR = old;
      }
      t.remove();
    },
  };
}
type Saved = {
  name?: string | Array<string>;
  folder?: string;
  more?: string;
  message?: boolean;
};
const later = () => ({ files: Infinity, titles: Infinity, end: Infinity });

test("saved sessions come newest first, as IDs that resume takes", () => {
  const p = profile(tree());
  try {
    expect(savedSessions(p.cwd, later())).toEqual([]);
    for (let n = 1; n <= 60; n++) {
      p.save(n, { name: ["before", `Title ${n}`] });
    }
    const found = savedSessions(p.cwd, later());
    expect(found).toHaveLength(50);
    expect(found[0]?.value).toBe("00000060");
    expect(found[49]?.value).toBe("00000011");
    expect(found[0]?.about).toMatch(/^Title 60 · \S/u);
    for (const { value } of found) {
      expect(resolveShortSession(p.cwd, value).key).toEndWith(value);
    }
  } finally {
    p.restore();
  }
});
test("only what resume would open is offered", () => {
  const p = profile(tree());
  try {
    p.save(1, { name: "Mine" });
    p.save(2, { folder: "/elsewhere" });
    p.save(3, { message: false });
    writeFileSync(join(p.dir, "notes.txt"), "");
    writeFileSync(join(p.dir, `a_${uuid(4)}.jsonl`), "not JSON");
    mkdirSync(join(p.dir, `a_${uuid(5)}.jsonl`));
    p.save(6);
    writeFileSync(join(p.dir, `b_${uuid(6)}.jsonl`), "{}");
    // The name is far from the end, and a message that looks like one is not it.
    const fake = JSON.stringify({
      text: '\n{"type":"session_info","name":"no"}',
    });
    p.save(7, { name: "Far", more: `${fake}\n`.repeat(40_000) });
    p.save(8, { name: ["Old", ""] });
    expect(
      savedSessions(p.cwd, later()).map(({ value, about }) => [
        value,
        about?.split(" · ")[0],
      ]),
    ).toEqual([
      ["00000008", "Unnamed"],
      ["00000007", "Far"],
      ["00000001", "Mine"],
    ]);
  } finally {
    p.restore();
  }
});
test("a title stays one short line without control characters", () => {
  const p = profile(tree());
  try {
    for (const [n, name] of nasty.entries()) {
      p.save(n + 1, { name });
    }
    const found = savedSessions(p.cwd, later()).toReversed();
    expect(found).toHaveLength(nasty.length);
    for (const { about = "" } of found) {
      expect(about).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
      expect(Bun.stringWidth(about)).toBeLessThanOrEqual(80);
    }
    expect(found[0]?.about).toStartWith('it\'s "quoted" `touch');
    expect(found[1]?.about).toStartWith("tab here line red");
    expect(found[2]?.about).toContain("漢字");
  } finally {
    p.restore();
  }
});
test("without time left, sessions have no titles but are still there", () => {
  const p = profile(tree());
  try {
    p.save(1, { name: "Title" });
    p.save(2, { name: "Title" });
    expect(savedSessions(p.cwd, { ...later(), titles: 0 })[0]?.about).toMatch(
      /^Unnamed · /u,
    );
    expect(
      savedSessions(p.cwd, { ...later(), titles: 0, files: 0 }),
    ).toHaveLength(2);
    expect(savedSessions(p.cwd, { ...later(), end: 0 })).toEqual([]);
  } finally {
    p.restore();
  }
});

const root = resolve(import.meta.dir, "..");
async function ask(
  command: Array<string>,
  cwd: string,
  env: Record<string, string> = {},
) {
  const child = Bun.spawn(command, {
    cwd,
    env: { PATH: process.env.PATH, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const [out, error, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out, error, code };
}
test.skipIf(process.platform === "win32")(
  "the launcher answers Tab in the form that each shell needs",
  async () => {
    const p = profile(tree());
    try {
      p.save(1, { name: nasty[0] ?? "" });
      const env = { HOME: p.cwd, PI_CODING_AGENT_DIR: join(p.cwd, "../agent") };
      const tab = (...args: Array<string>) =>
        ask([join(root, "pi-hand"), "--complete", ...args], p.cwd, env);
      const none = { out: "", error: "", code: 0 };
      expect(await tab("bash", "res")).toEqual({ ...none, out: "resume\n" });
      expect((await tab("zsh", "res")).out).toContain(
        "\nresume\tOpen a saved session; without an ID, pick from a list\n",
      );
      expect((await tab("fish", "resume", "")).out).toMatch(
        /^00000001\tit's .*\n$/u,
      );
      expect((await tab("bash", "resume", "")).out).toBe("00000001\n");
      expect((await tab("bash", "resume", "f")).out).toBe("");
      expect((await tab("bash", "--config", "x")).out).toBe(":files\n");
      expect(await tab("bash", "nope", "")).toEqual(none);
      expect(await tab("tcsh", "")).toEqual(none);
      expect(await tab()).toEqual(none);
      // Root can read it all the same.
      chmodSync(p.dir, 0);
      const blocked = await tab("zsh", "resume", "");
      chmodSync(p.dir, 0o700);
      if (process.getuid?.() !== 0) {
        expect(blocked).toEqual(none);
      }
    } finally {
      p.restore();
    }
  },
  30_000,
);
test.skipIf(process.platform === "win32")(
  "an install from source completes, without the self-test that it does not have",
  async () => {
    const t = tree();
    try {
      const app = t.dir("app");
      const copied = Bun.spawnSync(
        [process.execPath, "scripts/runtime.mjs", "source", app],
        { cwd: root },
      );
      expect(copied.exitCode).toBe(0);
      symlinkSync(join(root, "node_modules"), join(app, "node_modules"));
      const env = { HOME: t.at(), PI_CODING_AGENT_DIR: t.at("agent") };
      const tab = (...words: Array<string>) =>
        ask(
          ["bash", join(app, "pi-hand"), "--complete", "bash", ...words],
          t.at(),
          env,
        );
      for (const cursor of ["", "-"]) {
        const { out, error } = await tab(cursor);
        expect(error).toBe("");
        expect(out).toContain("doctor\n");
        expect(out).not.toContain("self-test");
      }
    } finally {
      t.remove();
    }
  },
  30_000,
);
test.skipIf(process.platform === "win32")(
  "completions prints a script, or says what to add",
  async () => {
    const t = tree();
    try {
      const env = { HOME: t.at(), PI_CODING_AGENT_DIR: t.at("agent") };
      const run = (...args: Array<string>) =>
        ask([join(root, "pi-hand"), ...args], t.at(), env);
      const { out, code } = await run("completions");
      expect(code).toBe(0);
      for (const line of [
        'eval "$(pi-hand completions bash)"',
        'eval "$(pi-hand completions zsh)"',
        "pi-hand completions fish | source",
      ]) {
        expect(out).toContain(line);
      }
      for (const shell of ["bash", "zsh", "fish"]) {
        const { out, error } = await run("completions", shell);
        expect(error).toBe("");
        expect(out).toBe(`${completions(`--completions=${shell}`)}\n`);
        expect(out).toContain("--complete ");
        expect(out.split("\n").length).toBeLessThan(40);
      }
    } finally {
      t.remove();
    }
  },
  30_000,
);
