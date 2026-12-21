import { readPreference, savePreference } from "./preference.ts";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { join } from "node:path";

type Choice = { provider: string; id: string };
const valid = (s: unknown): s is string =>
  typeof s === "string" && !!s.trim() && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(s);

// The selection belongs to this standalone profile, not Pi's global settings.
// Never pass stored IDs to CLI argument parsing or fuzzy model resolution.
export function modelPreference(args: Array<string>, dir = getAgentDir()) {
  if (
    args.some((arg) =>
      [
        "--model",
        "--provider",
        "--session",
        "--continue",
        "--no-session",
      ].includes(arg),
    )
  ) {
    return;
  }
  const path = join(dir, "pi-hand-model.json");
  return {
    read(): Choice | undefined {
      const { provider, id } = readPreference(path) ?? {};
      if (valid(provider) && valid(id)) {
        return { provider, id };
      }
      return undefined;
    },
    save({ provider, id }: Choice) {
      const data = JSON.stringify({ provider, id }) + "\n";
      if (!valid(provider) || !valid(id) || Buffer.byteLength(data) > 8192) {
        return false;
      }
      return savePreference(path, data);
    },
  };
}
