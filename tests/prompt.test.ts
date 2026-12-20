import { expect, test } from "bun:test";
import { composePrompt, forcedPrompt } from "../src/prompt.ts";
import { PREAMBLE } from "../src/profile.ts";
const profile = {
  standalone: false,
  dev: false,
  canReload: () => false,
  context: () => ({
    edit: false,
    recall: false,
    proactive: true,
    automatic: false,
    review: false,
    batches: false,
    strategy: "passive",
  }),
};
function options() {
  return {
    selectedTools: ["read", "bash"],
    customPrompt: undefined as string | undefined,
    forceSystemPrompt: undefined as string | undefined,
  };
}
test("declaration, resolved prefix and forced overrides are independent observations", () => {
  const opt = options();
  const prompt = composePrompt(opt, profile);
  expect(opt.selectedTools).toEqual(["bash"]);
  expect(opt.customPrompt).toContain("Read-only metadata");
  const resolved = `${opt.customPrompt}\nproject instructions`;
  expect(prompt.title()).toBe(true);
  expect(prompt.resolved(resolved, ["bash"])).toBe(true);
  expect(prompt.resolved(resolved, [])).toBe(false);
  expect(prompt.resolved("replacement", ["bash"])).toBe(false);
  opt.customPrompt = "late replacement";
  expect(prompt.title()).toBe(false);
  expect(prompt.resolved(resolved, ["bash"])).toBe(false);
  expect(forcedPrompt(opt)).toBe(false);
  opt.forceSystemPrompt = "";
  expect(forcedPrompt(opt)).toBe(true);
});
test("explicit prompts and disabled tools skip context discovery", () => {
  for (const override of [
    { customPrompt: "explicit" },
    { forceSystemPrompt: "forced" },
    { selectedTools: ["read"] },
  ]) {
    const opt = { ...options(), ...override };
    const prompt = composePrompt(opt, {
      ...profile,
      context: () => {
        throw Error("unexpected discovery");
      },
    });
    expect(prompt.title()).toBe(false);
    expect(prompt.proactive).toBe(false);
    expect(opt.customPrompt).toBe(
      override.selectedTools ? PREAMBLE : override.customPrompt,
    );
  }
});

for (const automatic of [true, false]) {
  test(`context hints distinguish automatic=${automatic}, review and recall`, () => {
    for (const review of [false, true]) {
      const opt = options();
      composePrompt(opt, {
        ...profile,
        context: () => ({
          ...profile.context(),
          edit: true,
          automatic,
          review,
          batches: true,
          recall: review,
        }),
      });
      const text = opt.customPrompt ?? "";
      expect(text.includes("Edit automatically without asking")).toBe(
        automatic,
      );
      expect(text.includes("Never assume approval")).toBe(!automatic);
      expect(text.includes("One exclusion may name")).toBe(review);
      expect(text.includes("pictx read ID")).toBe(review);
      expect(text.includes("Recall requires separate confirmation")).toBe(
        review,
      );
    }
  });
}
