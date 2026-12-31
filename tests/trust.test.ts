import { afterAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ProcessTerminal,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import type {
  ExtensionAPI,
  ProjectTrustContext,
  ProjectTrustHandler,
} from "@earendil-works/pi-coding-agent";
import { answer, answerTrust, repeated } from "../src/config/trusted.ts";
import { TrustDialog } from "../tui/trust-dialog.ts";
import { bunFlags, isolatedEnv } from "../tui/platform.ts";
import { folderFor, question, undecided } from "../src/config/trust.ts";

const isHandler = (value: unknown): value is ProjectTrustHandler =>
  typeof value === "function";
const context = (cwd: string): ProjectTrustContext => ({
  cwd,
  mode: "rpc",
  hasUI: false,
  ui: {
    select: () => Promise.resolve(undefined),
    confirm: () => Promise.resolve(false),
    input: () => Promise.resolve(undefined),
    notify: () => {},
  },
});
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-trust-")));
afterAll(() => {
  rmSync(home, { recursive: true, force: true });
});
let made = 0;
function box(resources = true) {
  const base = join(home, String(++made));
  const cwd = join(base, "project");
  const agent = join(base, "agent");
  mkdirSync(agent, { recursive: true });
  mkdirSync(resources ? join(cwd, ".pi/extensions") : cwd, { recursive: true });
  return { base, cwd, agent, saved: join(agent, "trust.json") };
}
test("asks only where Pi would", () => {
  const { base, cwd, agent, saved } = box();
  const asks = () => undecided(cwd, agent);
  expect(asks()).toBe(true);
  for (const decision of [true, false]) {
    // A parent folder counts too.
    writeFileSync(saved, JSON.stringify({ [base]: decision }));
    expect(asks()).toBe(false);
  }
  rmSync(saved);
  const settings = join(agent, "settings.json");
  for (const always of ["always", "never"]) {
    writeFileSync(settings, JSON.stringify({ defaultProjectTrust: always }));
    expect(asks()).toBe(false);
  }
  const plain = box(false);
  expect(undecided(plain.cwd, plain.agent)).toBe(false);
});

test("asks about the folder that Pi will work in", () => {
  const { base, cwd } = box();
  const file = join(base, "session.jsonl");
  const folder = (...args: Array<string>) => folderFor(args, cwd);
  expect(folder()).toBe(cwd);
  // Pi creates it here, or finds the ID here.
  expect(folder("--session", file)).toBe(cwd);
  expect(folder("--session", "0123abcd")).toBe(cwd);
  writeFileSync(
    file,
    `\n{}\n${JSON.stringify({ type: "session", cwd: base })}\n`,
  );
  expect(folder("--session", file)).toBe(base);
  expect(folder("--session", "../session.jsonl")).toBe(base);
  expect(folder("--session", "x.jsonl", "--session", file)).toBe(base);
  expect(folder("--session", file, "--session", "x.jsonl")).toBe(cwd);
  expect(folder("--no-session", "--session", file)).toBe(cwd);
});

test("the answer holds for the folder that was shown, and no other", () => {
  const { base, cwd } = box();
  for (const [picked, word, remember] of [
    [0, "yes", true],
    [1, "yes", false],
    [2, "no", false],
  ] as const) {
    const env: NodeJS.ProcessEnv = { PI_HAND_TRUST: answer(cwd, picked) };
    let handler: ProjectTrustHandler | undefined;
    const pi: Pick<ExtensionAPI, "on"> = {
      on: (name: string, given: unknown) => {
        if (name === "project_trust" && isHandler(given)) {
          handler = given;
        }
        return () => {};
      },
    };
    answerTrust(pi, env);
    // The commands that Pi runs do not see it.
    expect(env).toEqual({});
    const said = (folder: string) =>
      handler?.({ type: "project_trust", cwd: folder }, context(folder));
    expect(said(cwd)).toEqual({ trusted: word, remember });
    expect(said(base)).toEqual({ trusted: "undecided" });
  }
});

test("a later Pi of the same run does not save the answer again", () => {
  expect(repeated(answer("/a", 0))).toBe(answer("/a", 1));
  expect(repeated(answer("/a", 2))).toBe(answer("/a", 2));
});

test("a folder's name cannot write to the terminal", () => {
  expect(question("/a\u001b]0;x\u0007b\u202e").text).toBe(
    "/a\u{fffd}]0;x\u{fffd}b\u{fffd}",
  );
});

const click = {
  type: "click",
  button: "left",
  shift: false,
  alt: false,
  ctrl: false,
} as const;
function dialog(columns = 80, rows = 30) {
  const picked: Array<number | undefined> = [];
  const terminal = Object.assign(new ProcessTerminal(), {});
  Object.defineProperties(terminal, {
    columns: { value: columns },
    rows: { value: rows },
  });
  const view = new TrustDialog(
    { terminal, requestRender: () => {} },
    question("/a/project"),
    (i) => picked.push(i),
  );
  const seen = () => view.render(columns).map(stripTerminalSequences);
  return { view, picked, seen };
}
test("only a chosen answer counts, and not one typed before it was shown", async () => {
  const { view, picked, seen } = dialog();
  view.handleInput("1");
  seen();
  view.handleInput("1");
  view.handleInput("\r");
  // Trust is never what Enter gives by itself.
  expect(seen().join("\n")).toContain("❯ 3. No, continue");
  expect(picked).toEqual([]);
  await Bun.sleep(320);
  const chosen = () => /❯ (\d)/u.exec(seen().join("\n"))?.[1];
  const after = (...keys: Array<string>) => {
    for (const key of keys) {
      view.handleInput(key);
    }
    return chosen();
  };
  // Each number chooses, and no other key deselects.
  expect(["1", "2", "3", "1"].map((key) => after(key)).join("")).toBe("1231");
  expect(after("x", "9", "0", " ")).toBe("1");
  expect(after("j")).toBe("2");
  expect(after("j", "j")).toBe("1");
  expect(after("k")).toBe("3");
  view.handleInput("2");
  expect(seen().join("\n")).toContain("❯ 2. Yes, for this session");
  for (const key of ["\u001b[B", "\u001b[B", "\u001b[A"]) {
    const before = picked.length;
    view.handleInput(key);
    // With its choice, an Enter was typed for something else, however late both come.
    view.handleInput("\r");
    expect(picked).toHaveLength(before);
    await Bun.sleep(120);
    view.handleInput("\r");
    expect(picked).toHaveLength(before + 1);
  }
  view.handleInput("\u001b");
  expect(picked).toEqual([2, 0, 2, undefined]);
});

test("a click answers where the option is, and nowhere else", () => {
  const { view, picked, seen } = dialog();
  const rows = seen();
  const y = rows.findIndex((row) => row.includes("No, continue"));
  const at = (x: number, line: number) =>
    view.handleMouse({
      ...click,
      x,
      y: line,
      screenX: x,
      screenY: line,
      width: 80,
      height: 30,
    });
  at(20, y + 1);
  at(0, y);
  at(20, 0);
  expect(picked).toEqual([2]);
});

test("a question that does not fit cannot be answered", async () => {
  for (const [columns, rows] of [
    [80, 9],
    [24, 40],
  ] as const) {
    const { view, picked, seen } = dialog(columns, rows);
    expect(seen().join(" ")).toContain("Needs");
    view.handleInput("1");
    view.handleInput("\r");
    expect(picked).toEqual([]);
  }
  // Without what the options mean it still fits a usual window.
  for (const [columns, rows] of [
    [80, 24],
    [80, 18],
    [40, 24],
  ] as const) {
    const lines = dialog(columns, rows).seen();
    expect(lines).toHaveLength(rows);
    expect(lines.join()).toContain("3. No, continue without trust");
  }
});

test.skipIf(process.platform === "win32")(
  "today's client asks, but not for a launch that cannot work",
  async () => {
    const { base, cwd, agent, saved } = box();
    async function run(args: Array<string>) {
      let said = "";
      const child = Bun.spawn(
        [
          process.execPath,
          ...bunFlags,
          join(import.meta.dir, "../tui/main.ts"),
          ...args,
        ],
        {
          cwd,
          env: { ...isolatedEnv(base, agent), TERM: "xterm-256color" },
          terminal: {
            cols: 100,
            rows: 30,
            data(pty, bytes) {
              const before = said.includes("Do you trust");
              said += Buffer.from(bytes).toString();
              if (!before && said.includes("Do you trust")) {
                pty.write("\u0003");
              }
            },
          },
        },
      );
      await child.exited;
      child.terminal?.close();
      return said;
    }
    const [asked, wrong, typed] = await Promise.all([
      run([]),
      run(["--nope"]),
      run(["--approve"]),
    ]);
    expect(asked).toContain("Do you trust this folder?");
    expect(wrong).toContain("Unsupported option: --nope");
    expect(typed).toContain("Unsupported option: --approve");
    expect(wrong + typed).not.toContain("Do you trust");
    expect(existsSync(saved)).toBe(false);
  },
);
