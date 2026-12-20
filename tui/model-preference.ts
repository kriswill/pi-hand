import { objectJSON } from "../src/values.ts";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { randomUUID } from "node:crypto";
import {
  lstatSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
      try {
        const stat = lstatSync(path);
        if (!stat.isFile() || stat.size > 8192) {
          return;
        }
        const { provider, id } = objectJSON(readFileSync(path, "utf8"));
        if (valid(provider) && valid(id)) {
          return { provider, id };
        }
      } catch {
        /* absent or unreadable: keep Pi's selection */
      }
      return undefined;
    },
    save({ provider, id }: Choice) {
      const data = JSON.stringify({ provider, id }) + "\n";
      if (!valid(provider) || !valid(id) || Buffer.byteLength(data) > 8192) {
        return false;
      }
      const temp = `${path}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temp, data, { flag: "wx", mode: 0o600 });
        renameSync(temp, path);
        return true;
      } catch {
        try {
          rmSync(temp, { force: true });
        } catch {
          /* best effort */
        }
        return false;
      }
    },
  };
}
