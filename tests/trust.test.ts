import { afterAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  ExtensionAPI,
  ProjectTrustContext,
  ProjectTrustHandler,
} from "@earendil-works/pi-coding-agent";
import { answer, answerTrust } from "../src/config/trusted.ts";
import { bunFlags, isolatedEnv } from "../tui/platform.ts";
import { askTrust, folderFor, undecided } from "../src/config/trust.ts";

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
function answers(...lines: Array<string>) {
  const said: Array<string> = [];
  return {
    said,
    read: () => lines.shift(),
    say: (text: string) => {
      said.push(text);
    },
  };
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
  for (const [trusted, word] of [
    [true, "yes"],
    [false, "no"],
  ] as const) {
    const env: NodeJS.ProcessEnv = { PI_HAND_TRUST: answer(cwd, trusted) };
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
    expect(said(cwd)).toEqual({ trusted: word });
    expect(said(base)).toEqual({ trusted: "undecided" });
  }
});

test("each answer means what it says, and nothing else is one", () => {
  const { cwd, agent, saved } = box();
  expect(askTrust(cwd, agent, answers("", "y", "yes", "4", "3"))).toBe(false);
  expect(askTrust(cwd, agent, answers("2"))).toBe(true);
  expect(askTrust(cwd, agent, answers())).toBeUndefined();
  expect(existsSync(saved)).toBe(false);
  expect(askTrust(cwd, agent, answers("1"))).toBe(true);
  expect(JSON.parse(readFileSync(saved, "utf8"))).toEqual({ [cwd]: true });
});

test("a decision that cannot be saved holds for the session", () => {
  const { cwd, agent, saved } = box();
  writeFileSync(saved, "not JSON");
  const terminal = answers("1");
  expect(askTrust(cwd, agent, terminal)).toBe(true);
  expect(terminal.said.join("")).toContain("Could not save it");
  expect(readFileSync(saved, "utf8")).toBe("not JSON");
});

test("a folder's name cannot write to the terminal", () => {
  const terminal = answers();
  askTrust("/a\u001b]0;x\u0007b\u202e", box().agent, terminal);
  expect(terminal.said[0]).toContain("/a\u{fffd}]0;x\u{fffd}b\u{fffd}");
});

test.skipIf(process.platform === "win32")(
  "today's client asks, but not for a launch that cannot work",
  async () => {
    const { base, cwd, agent, saved } = box();
    async function run(args: Array<string>, reply: string) {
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
            data(pty, bytes) {
              const before = said.includes("Type 1, 2 or 3");
              said += Buffer.from(bytes).toString();
              if (!before && said.includes("Type 1, 2 or 3")) {
                pty.write(reply);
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
      run([], "\u0004"),
      run(["--nope"], "1\r"),
      run(["--approve"], "1\r"),
    ]);
    expect(asked).toContain(cwd);
    expect(wrong).toContain("Unsupported option: --nope");
    expect(typed).toContain("Unsupported option: --approve");
    expect(wrong + typed).not.toContain("Type 1, 2 or 3");
    expect(existsSync(saved)).toBe(false);
  },
);
