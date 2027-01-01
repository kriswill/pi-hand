// What `ph help` and `ph help flags` print, and what is said about a mistake in the
// command line. Colors change no word: without a terminal the same text comes plain.
import { styleText } from "@earendil-works/pi-tui";
import { monochrome } from "./activity.ts";
import { usage } from "./options.ts";
import { systemMode, themePreference } from "./theme.ts";
import { paint, setPalette } from "./view-style.ts";
import { offered, typed } from "./words.ts";
import type { Command, Mistake } from "./words.ts";

const plain = (text: string) => text;
/** The user's highlight. Nobody asks the terminal how light it is, so only commands,
 * options and their values depend on that guess. */
function inks(color: boolean) {
  if (!color || monochrome) {
    return { name: plain, value: plain, title: plain };
  }
  const { mode, accent } = themePreference().read();
  setPalette((mode === "system" ? systemMode({}) : mode) === "light", accent);
  return {
    name: (text: string) => paint("accent", text),
    value: (text: string) => paint("subcommand", text),
    title: (text: string) => styleText(text, { bold: true }, "truecolor"),
  };
}
type Inks = ReturnType<typeof inks>;

/** Options with their values, and the words in front of a colon at the start of a line. */
const colored = (text: string, { name, value, title }: Inks) =>
  text
    .replaceAll(
      /(--[a-z][a-z-]*)( (?:[A-Z]+|[a-z-]+(?:\|[a-z-]+)+)(?![\w-]))?/gu,
      (_, option: string, after?: string) =>
        name(option) + (after ? ` ${value(after.slice(1))}` : ""),
    )
    .replaceAll(
      /^( *)([A-Z][\w ]*:)/gmu,
      (_, space: string, words: string) => space + title(words),
    );

const width = 80;
/** One command, in two columns. An example that does not fit gets a line of its own. */
function row(
  { name, takes, about, example }: Omit<Command, "to">,
  called: string,
  ink: Inks,
) {
  const left = [called, name].filter(Boolean).join(" ");
  // `flags` is a word to type, not a value.
  const word = takes && !/[A-Z]/u.test(takes);
  const plain = takes ? `${left} ${takes}` : left;
  const column = called === "ph" ? 23 : 26;
  const gap = " ".repeat(column - 2 - plain.length);
  const shown = word
    ? ink.name(plain)
    : ink.name(left) + (takes ? ` ${ink.value(takes)}` : "");
  const line = `  ${shown}${gap}${about}`;
  if (!example) {
    return line;
  }
  const [, before = "", value = ""] = /^(.*?)([A-Z]*)$/u.exec(example) ?? [];
  const sample = `for example: ${ink.name(`${called} ${before}`.trimEnd())} ${ink.value(value)}`;
  const size = column + `${about}, for example: ${called} ${example}`.length;
  return size > width
    ? `${line},\n${" ".repeat(column)}${sample}`
    : `${line}, ${sample}`;
}
/** The commands that one letter stands for, in a line. */
function letters(called: string, { name: ink, value }: Inks) {
  const short = offered.filter(({ letter }) => letter);
  const list = (words: Array<string | undefined>) =>
    words
      .map((word = "") => ink(word))
      .join(", ")
      .replace(/, (?=[^,]*$)/u, " and ");
  return `  ${list(short.map(({ letter }) => letter))} are short for ${list(short.map(({ name }) => name))}: ${ink(`${called} w r`)} ${value("ID")}`;
}
/** The short page, with the name that the user typed. */
export function page(called: string, color: boolean) {
  const ink = inks(color);
  const rows = (care: boolean) =>
    offered.flatMap((command) => {
      if (command.quiet || !!command.care !== care) {
        return [];
      }
      const { name, second } = command;
      const both = second && { name, takes: second.name, about: second.about };
      return [command, ...(both ? [both] : [])].map((one) =>
        row(one, called, ink),
      );
    });
  return [
    `${ink.title("pi-hand")}, a coding terminal built on Pi. ${ink.name("ph")} is short for ${ink.name("pi-hand")}.`,
    "",
    row({ name: "", about: "Start a new session in this folder" }, called, ink),
    ...rows(false),
    letters(called, ink),
    "",
    ...rows(true),
    "",
    colored(
      "Options for one launch: --model ID, --thinking LEVEL, --no-mcp and more.",
      ink,
    ),
    "In a session, type / for commands and ? for shortcuts.",
  ].join("\n");
}
export const flags = (color: boolean) =>
  colored(
    `${usage}\nType / for commands, /help for controls or ? for shortcuts.`,
    inks(color),
  );
/** What --help asks for. */
export const help = (args: ReadonlyArray<string>) =>
  (args[args.indexOf("--help") + 1] === "flags"
    ? flags
    : page.bind(null, typed))(process.stdout.isTTY);
/** Only the command to type instead has a color. */
export function mistake(
  { message, suggested }: Mistake,
  color = process.stderr.isTTY,
) {
  const at = message.lastIndexOf(suggested);
  const end = at + suggested.length;
  return (
    message.slice(0, at) + inks(color).name(suggested) + message.slice(end)
  );
}
