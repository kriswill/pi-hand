// What the user answered when our launcher asked about trust. Pi's own --approve would
// hold for every folder that the run opens later. This holds for the one they were shown.
import { realpathSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { field, objectJSON } from "../values.ts";

export const answerName = "PI_HAND_TRUST";
export const answer = (folder: string, trusted: boolean) =>
  JSON.stringify({ folder: realpathSync(folder), trusted });

/** Gives Pi the answer when it decides about that folder, and no other. */
export function answerTrust(
  pi: Pick<ExtensionAPI, "on">,
  env: NodeJS.ProcessEnv = process.env,
) {
  const given = env[answerName];
  // Not for the commands that Pi runs.
  delete env[answerName];
  if (!given) {
    return;
  }
  const said = objectJSON(given);
  const trusted = field(said, "trusted");
  pi.on("project_trust", ({ cwd }) => ({
    trusted:
      typeof trusted === "boolean" &&
      field(said, "folder") === realpathSync(cwd)
        ? trusted
          ? "yes"
          : "no"
        : "undecided",
  }));
}
