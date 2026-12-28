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
import { askTrust, undecided } from "../src/config/trust.ts";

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
  const asks = () => undecided([], cwd, agent);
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
  expect(undecided([], plain.cwd, plain.agent)).toBe(false);
});

test("does not ask about this folder for a session of another", () => {
  const { base, cwd, agent } = box();
  const file = join(base, "session.jsonl");
  const asks = () => undecided(["--session", file], cwd, agent);
  expect(asks()).toBe(false);
  writeFileSync(file, `${JSON.stringify({ type: "session", cwd: base })}\n`);
  expect(asks()).toBe(false);
  writeFileSync(file, `${JSON.stringify({ type: "session", cwd })}\n{}\n`);
  expect(asks()).toBe(true);
});

test("each answer means what it says, and nothing else is one", () => {
  const { cwd, agent, saved } = box();
  expect(askTrust(cwd, agent, answers("", "y", "yes", "4", "3"))).toEqual([
    "--no-approve",
  ]);
  expect(askTrust(cwd, agent, answers("2"))).toEqual(["--approve"]);
  expect(askTrust(cwd, agent, answers())).toBeUndefined();
  expect(existsSync(saved)).toBe(false);
  expect(askTrust(cwd, agent, answers("1"))).toEqual([]);
  expect(JSON.parse(readFileSync(saved, "utf8"))).toEqual({ [cwd]: true });
});

test("a decision that cannot be saved holds for the session", () => {
  const { cwd, agent, saved } = box();
  writeFileSync(saved, "not JSON");
  const terminal = answers("1");
  expect(askTrust(cwd, agent, terminal)).toEqual(["--approve"]);
  expect(terminal.said.join("")).toContain("Could not save it");
  expect(readFileSync(saved, "utf8")).toBe("not JSON");
});

test("a folder's name cannot write to the terminal", () => {
  const terminal = answers();
  askTrust("/a\u001b]0;x\u0007b\u202e", box().agent, terminal);
  expect(terminal.said[0]).toContain("/a\u{fffd}]0;x\u{fffd}b\u{fffd}");
});
