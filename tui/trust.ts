// What a client has to ask before it starts Pi, once the options are known.
import { questionFor } from "../src/config/trust.ts";
import { options } from "./options.ts";

export function trustQuestion(args: ReadonlyArray<string>) {
  let checked: Array<string>;
  try {
    checked = options([...args]).args;
  } catch {
    // The client says what is wrong with them, and does not start Pi.
    return undefined;
  }
  return questionFor(checked, process.cwd());
}
