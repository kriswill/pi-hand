// The settings by name, as `config get`, `set` and `unset` and Tab take them. The launcher
// needs this before Pi loads, so nothing of Pi is imported here.
const both = ["on", "off"];
type Setting = {
  table: "pictx" | "client";
  /** What it can be on the command line. Without them it is text. */
  values?: ReadonlyArray<string>;
  /** In the file it is true or false. */
  toggle?: true;
};
const settings = {
  guide: { table: "pictx", values: ["inline", "first-call", "off"] },
  introduction: { table: "pictx" },
  reminders: { table: "pictx" },
  wasm: { table: "client", values: both, toggle: true },
  telemetry: { table: "client", values: both, toggle: true },
  feedback: { table: "client", values: both, toggle: true },
  edits: { table: "client", values: ["auto", "confirm", "off"] },
  strategy: { table: "client", values: ["passive", "selective"] },
} satisfies Record<string, Setting>;
export type Name = keyof typeof settings;
export const setting = (name: Name): Setting => settings[name];
const isName = (name: string): name is Name => Object.hasOwn(settings, name);
export const names = Object.keys(settings).filter(isName);

export const verbs = [
  { value: "show", about: "All settings and where they come from" },
  { value: "get", about: "Print one setting" },
  { value: "set", about: "Change one setting in your own file" },
  { value: "unset", about: "Take one setting out of your own file" },
];
export type Order =
  | { verb: "show" }
  | { verb: "strategy" }
  | { verb: "get" | "unset"; name: Name }
  | { verb: "set"; name: Name; value: string };
/** Whether this is `config` with one of the words that need a name. */
export const named = ([first, verb = ""]: ReadonlyArray<string>) =>
  first === "config" && ["get", "set", "unset"].includes(verb);

const list = (words: ReadonlyArray<string>) =>
  words.join(", ").replace(/, (?=[^,]*$)/u, " or ");
function allowed(name: Name) {
  const { values = [], toggle } = setting(name);
  return toggle ? [...values, "true", "false"] : values;
}
/** What such a line asks for, or what is wrong with it. `shown` makes a typed word safe. */
export function order(
  [, verb = "", name, value, ...more]: ReadonlyArray<string>,
  shown: (typed: string) => string,
): Order | string {
  const all = list(names);
  if (name === undefined) {
    return `config ${verb} needs a name: ${all}.`;
  }
  if (!isName(name)) {
    return `Unknown setting: ${shown(name)}. It can be ${all}.`;
  }
  if (verb !== "set") {
    const spare = value === undefined ? undefined : shown(value);
    return spare === undefined
      ? { verb: verb === "get" ? "get" : "unset", name }
      : `Unexpected word after config ${verb} ${name}: ${spare}.`;
  }
  return change(name, value, more[0], shown);
}
function change(
  name: Name,
  value: string | undefined,
  spare: string | undefined,
  shown: (typed: string) => string,
): Order | string {
  const verb = "set";
  if (name === "reminders") {
    return { verb, name, value: value ?? "" };
  }
  const values = allowed(name);
  const choice = values.length ? list(values) : "text in quotes";
  if (value === undefined) {
    return `config set ${name} needs a value: ${choice}.`;
  }
  if (spare !== undefined) {
    const hint = values.length ? "It takes one word." : "Put it in quotes.";
    return `Unexpected word after the value of ${name}: ${shown(spare)}. ${hint}`;
  }
  return !values.length || values.includes(value)
    ? { verb, name, value }
    : `${name} cannot be ${shown(value)}. It can be ${choice}.`;
}
/** A value of the command line as the file has it. */
export const stored = (name: Name, value: string) =>
  setting(name).toggle ? value === "on" || value === "true" : value.trim();
/** What can follow such a line, for Tab. */
export function following([, verb = "", name, ...more]: ReadonlyArray<string>) {
  if (name === undefined) {
    return names.filter((one) => verb === "get" || one !== "reminders");
  }
  return verb === "set" && isName(name) && !more.length
    ? (setting(name).values ?? [])
    : [];
}
