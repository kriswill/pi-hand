// `pictx drop` and `pictx keep`: the border and the text of the facts. What then runs and what
// is saved is in tests/selective-facts.ts, through real Pi.
import { expect, test } from "bun:test";
import {
  commandBelow,
  firstLine,
  meansPrevious,
} from "../src/context/first-line.ts";
import type { FirstLine } from "../src/context/first-line.ts";

const kept = (text: string | undefined, rest = ""): FirstLine => ({
  action: "keep",
  text,
  rest,
});
const drop = (rest: string): FirstLine => ({ action: "drop", text: "", rest });

test("the command below the marker stays as it was written", () => {
  const command = "cat <<'X'\n  it's\n--\nX\n";
  expect(firstLine(`pictx keep a\npictx run\n${command}`)).toEqual(
    kept("a", command),
  );
  expect(commandBelow(`pictx keep a\npictx run\n${command}`)).toBe(command);
  for (const end of ["", "\n", "\n \n", "\r\n"]) {
    expect(firstLine(`pictx keep a\npictx run${end}`)).toEqual(kept("a"));
  }
  expect(firstLine("pictx keep\npictx run\nls")).toEqual(kept("", "ls"));
});
test("only a frame around exactly all of the facts is taken off, never where the border is", () => {
  const same = [
    String.raw`"say \"hi\""`,
    String.raw`'it'\''s'`,
    '"a" and "b"',
    '"a',
    "<<-EOF",
    "a <<EOF",
  ];
  for (const text of same) {
    expect(firstLine(`pictx keep ${text}`)).toEqual(kept(text));
  }
  for (const [text, inner] of [
    ["'it is \"8080\"'", 'it is "8080"'],
    ['\n\n  "a\n\n\tb\tc"\n', "a; b c"],
    ["<<EOF\na\nEOF", "a"],
    ["<<EOF\na\nEOF\nb", "<<EOF; a; EOF; b"],
    ["<<EOF\na\nEOF\nb\nEOF", "<<EOF; a; EOF; b; EOF"],
    ["<<EOF\na\n EOF", "<<EOF; a; EOF"],
    ["<<EOF && ls\na\nEOF", "<<EOF && ls; a; EOF"],
  ] as const) {
    expect(firstLine(`pictx keep ${text}`)).toEqual(kept(inner));
  }
});
test("a control character anywhere in the facts is seen, and only line breaks and tabs are usual", () => {
  for (const bad of [
    "\v",
    "\f",
    "\u0085",
    "\u2028",
    "\uFEFF",
    "\u200B",
    "\0",
  ]) {
    for (const text of [`${bad}a`, `a${bad}`, `a\n${bad}\nb`]) {
      expect(firstLine(`pictx keep ${text}`)).toEqual(kept(undefined));
    }
  }
  expect(firstLine("pictx keep a\rb")).toEqual(kept(undefined));
});
test("drop has no facts, so the command follows with or without the marker", () => {
  for (const body of [
    "\nls\npwd",
    "\npictx run\nls\npwd",
    " \r\n\n pictx run\t\r\nls\npwd",
  ]) {
    expect(firstLine(`pictx drop${body}`)).toEqual(drop("ls\npwd"));
  }
  expect(firstLine("pictx drop\n--\nls")).toEqual(drop("--\nls"));
  for (const body of ["", "\n", "\npictx run", "\npictx run\n"]) {
    expect(firstLine(`pictx drop${body}`)).toEqual(drop(""));
  }
  for (const body of [" a", " && ls", ";ls", "\na\npictx run\nls"]) {
    expect(firstLine(`pictx drop${body}`)).toBeString();
    expect(commandBelow(`pictx drop${body}`)).toBe("");
  }
  for (const other of ["pictx keeper", "pictx drop-it", "pictx list", "ls"]) {
    expect(meansPrevious(other)).toBe(false);
  }
});
