// Resolve libraries from the user's existing Pi, never the target project's dependencies.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { resolvePi } from "./locate.mjs";

const home = resolve(import.meta.dirname, "..");
const source = JSON.parse(
  readFileSync(join(home, "windows", "runtime.json"), "utf8"),
);
const { cli, version } = resolvePi(source);
if (source.managed) {
  process.env.PI_MANAGED_INSTALL_ROOT = source.managed;
}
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
process.env.PI_HAND_NATIVE_ENTRY = cli;
if (process.argv[2] === "--self-test") {
  console.log(`Pi ${version} · Node ${process.version} · ${process.platform}`);
  await import("../tests/native-rpc.mjs");
} else {
  await import("../tui/main.mjs");
}
