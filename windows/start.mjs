import { cli, managed } from "./resolve.mjs";
import { settleWords } from "../tui/words.mjs";

// Tab in PowerShell and in Git Bash.
if (process.argv[2] === "--complete") {
  const { complete } = await import("../tui/complete.mjs");
  await complete(process.argv.slice(3));
  process.exit();
}
settleWords();
if (managed) {
  process.env.PI_MANAGED_INSTALL_ROOT = managed;
}
process.env.PI_HAND_NATIVE_ENTRY = cli;
if (process.argv[2] === "--self-test") {
  await import("../tests/native-rpc.mjs");
} else {
  await import("../tui/main.mjs");
}
