import { existsSync } from "node:fs";
import { join } from "node:path";
import { updateWarnings } from "./doctor.ts";
import { root } from "./layout.ts";
import { installed } from "./platform.ts";
import type { updates } from "./update.ts";

/** Installed from npm, so that --update can replace it. */
export const packaged = installed && existsSync(join(root, "bin/pi-hand.mjs"));

/** What /update says, for both clients. */
export async function updateNotes(
  update: Pick<ReturnType<typeof updates>, "refresh" | "available">,
  scripted = false,
) {
  const notes = [await update.refresh()];
  const warnings = scripted ? [] : updateWarnings();
  notes.push(...warnings);
  if (update.available && packaged && warnings.length) {
    notes.push(
      "Quit and use the same launcher by absolute path with --update. Verify the destination before confirming.",
    );
  } else if (update.available) {
    notes.push(
      packaged
        ? `For global npm or Bun installs, quit and run ${process.platform === "win32" ? "pi-hand.cmd" : "pi-hand"} --update. Otherwise use your original installer.`
        : "Update using your original installer.",
    );
  }
  return notes;
}
