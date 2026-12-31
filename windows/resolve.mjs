// Resolve libraries from the user's existing Pi, never the target project's dependencies.
// Node loads it with --import in each program and thread of ours that start.mjs starts.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resolvePi } from "./locate.mjs";

const source = JSON.parse(
  readFileSync(join(import.meta.dirname, "runtime.json"), "utf8"),
);
export const { managed } = source;
export const { cli, version } = resolvePi(source);
const parentURL = pathToFileURL(cli).href;
registerHooks({
  resolve(name, context, next) {
    if (
      name === "@earendil-works/pi-coding-agent" ||
      name === "@earendil-works/pi-tui"
    ) {
      return next(name, { ...context, parentURL });
    }
    return next(name, context);
  },
});
