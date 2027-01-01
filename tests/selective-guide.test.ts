// What the strategy `selective` tells the model, in the guide and in the system prompt.
import { expect, test } from "bun:test";
import { renderGuide } from "../src/config/guide.ts";
import { merge, parseSettings } from "../src/config/schema.ts";
import {
  composePrompt,
  narrowerHint,
  projectGuide,
  protections,
} from "../src/prompt.ts";
import { required } from "./required.ts";

const parseGuide = async (text: string) =>
  merge([{ origin: "personal", settings: await parseSettings(text) }]).config;
const system = (text: string) => ({
  role: "system" as const,
  timestamp: 0,
  content: "",
  sections: { preamble: text },
});
test("under selective the guide says what to do with a large output, and no price of an edit", async () => {
  const config = await parseGuide("");
  const access = {
    automatic: true,
    edit: true,
    batches: true,
    attempts: 0,
    images: false,
  };
  const passive = renderGuide(config, access);
  expect(passive).toContain("break-even");
  expect(passive).not.toMatch(/pictx drop|pictx keep|Judge every/u);
  const acts = renderGuide(config, { ...access, selective: true });
  for (const part of ["`pictx keep TEXT`", "`pictx drop`", "Judge every"]) {
    expect(acts).toContain(part);
  }
  // Where a person confirms each edit, or nothing can be edited, only the advice.
  for (const less of [{ automatic: false }, { edit: false }]) {
    const text = renderGuide(config, { ...access, ...less, selective: true });
    expect(text).toContain(narrowerHint);
    expect(text).not.toMatch(/\bdrop\b|keep TEXT/u);
    expect(text).not.toContain("break-even");
  }
  expect(acts).not.toContain("break-even");
});
test("with the guide off or first-call, the strategy still gives its short advice", async () => {
  const access = {
    automatic: true,
    edit: true,
    batches: true,
    attempts: 0,
    images: false,
  };
  for (const guide of ["off", "first-call"]) {
    const config = await parseGuide(`[pictx]\nguide = "${guide}"`);
    const plain = renderGuide(config, access);
    const acts = renderGuide(config, { ...access, selective: true });
    expect(acts).toStartWith(plain + "\n");
    expect(acts).toContain("`pictx drop`");
    const less = { ...access, automatic: false, selective: true };
    expect(renderGuide(config, less)).toBe(`${plain}\n${narrowerHint}`);
  }
});
test("a superseded selective preamble becomes the fixed protections", () => {
  const active = system("Another preamble");
  for (const judge of ["act", "advise"] as const) {
    const options: Parameters<typeof composePrompt>[0] = {
      selectedTools: ["bash"],
    };
    composePrompt(options, {
      standalone: true,
      dev: false,
      canReload: () => false,
      context: () => ({
        simple: true,
        edit: true,
        recall: true,
        proactive: true,
        automatic: judge === "act",
        review: true,
        batches: true,
        strategy: "passive",
        judge,
      }),
    });
    const old = system(required(options.customPrompt));
    expect(projectGuide([old, active])).toEqual([system(protections), active]);
  }
});
test("an untrusted project gets the advice and nothing about pictx, and loses it once superseded", () => {
  const options: Parameters<typeof composePrompt>[0] = {
    selectedTools: ["bash"],
  };
  composePrompt(options, {
    standalone: true,
    dev: false,
    canReload: () => false,
    questions: false,
    formulas: "none",
    context: () => undefined,
    advice: narrowerHint,
  });
  const text = required(options.customPrompt);
  expect(text).toEndWith("\n" + narrowerHint);
  expect(text).not.toContain("pictx");
  const active = system("Another preamble");
  expect(projectGuide([system(text), active])).toEqual([
    system(protections),
    active,
  ]);
});
