import { test, expect } from "bun:test";
import { merge, parseSettings } from "../src/config/schema.ts";
import { crossings } from "../src/config/milestones.ts";
import { opening, renderGuide } from "../src/config/guide.ts";
import {
  composePrompt,
  driverHint,
  projectGuide,
  protections,
  simpleHint,
} from "../src/prompt.ts";
import { instruction } from "../src/context/strategy.ts";
import { STANDALONE_PREAMBLE } from "../src/profile.ts";
import { required } from "./required.ts";

const parseGuide = async (text: string) =>
  merge([{ origin: "personal", settings: await parseSettings(text) }]).config;
test("highest crossing only; dips, retries, reload and table changes cannot rearm; new compact cycle can", () => {
  const seen = new Set<string>();
  const claim = (key: string) => {
    const old = seen.has(key);
    seen.add(key);
    return !old;
  };
  const levels = new Map([
    [20, "A"],
    [40, "B"],
    [60, "C"],
  ]);
  let advance = crossings();
  const hit = (n: number, cycle = "start") =>
    advance(cycle, levels, claim, {
      tokens: n,
      contextWindow: 100,
      percent: n,
    });
  expect(hit(12)).toBeUndefined();
  expect(hit(49)).toEqual({ message: "B", percent: "49.0" });
  expect(hit(49)).toBeUndefined();
  expect(hit(5)).toBeUndefined();
  expect(hit(21)).toBeUndefined();
  advance = crossings();
  expect(hit(3)).toBeUndefined();
  expect(hit(47)).toBeUndefined();
  levels.set(50, "New");
  expect(hit(55)).toBeUndefined();
  expect(hit(60)?.message).toBe("C");
  expect(hit(8, "after")).toBeUndefined();
  expect(hit(20, "after")?.message).toBe("A");
});
test("only old, complete owned system preambles change; other text and saved records stay intact", () => {
  const preamble = STANDALONE_PREAMBLE + simpleHint(true);
  const messages = [
    system(preamble),
    system("Custom " + preamble),
    system(preamble + " extension"),
    { role: "user" as const, timestamp: 1, content: preamble },
    system(STANDALONE_PREAMBLE + simpleHint(false)),
  ];
  const before = structuredClone(messages),
    next = projectGuide(messages, "NEW");
  expect(next[0]).toEqual(system(protections));
  expect(next.slice(1)).toEqual(messages.slice(1));
  expect(messages).toEqual(before);
});
const compose = (strategy: string) => {
  const options: Parameters<typeof composePrompt>[0] = {
    selectedTools: ["bash"],
  };
  composePrompt(options, {
    standalone: true,
    dev: false,
    canReload: () => false,
    context: () => ({
      edit: false,
      recall: false,
      proactive: false,
      automatic: false,
      review: true,
      batches: false,
      strategy,
    }),
  });
  return required(options.customPrompt);
};
test("a superseded instructed preamble becomes the fixed protections", () => {
  const instructed = compose("instructed");
  expect(instructed).toEndWith(instruction);
  const active = system(compose("passive"));
  expect(projectGuide([system(instructed), active])).toEqual([
    system(protections),
    active,
  ]);
});
test("no editable setting grants capabilities", async () => {
  const basic = {
    automatic: false,
    edit: true,
    batches: false,
    attempts: 0,
    images: false,
  };
  const config = await parseGuide("");
  const show = (access: typeof basic) => renderGuide(config, access);
  expect(show(basic)).not.toContain("pictx export");
  expect(show({ ...basic, edit: false })).not.toContain("Manage");
  const off = await parseGuide('pictx.guide="off"');
  expect(renderGuide(off, basic)).toBe(protections);
});
test("first-call never becomes inline when edits are declined or paused", async () => {
  const config = await parseGuide('pictx.guide="first-call"');
  const access = {
    automatic: false,
    batches: false,
    attempts: 0,
    images: false,
  };
  expect(renderGuide(config, { ...access, edit: true })).toBe(opening);
  for (const paused of [true, false]) {
    expect(renderGuide(config, { ...access, edit: false, paused })).toBe(
      protections,
    );
  }
});
const system = (text: string) => ({
  role: "system" as const,
  timestamp: 0,
  content: "",
  sections: {
    preamble: text,
    projectContext: STANDALONE_PREAMBLE + simpleHint(true),
  },
});
const guided = (dev: boolean, reload: boolean, extra?: string) => {
  const options: Parameters<typeof composePrompt>[0] = {
    selectedTools: ["bash"],
  };
  composePrompt(options, {
    standalone: true,
    requestGuide: true,
    dev,
    canReload: () => reload,
    extra,
    questions: true,
    context: () => ({
      simple: true,
      edit: true,
      recall: true,
      proactive: true,
      automatic: true,
      review: true,
      batches: true,
      strategy: "passive",
    }),
  });
  return system(required(options.customPrompt));
};
const plain = (dev: boolean, tools: Array<string>, reload = false) => {
  const options: Parameters<typeof composePrompt>[0] = { selectedTools: tools };
  composePrompt(options, {
    standalone: true,
    dev,
    canReload: () => reload,
    extra: driverHint,
    questions: true,
    context: () => undefined,
  });
  return system(required(options.customPrompt));
};
test("a plain development preamble is replaced once superseded; a plain installed one is kept", () => {
  const dev = [
    plain(true, []), // --no-tools
    plain(true, ["bash"]), // untrusted
    plain(true, ["bash"], true),
  ];
  const installed = plain(false, []);
  expect(projectGuide([...dev, installed, guided(false, false)])).toEqual([
    ...dev.map(() => system(protections)),
    installed,
    guided(false, false),
  ]);
  // The active one still describes this session.
  expect(projectGuide([plain(true, [])])).toEqual([plain(true, [])]);
});
test("every client's guided preamble is replaced once superseded, and only then", () => {
  const all = [
    guided(false, false),
    guided(true, false),
    guided(true, true),
    guided(true, true, driverHint),
  ];
  expect(new Set(all.map((m) => m.sections.preamble)).size).toBe(4);
  for (const [i, active] of all.entries()) {
    const old = all.filter((_, n) => n !== i);
    const next = projectGuide([...old, active], "BLOCK");
    expect(next.slice(0, -1)).toEqual(old.map(() => system(protections)));
    const last = required(next.at(-1));
    expect(JSON.stringify(last)).toContain("BLOCK");
    expect(JSON.stringify(last)).not.toContain(protections);
  }
});
