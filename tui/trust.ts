// Every launcher calls this once it knows the options, before a client starts.
import { settleTrust } from "../src/config/trust.ts";
import { options } from "./options.ts";

/** False if the user wants to leave. */
export function mayStart(args: ReadonlyArray<string>) {
  let checked: Array<string>;
  try {
    checked = options([...args]).args;
  } catch {
    // The client says what is wrong with them, and does not start either.
    return true;
  }
  return settleTrust(checked, process.cwd());
}
