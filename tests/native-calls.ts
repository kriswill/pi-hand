// Commands and what they print, for native-reading.ts to show in both clients.
import type { Mark } from "../tui/copy.ts";
import { textSource } from "../tui/copy.ts";
import { clean } from "../tui/view.ts";
import { renderCalls, toolCall } from "../tui/view-tools.ts";
import type { JsonObject } from "../src/values.ts";
import { pick, random } from "./native-random.ts";

export const commands = [
  "ls",
  "bun run lint; bun test 2>&1 | tail -8;git diff --check;",
  "  cd x;   make  ",
  String.raw`echo "a;b"; echo 'c;d'; echo e\;f # g; h`,
  "for f in *; do echo $f; done",
  "case x in a) b;; esac",
  "echo $(date); ls",
  "echo `date`; ls",
  String.raw`echo $'a\'b;c'; ls`,
  "echo 'open; ls",
  "a; b;; c",
  "a;",
  "a; # note",
  "#;x",
  "x;#y; z",
  "python3 - <<'PY'\nprint(1); print(2)\nPY\necho a; echo b",
  "cat <<-EOF\n\ta; b\n\tEOF\na; b",
  "cat <<EOF > out; ls\nx\nEOF",
  "cat <<EOF\nnever ends; a",
  "cat <<< word; ls",
  "git commit -m 'one\ntwo'; ls",
  "x".repeat(150),
  "echo 你好世界 你好世界 你好世界; echo 😀",
  "",
];
export const outputs = [
  "",
  "done",
  "one\ntwo\nthree",
  "row\n".repeat(20),
  "Exit code: 1 · 0.3s",
  "noise\nERROR first\nmore\n\nFAILED here it is\nafter one\nafter two\nafter three\nafter four\nafter five\n\nExit code: 1 · 12.0s",
  "short\n\nfailed: x · 1.5s",
  "a\n".repeat(30) + "\n\nExit code: 2 · 0.1s",
  'Validation failed for tool bash:\n- command: required\n\nReceived arguments:\n{"x":1}',
  "Invalid arguments for tool read: nope",
  "errors are not ERRORS\nb\nc\nd\ne\nf\ng\nh\n\nCommand · 3.25s",
  "\u001b[31mred\u001b[0m\tand\rtabs",
  "a very long line of output ".repeat(12).trim(),
];
type Made = {
  name: string;
  command?: string;
  label?: string;
  output?: string;
  failed: boolean;
};
function made(name: string): Made {
  return {
    name,
    command: pick(commands),
    ...(random(4)
      ? { label: pick(["Print a word", "Two\nlines", "x".repeat(90)]) }
      : null),
    ...(random(6) ? { output: pick(outputs) } : null),
    failed: !random(2),
  };
}
export function callCases(
  add: (ask: JsonObject, draw: (mark: Mark) => ReadonlyArray<string>) => void,
) {
  for (let i = 0; i < 3000; i++) {
    const name = pick(["bash", "bash", "bash", "python", "read"]);
    const all = Array.from(
      { length: name === "bash" ? 1 + random(3) : 1 },
      () => made(name),
    );
    const width = pick(["80", "40", "120", "24"]);
    const open = !random(2);
    const calls = all.map(({ command = "", label = name, output, failed }) => {
      const args =
        name === "read" ? { path: command } : { command, description: label };
      return {
        ...toolCall(name, args),
        failed: failed && output !== undefined,
        ...(output === undefined
          ? null
          : {
              output: clean(output),
              outputCopy: textSource("Output", output),
            }),
      };
    });
    const ask = all.map(({ command = "", label = name, output, failed }) =>
      JSON.stringify({
        name,
        command: name === "read" ? JSON.stringify({ path: command }) : command,
        label: name === "read" ? name : label,
        output: output ?? "",
        done: output !== undefined,
        failed: failed && output !== undefined,
      }),
    );
    add({ ask: "calls", calls: ask, width: Number(width), open }, (mark) =>
      renderCalls(calls, Number(width), open, mark),
    );
  }
}
