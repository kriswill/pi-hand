// The file that /checkpoint keeps, by the code of today's client.
import { realpathSync } from "node:fs";
import { Checkpoint } from "../tui/checkpoint.ts";
import { field } from "../src/values.ts";
import { nothing } from "./wasm-scan.ts";
import type { Found } from "./wasm-scan.ts";

export function keeper() {
  // It belongs to the session that it was made in, and is only in memory.
  let kept: { session: string; checkpoint: Checkpoint } | undefined;
  /** `folder` is what Pi trusts. Done at once: nothing else happens in between. */
  return function onFile(folder: string, request: string): Found {
    const words: unknown = JSON.parse(request);
    const [session = "", command = "", argument = ""] = Array.isArray(words)
      ? words.map(String)
      : [];
    try {
      if (realpathSync(process.cwd()) !== folder) {
        throw Error("Requires --workspace and trusted pi-hand Bash.");
      }
      if (kept?.session !== session) {
        kept = { session, checkpoint: new Checkpoint(folder) };
      }
      const text = kept.checkpoint.command(`/${command}`, argument);
      return { ...nothing, ok: true, text, keeps: kept.checkpoint.active };
    } catch (error) {
      const text = String(field(error, "message"));
      return { ...nothing, text, keeps: !!kept?.checkpoint.active };
    }
  };
}
