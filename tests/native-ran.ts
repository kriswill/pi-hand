// What a command that the user ran looks like, for native-reading.ts to show in both
// clients, and which shell gets it.
import { selectShell } from "../tui/shell-selector.ts";
import { shellResult } from "../tui/shell.ts";
import type { Result } from "../tui/shell.ts";
import { Conversation } from "../tui/view.ts";
import type { JsonObject } from "../src/values.ts";
import { commands, outputs } from "./native-calls.ts";
import { pick, random } from "./native-random.ts";

const starts = [
  "",
  "",
  "",
  "zsh: ",
  "bash: ",
  "SH:",
  "fish:  ",
  "c:",
  "http:",
  "cmd: ",
];
/** Keeps how a receipt is drawn. */
class Drawn extends Conversation {
  draw?: Parameters<Conversation["ran"]>[0];
  override ran(draw: Parameters<Conversation["ran"]>[0]) {
    this.draw = draw;
  }
}
type Add = (ask: JsonObject, expected: Array<string>) => void;
export function shellCases(add: Add) {
  for (const windows of [false, true]) {
    for (const start of [
      ...starts,
      "nu:",
      "pwsh: ",
      "nope: ",
      "a_b-c: ",
      "1: ",
    ]) {
      for (const script of ["", "ls", 'echo "it\'s"', "//x", " two\nlines "]) {
        const text = start + script;
        const chosen = selectShell(text, windows);
        add(
          { ask: "shell", text, windows },
          chosen.error === undefined
            ? [chosen.command, chosen.shell]
            : [chosen.error],
        );
      }
    }
  }
}
export function ranCases(add: Add) {
  for (let i = 0; i < 1500; i++) {
    const text = (pick(starts) + pick(commands)).trim() || "ls";
    const result: Result = {
      command: text,
      excludeFromContext: !random(3),
      output: pick(outputs),
      exitCode: random(8) ? random(3) : undefined,
      cancelled: !random(8),
      truncated: !random(6),
      ...(random(2)
        ? { fullOutputPath: "/tmp/a long path/to the output.log" }
        : null),
    };
    // Below that Pi puts empty rows between words. The rail takes 4 columns.
    const width = 12 + random(106);
    const chat = new Drawn(() => {}, false, true);
    shellResult(chat, result, "history");
    const open = random(2) === 1;
    const marks: Array<string> = [];
    const rows = chat.draw?.(width, open, (row, source) => {
      marks.push(`${source?.kind} ${row}`);
    });
    add(
      {
        ask: "ran",
        text,
        private: result.excludeFromContext === true,
        output: result.output,
        exited: result.exitCode !== undefined,
        exit: result.exitCode ?? 0,
        cancelled: result.cancelled,
        truncated: result.truncated,
        whole: result.fullOutputPath ?? "",
        width,
        open,
      },
      [...(rows ?? []), ...marks],
    );
  }
}
