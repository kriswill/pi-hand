import { expect, test } from "bun:test";
import { Feedback } from "../tui/feedback.ts";
import { question, answer } from "../src/question.ts";
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";

test("feedback requires a readable question, current geometry and explicit Enter", () => {
  const answers: Array<string | undefined> = [];
  const form = new Feedback(
    question({ text: "Which?", choices: ["Small", "Large"] }),
    (value) => answers.push(value),
  );
  form.key("\r", 80, 24);
  form.render(80, 24);
  form.key("2", 80, 24);
  form.key("\r", 81, 24);
  expect(answers).toEqual([]);
  expect(form.render(81, 24).map(plain)).toContain("› 2. Large");
  form.key("\r", 81, 24);
  expect(answers).toEqual(["Large"]);
});
test("feedback never submits pasted commands, stale input or unshown choices", () => {
  const answers: Array<string | undefined> = [];
  const form = new Feedback(question({ text: "Comments?" }), (value) =>
    answers.push(value),
  );
  form.render(80, 24);
  form.key("\u001b[200~/quit\r\u001b[2J\u001b[201~", 80, 24);
  expect(form.render(80, 24).join("")).not.toContain("\u001b[2J");
  form.render(28, 10);
  form.key("\r", 28, 10);
  expect(answers).toEqual([]);
  form.key("\u001b", 28, 10);
  expect(answers).toEqual([undefined]);
  for (const choices of [["A"], ["A", "A"], ["A", "B\nC"], ["A", 1]]) {
    expect(() => question({ text: "Which?", choices })).toThrow();
  }
  expect(() => answer("C", ["A", "B"])).toThrow();
});
