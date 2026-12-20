// Windows has no execve. Only the short-lived frontend reads the console;
// the launcher waits for clean shutdown before handing it to a fresh Bun.
if (import.meta.main) {
  Reflect.set(globalThis, Symbol.for("pi-hand.dev.source"), import.meta.path);
  await import("../tui/main.ts");
} else {
  let args = process.argv.slice(2);
  let env = process.env;
  for (;;) {
    let restart:
      | { args: Array<string>; id: string; restartAt: number; handoff?: string }
      | undefined;
    const child = Bun.spawn([process.execPath, import.meta.path, ...args], {
      stdio: ["inherit", "inherit", "inherit"],
      env,
      ipc(message) {
        restart = message;
      },
    });
    const code = await child.exited;
    if (code || !restart) {
      process.exitCode = code;
      break;
    }
    args = restart.args;
    env = {
      ...process.env,
      PI_HAND_RELOAD_ID: restart.id,
      PI_HAND_RELOAD_STARTED: String(restart.restartAt),
      PI_HAND_RELOAD_HANDOFF: restart.handoff ?? "",
    };
  }
}
