// Whether npm has a newer release, for the native client in blood/: it has no network
// access of its own. Started by dev/native.ts. With --quiet nobody asked, so there is
// nothing to say about it.
import { updates } from "../tui/update.ts";
import { updateNotes } from "../tui/update-notes.ts";
import pkg from "../package.json" with { type: "json" };

const update = updates(pkg.version, false, process.env);
const notes = process.argv.includes("--quiet")
  ? (await update.refresh(), [])
  : await updateNotes(update);
process.stdout.write(
  `${JSON.stringify({ available: update.available ?? "", notes })}\n`,
);
