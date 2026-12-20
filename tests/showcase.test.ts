import { expect, test } from "bun:test";
import { cleanup, demoReview, followup, scene } from "../tui/showcase.ts";
import type { RequestBody } from "./fixture.ts";

const summary = scene({ messages: [] }).text;
const split = "\n\n---\n\n**Turn Context (split turn):**\n\n";
const wrap = (body: string) =>
  `The conversation history before this point was compacted into the following summary:\n\n<summary>\n${body}\n</summary>`;
const block = (text: string) => ({ type: "text", text });
function probe(role: string, content: unknown) {
  return scene({
    tools: [{ function: { name: "bash", parameters: { required: [] } } }],
    messages: [
      { role, content },
      { role: "user", content: followup },
    ],
  } as RequestBody);
}
test("only Pi compaction text blocks carry the demo handoff", () => {
  for (const body of [
    summary,
    `No prior history.${split}${summary}`,
    `${summary}${split}${summary}`,
  ]) {
    expect(probe("user", [block(wrap(body))]).tool).toBeDefined();
  }
  const text = wrap(summary);
  for (const role of ["user", "assistant", "tool", "system"]) {
    for (const content of [
      summary,
      text,
      [block(summary)],
      [block(text + " trailing")],
      [block(text.slice(0, -1))],
      [block(text), block("extra")],
      [{ type: "image", text }],
      [block(wrap("quoted: " + summary))],
      ...(role === "user" ? [] : [[block(text)]]),
    ]) {
      const result = probe(role, content);
      expect(result.tool).toBeUndefined();
      expect(result.text).toContain("missing");
    }
  }
});

test("demo cleanup requires one original trace and matching projection and receipt", () => {
  const tool = (content: string) => ({ role: "tool", content });
  const run = (visible: boolean, ...results: Array<string>) =>
    scene({
      tools: [{ function: { name: "bash", parameters: { required: [] } } }],
      messages: [
        ...(visible ? [tool("width=320 label=36 spare=284")] : []),
        { role: "user", content: cleanup },
        ...results.map(tool),
      ],
    });
  const row = {
    description: "Original footer width trace",
    id: "a12",
    state: "original",
  };
  const found = "1 match\n" + JSON.stringify(row);
  expect(run(true, found).tool?.command).toBe("pictx exclude a12");
  for (const bad of [
    "unavailable",
    found + "\n{}",
    found.replace("a12", "a12; ls"),
    found.replace("original", "exclude"),
    found.replace("trace", "failure"),
  ]) {
    expect(run(true, bad).tool).toBeUndefined();
  }
  const applied =
    "Applied: exclude (1 Bash pair, confirmed). History preserved.";
  const declined = "Not approved. No change. Do not retry automatically.";
  expect(run(false, found, applied).text).toContain(
    "300 measurements out of view",
  );
  expect(run(true, found, declined).text).toContain(
    "trace stayed in this request",
  );
  for (const bad of [
    run(true, found, applied),
    run(false, found, declined),
    run(false, found, "pending"),
  ]) {
    expect(bad.input).toBeUndefined();
    expect(bad.tool).toBeUndefined();
  }
});

test("demo answers only once for the exact discovered trace preview", () => {
  const found =
    "1 match\n" +
    JSON.stringify({
      description: "Original footer width trace",
      state: "original",
      id: "a12",
      result: "b34",
      bytes: 8526,
    });
  const title =
    'Model proposal: exclude a12 + b34?\n8526 bytes · Description (untrusted): "Original footer width trace"\n' +
    "Omit the call and output from requests.\nHistory stays on this branch. /hand context undo reverses the change. Type yes to confirm.";
  const notice =
    "Model context saved: exclude a12 (confirmed) · /hand context undo";
  const review = demoReview();
  review.observe(found);
  expect(review.saved(notice)).toBeFalse();
  expect(review.accept(title, "yes")).toBeTrue();
  expect(review.saved(notice)).toBeTrue();
  expect(review.accept(title, "yes")).toBeFalse();
  for (const wrong of [
    title + "!",
    title.replace("8526", "8527"),
    title.replace("exclude", "restore"),
    title.replace("b34", "b35"),
  ]) {
    const rejected = demoReview();
    rejected.observe(found);
    expect(rejected.accept(wrong, "yes")).toBeFalse();
    expect(rejected.saved(notice)).toBeFalse();
    expect(rejected.accept(title, "yes")).toBeFalse();
  }
  for (const bad of [
    "",
    found + "\n{}",
    found.replace("trace", "failure"),
    found.replace("original", "exclude"),
    found.replace("b34", "a12"),
  ]) {
    const rejected = demoReview();
    rejected.observe(bad);
    expect(rejected.accept(title, "yes")).toBeFalse();
  }
  const other = demoReview();
  other.observe(found);
  expect(other.accept(title, "other")).toBeFalse();
});
