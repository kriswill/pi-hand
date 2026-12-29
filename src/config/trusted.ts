// What the user answered when we asked whether to trust a folder. Pi's own --approve
// would hold for every folder that the run opens later. This holds for the one they saw.
import { realpathSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { field, objectJSON } from "../values.ts";

export const answerName = "PI_HAND_TRUST";
/** The three answers, in the order of the options in trust.ts. */
export const answer = (folder: string, picked: number) =>
  JSON.stringify({ folder, trusted: picked < 2, remember: picked === 0 });
/** For the next Pi of this run. The user may have changed what is saved since. */
export const repeated = (given: string) =>
  JSON.stringify({ ...objectJSON(given), remember: false });
export function repeatAnswer() {
  const given = process.env[answerName];
  if (given) {
    process.env[answerName] = repeated(given);
  }
}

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
  pi.on("project_trust", ({ cwd }) => {
    if (
      typeof trusted !== "boolean" ||
      field(said, "folder") !== realpathSync(cwd)
    ) {
      return { trusted: "undecided" };
    }
    // Pi saves it where its own question does.
    return {
      trusted: trusted ? "yes" : "no",
      remember: trusted && field(said, "remember") === true,
    };
  });
}
