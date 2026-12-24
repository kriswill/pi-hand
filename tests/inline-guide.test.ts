import { test, expect } from "bun:test";
import { merge, parseSettings } from "../dev/guide-config.ts";
import { opening, projectGuide, renderGuide } from "../dev/inline-guide.ts";
import { protections, simpleHint } from "../src/prompt.ts";

const parseGuide = (text: string) =>
  merge([{ origin: "personal", settings: parseSettings(text) }]).config;
test("only old, complete owned system preambles change; other text and saved records stay intact", () => {
  const preamble = "Known" + simpleHint(true);
  const messages = [
    system(preamble),
    system("Custom " + preamble),
    { role: "user" as const, timestamp: 1, content: preamble },
    system("Known\n" + protections),
  ];
  const before = structuredClone(messages),
    next = projectGuide(messages, new Set(["Known"]), "NEW");
  expect(next[0]).toEqual(system("Known\n" + protections));
  expect(next.slice(1, 3)).toEqual(messages.slice(1, 3));
  expect(next[3]).toEqual(system("Known\nNEW"));
  expect(messages).toEqual(before);
});
test("no editable setting grants capabilities", () => {
  const basic = {
    automatic: false,
    edit: true,
    batches: false,
    attempts: 0,
    images: false,
  };
  const show = (access: typeof basic) => renderGuide(parseGuide(""), access);
  expect(show(basic)).not.toContain("pictx export");
  expect(show({ ...basic, edit: false })).not.toContain("Manage");
  expect(renderGuide(parseGuide('pictx.guide="off"'), basic)).toBe(protections);
});
test("first-call never becomes inline when edits are declined or paused", () => {
  const config = parseGuide('pictx.guide="first-call"');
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
  sections: { preamble: text },
});
