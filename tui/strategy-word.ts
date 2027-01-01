// `ph strategy` and `ph strategy NAME`: short for a line of `config`, which does the rest.
// Like tui/words.ts it runs before Pi loads.
import type { Command } from "./words.ts";

export const strategyCommand: Command = {
  name: "strategy",
  takes: "[NAME]",
  about: "Show or choose how the model treats large outputs",
  to: ["config", "strategy"],
  options: true,
  care: true,
};
/** The line of `config` for it. Any other line stays as it is. */
export function asConfig(argv: ReadonlyArray<string>) {
  const [first, ...rest] = argv;
  if (first !== "strategy") {
    return argv;
  }
  // The name of a settings file is no strategy.
  const named = rest.some(
    (arg, i) => !arg.startsWith("-") && rest[i - 1] !== "--config",
  );
  return ["config", ...(named ? ["set"] : []), first, ...rest];
}
/** The word after `config` that needs no other. */
export const showing = (next: string | undefined) =>
  next === "strategy" ? next : "show";
