// The settings that stand for a flag of the launch. Both clients know only the flags, so
// the launcher adds them. It also takes out the two that only say "not as in the file".
import { field, objectJSON } from "../values.ts";
import type { ClientSettings } from "./schema.ts";

const feedback = ["--hand-feedback", "--no-hand-feedback"];
const edits = ["--hand-auto-edits", "--hand-confirm-edits", "--hand-read-only"];
/** One of these on the command line, and the setting for the same does not count. */
const subjects = {
  telemetry: ["--hand-telemetry", "--no-hand-telemetry"],
  feedback,
  edits,
  // The experiment has strategies of its own.
  strategy: ["--hand-strategy", "--hand-pictx"],
};
const launcherOnly = ["--no-hand-feedback", "--hand-auto-edits"];

/** Takes out what only the launcher knows. */
export function takeOut(argv: ReadonlyArray<string>) {
  for (const [one = "", ...others] of [feedback, edits]) {
    const other = argv.includes(one)
      ? others.find((flag) => argv.includes(flag))
      : undefined;
    if (other) {
      throw Error(`Use only one of ${one} and ${other}.`);
    }
  }
  return {
    rest: argv.filter((arg) => !launcherOnly.includes(arg)),
    typed: launcherOnly.filter((flag) => argv.includes(flag)),
  };
}
export const choosesEdits = (argv: ReadonlyArray<string>) =>
  edits.some((flag) => argv.includes(flag));
/** The flags that the settings stand for, without those that the user has decided. */
export function flagsFor(
  settings: Partial<ClientSettings>,
  argv: ReadonlyArray<string>,
) {
  const { telemetry, feedback: shown, edits: chosen, strategy } = settings;
  const stand = {
    telemetry: telemetry?.value ? ["--hand-telemetry"] : [],
    feedback: shown?.value ? ["--hand-feedback"] : [],
    edits: modes[chosen?.value ?? "auto"],
    strategy:
      strategy?.value === "selective" ? ["--hand-strategy", "selective"] : [],
  };
  return [
    ...unless(subjects.telemetry, stand.telemetry, argv),
    ...unless(subjects.feedback, stand.feedback, argv),
    ...unless(subjects.edits, stand.edits, argv),
    ...unless(subjects.strategy, stand.strategy, argv),
  ];
}
const modes = {
  auto: [],
  confirm: ["--hand-confirm-edits"],
  off: ["--hand-read-only"],
};
const unless = (
  subject: ReadonlyArray<string>,
  flags: ReadonlyArray<string>,
  argv: ReadonlyArray<string>,
) => (subject.some((flag) => argv.includes(flag)) ? [] : flags);
/** A command line without the flags that came from the settings. */
export const withoutAdded = (
  args: ReadonlyArray<string>,
  added: ReadonlyArray<string>,
) =>
  args.filter(
    (arg, i) =>
      !added.includes(arg) &&
      !(args[i - 1] === "--hand-strategy" && added.includes("--hand-strategy")),
  );

/** For the command that opens the session again, which says what the user typed: the flags
 * that came from the settings, and those that the launcher has taken out. They travel with
 * the settings files, so a live reload keeps them. */
export type Changed = { added?: Array<string>; typed?: Array<string> };
export const changed = (
  added: Array<string>,
  typed: Array<string>,
): Changed => ({
  ...(added.length ? { added } : null),
  ...(typed.length ? { typed } : null),
});
export function readChanged(pin: string | undefined) {
  const value = pin ? objectJSON(pin) : {};
  const all = (key: string, known: ReadonlyArray<string>) => {
    const flags = field(value, key);
    return Array.isArray(flags)
      ? known.filter((flag) => flags.includes(flag))
      : [];
  };
  return {
    added: all("added", Object.values(subjects).flat()),
    typed: all("typed", launcherOnly),
  };
}
