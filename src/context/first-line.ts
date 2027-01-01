// `pictx drop` and `pictx keep`, about the last Bash output: alone, or at the start of an
// ordinary command. Under `keep` everything is facts up to the one line that is exactly
// `pictx run`, and only what is below that line is a command. Quotes and here-documents have
// no say in where it is. So what is above the line never runs.

const start = /^\s*pictx[ \t]+(drop|keep|run)(?![\w-])/u;
/** Spaces and tabs may stand around it, and a CR before the line break. Nothing else. */
const marker = /^[ \t]*pictx run[ \t]*\r?$/u;
export type FirstLine = {
  action: "drop" | "keep";
  /** The facts in one line, as they are saved. None if they have a control character. */
  text: string | undefined;
  /** The command, as it was written. */
  rest: string;
};
export const nothing = "No command ran and nothing was edited.";
const use = `${nothing} \`pictx run\` ends the facts of \`pictx keep\`: put it on a line between them and the command.`;
const own = `${nothing} \`pictx drop\` is a line of its own. The command starts on the line below, or below one line \`pictx run\`.`;
const unclear = `${nothing} More than one line is exactly \`pictx run\`, so it is unclear where the facts end. The form is:\npictx keep FACTS\npictx run\nCOMMAND`;
export const late = `${nothing} \`pictx drop\` or \`pictx keep\` must be the first line of the call. A text or file that needs such a line has to be written so that the line does not begin with \`pictx\`. The form is:\npictx keep FACTS\npictx run\nCOMMAND`;

export const meansPrevious = (command: string) => start.test(command);
// At the start of a later line, or after `;` or `&`. What is around it does not count, not even
// quotes: to read those as the shell does is how facts came to run.
const later = /[\n;&][ \t]*pictx[ \t]+(?:drop|keep)(?![\w-])/u;
export const meansLate = (command: string) => later.test(command.trimStart());
/** What it asks for, or why nothing runs. */
export function firstLine(command: string): FirstLine | string {
  const [whole = "", action] = start.exec(command) ?? [];
  if (action !== "drop" && action !== "keep") {
    return use;
  }
  // The first line has the action, so it is never the marker.
  const lines = command.slice(whole.length).split("\n");
  const found = lines.flatMap((line, i) => (i && marker.test(line) ? [i] : []));
  return action === "drop" ? dropped(lines, found) : kept(lines, found);
}
/** The ordinary command in it, if there is one. */
export function commandBelow(command: string) {
  const line = firstLine(command);
  return typeof line === "string" ? "" : line.rest;
}
function below(lines: Array<string>, line: number) {
  const rest = lines.slice(line + 1).join("\n");
  return rest.trim() ? rest : "";
}
// It has no facts, so the line between is not needed, and nothing else can stand there.
function dropped(
  lines: Array<string>,
  [end = 0, ...more]: Array<number>,
): FirstLine | string {
  return more.length || lines.slice(0, end || 1).some((line) => line.trim())
    ? own
    : { action: "drop", text: "", rest: below(lines, end) };
}
function kept(
  lines: Array<string>,
  [end = lines.length, ...more]: Array<number>,
): FirstLine | string {
  return more.length
    ? unclear
    : {
        action: "keep",
        text: oneLine(lines.slice(0, end).join("\n")),
        rest: below(lines, end),
      };
}
// All that is invisible or moves the cursor. Only line breaks and tabs are usual in a text.
const control = /(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u;
function oneLine(raw: string) {
  const text = raw.replaceAll(/\r(?=\n|$)/gu, "");
  return control.test(text)
    ? undefined
    : unframed(text.trim())
        .split("\n")
        .map((line) => line.replaceAll("\t", " ").replaceAll(/^ +| +$/gu, ""))
        .filter(Boolean)
        .join("; ");
}
// A pair of quotes or a plain here-document around exactly all of it. In doubt it stays.
function unframed(text: string) {
  const [, , quoted] = /^(["'])((?:(?!\1)[^\\])*)\1$/u.exec(text) ?? [];
  const [, , tag, lines] =
    /^<<(["']?)(\w[\w-]*)\1\n([^]*)\n\2$/u.exec(text) ?? [];
  const document = lines?.split("\n").includes(tag ?? "") ? undefined : lines;
  return quoted ?? document ?? text;
}
