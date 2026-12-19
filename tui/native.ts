import { isAbsolute } from "node:path";
import { root, interpreter } from "./layout.ts";

if (
  !isAbsolute(root) ||
  !isAbsolute(interpreter) ||
  !["node", "bun"].includes(process.argv[4] ?? "")
) {
  throw Error("Start pi-hand through the installed launcher.");
}
process.argv.splice(2, 5);
if (process.argv[2] === "--self-test") {
  await import("../tests/native-rpc.ts");
  console.log("Native frontend RPC check passed.");
} else {
  await import("./main.ts");
}
