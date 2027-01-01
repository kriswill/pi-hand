import { cli, managed, version } from "./resolve.mjs";

if (managed) {
  process.env.PI_MANAGED_INSTALL_ROOT = managed;
}
process.env.PI_HAND_NATIVE_ENTRY = cli;
if (process.argv[2] === "--self-test") {
  console.log(`Pi ${version} · Node ${process.version} · ${process.platform}`);
  await import("../tests/native-rpc.mjs");
} else {
  await import("../tui/main.mjs");
}
