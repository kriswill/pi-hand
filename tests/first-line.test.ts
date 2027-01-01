// `pictx drop` and `pictx keep`: where the facts end, and where the next command starts.
import { expect, test } from "bun:test";
import { firstLine, meansPrevious } from "../src/context/first-line.ts";

type Line = ReturnType<typeof firstLine>;
const keep = (body: string) => firstLine(`pictx keep${body}`);
const kept = (text: string, rest = ""): Line => ({
  action: "keep",
  text,
  rest,
});
const drop = (rest: string): Line => ({ action: "drop", text: "", rest });
const routes = "Routes:\n/login => login.ts";
const line = "Routes:; /login => login.ts";

test("without a line that is only -- everything is facts, and there is no command", () => {
  for (const body of [` ${routes}`, `\n${routes}\n`, `  ${routes}\r\n`]) {
    expect(keep(body)).toEqual(kept(line));
  }
  expect(keep(" port 8080 && command")).toEqual(kept("port 8080 && command"));
  expect(keep(" port 8080 -- command")).toEqual(kept("port 8080 -- command"));
  expect(keep(" a\n--all\n ---")).toEqual(kept("a; --all; ---"));
  expect(keep(" --\nls")).toEqual(kept("--; ls"));
  expect(keep("")).toEqual(kept(""));
});
test("the command starts below the first line that is only --, as it was written", () => {
  const command = "cat <<'X'\n  a\n--\nX\n";
  for (const separator of ["--", "  -- ", "--\r"]) {
    expect(keep(` ${routes}\n${separator}\n${command}`)).toEqual(
      kept(line, command),
    );
  }
  expect(keep(" a\n--")).toEqual(kept("a"));
  expect(keep(" a\n--\n \n")).toEqual(kept("a"));
  expect(keep("\n--\nls")).toEqual(kept("", "ls"));
});
test("quotes or a here-document around all of the facts are taken off", () => {
  const frames = [
    `'${routes}'`,
    `"${routes}"`,
    `<<'EOF'\n${routes}\nEOF`,
    `<<EOF\n${routes}\nEOF`,
    `<<-"END"\n${routes}\n\tEND`,
    `"$(cat <<'EOF'\n${routes}\nEOF\n)"`,
    `$(cat <<EOF\n${routes}\nEOF\n)`,
  ];
  for (const frame of frames) {
    for (const gap of [" ", "\n"]) {
      expect(keep(gap + frame)).toEqual(kept(line));
      expect(keep(`${gap}${frame}\n--\nls`)).toEqual(kept(line, "ls"));
    }
  }
  expect(keep(String.raw` "say \"hi\""`)).toEqual(kept('say "hi"'));
  expect(keep(String.raw` 'it'\''s'`)).toEqual(kept("it's"));
});
test("what does not enclose all of the facts stays as written", () => {
  for (const text of [
    '"a" and "b"',
    "'a' or 'b'",
    '"a" first',
    "it's 8080",
    '"',
    String.raw`"a\"`,
    "<<EOF; a",
    "a <<EOF",
  ]) {
    expect(keep(` ${text}`)).toEqual(kept(text));
  }
  expect(keep(" <<EOF\na\nEOF\nb")).toEqual(kept("<<EOF; a; EOF; b"));
  expect(keep(" <<EOF && ls\na\nEOF")).toEqual(kept("<<EOF && ls; a; EOF"));
});
test("a line -- inside the quotes or the here-document does not end the facts", () => {
  expect(keep(' "a\n--\nrm b"')).toEqual(kept("a; --; rm b"));
  expect(keep(" 'a\n--\nrm b'\n--\nls")).toEqual(kept("a; --; rm b", "ls"));
  expect(keep(" <<EOF\na\n--\nrm b\nEOF")).toEqual(kept("a; --; rm b"));
  expect(keep(" <<EOF\na\n--\nrm b\nEOF\n--\nls")).toEqual(
    kept("a; --; rm b", "ls"),
  );
  // A quote that never ends is only a character.
  expect(keep(" 'tis 8080\n--\nls")).toEqual(kept("'tis 8080", "ls"));
});
test("drop has no text, so the command follows with or without --", () => {
  for (const body of [
    "\nls\npwd",
    "\n--\nls\npwd",
    "  \r\n\n -- \r\nls\npwd",
  ]) {
    expect(firstLine(`pictx drop${body}`)).toEqual(drop("ls\npwd"));
  }
  for (const body of ["", "\n", "\n--", "\n--\n"]) {
    expect(firstLine(`pictx drop${body}`)).toEqual(drop(""));
  }
  for (const body of [" a", " -- ls", " && ls", ";ls"]) {
    expect(firstLine(`pictx drop${body}`)).toBeUndefined();
    expect(meansPrevious(`pictx drop${body}`)).toBe(true);
  }
  for (const other of ["pictx keeper", "pictx drop-it", "pictx list", "ls"]) {
    expect(meansPrevious(other)).toBe(false);
  }
});
