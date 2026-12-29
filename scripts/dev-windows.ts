import { answerName } from "../src/config/trusted.ts";
import { field } from "../src/values.ts";
const waitForFrontend = () => {};
// Windows has no execve. Only the short-lived frontend reads the console;
// the launcher waits for clean shutdown before handing it to a fresh Bun.
if (import.meta.main) {
  Reflect.set(globalThis, Symbol.for("pi-hand.dev.source"), import.meta.path);
  await import("../tui/main.ts");
} else {
  let args = process.argv.slice(2);
  let env = process.env;
  for (;;) {
    let restart: ReturnType<typeof decodeRestart>;
    const child = Bun.spawn(
      [process.execPath, "--no-env-file", import.meta.path, ...args],
      {
        stdio: ["inherit", "inherit", "inherit"],
        env,
        ipc(message) {
          restart = decodeRestart(message);
        },
      },
    );
    // The console broadcasts Ctrl+C. Leave cancellation to the frontend.
    if (
      process.stdin.isTTY &&
      process.stdout.isTTY &&
      !args.includes("--update")
    ) {
      process.on("SIGINT", waitForFrontend);
    }
    const code = await child.exited.finally(() =>
      process.off("SIGINT", waitForFrontend),
    );
    if (code || !restart) {
      process.exitCode = code;
      break;
    }
    args = restart.args;
    env = {
      ...process.env,
      [answerName]: restart.trust ?? "",
      PI_HAND_RELOAD_ID: restart.id,
      PI_HAND_RELOAD_STARTED: String(restart.restartAt),
      PI_HAND_RELOAD_HANDOFF: restart.handoff ?? "",
    };
  }
}

function decodeRestart(value: unknown) {
  const args = field(value, "args"),
    id = field(value, "id"),
    handoff = field(value, "handoff"),
    trust = field(value, "trust"),
    restartAt = field(value, "restartAt");
  if (
    Array.isArray(args) &&
    args.every((arg): arg is string => typeof arg === "string") &&
    typeof id === "string" &&
    typeof restartAt === "number" &&
    (typeof handoff === "string" || handoff === undefined) &&
    (typeof trust === "string" || trust === undefined)
  ) {
    return { args, id, handoff, trust, restartAt };
  }
  return undefined;
}
