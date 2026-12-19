import { closeSync, openSync, readSync } from "node:fs";

// Check the executable header, not just its extension and permission bits.
// This is a format check, not verification of the binary's provenance.
export function matchesTarget(path, os, cpu) {
  if (cpu !== "x64" && cpu !== "arm64") return false;
  const arm = cpu === "arm64";
  const fd = openSync(path, "r");
  try {
    const header = Buffer.alloc(64);
    if (readSync(fd, header, 0, header.length, 0) !== header.length)
      return false;
    if (os === "linux")
      return (
        header.readUInt32BE(0) === 0x7f454c46 &&
        header[4] === 2 &&
        header[5] === 1 &&
        [2, 3].includes(header.readUInt16LE(16)) &&
        header.readUInt16LE(18) === (arm ? 0xb7 : 0x3e)
      );
    if (os === "darwin")
      return (
        arm &&
        header.readUInt32LE(0) === 0xfeedfacf &&
        header.readUInt32LE(4) === 0x0100000c &&
        header.readUInt32LE(12) === 2
      );
    if (os !== "win32" || header.readUInt16LE(0) !== 0x5a4d) return false;
    const offset = header.readUInt32LE(0x3c);
    return (
      readSync(fd, header, 0, 24, offset) === 24 &&
      header.readUInt32LE(0) === 0x4550 &&
      (header.readUInt16LE(22) & 0x2002) === 2 &&
      header.readUInt16LE(4) === (arm ? 0xaa64 : 0x8664)
    );
  } finally {
    closeSync(fd);
  }
}

// A failed spawn may fall back; a started process must never be replayed.
// Only Node needs a supervising process on POSIX: its execve aborts on error.
export async function runFrontend(binary, args, env) {
  if (process.platform !== "win32" && process.versions.bun && process.execve) {
    try {
      process.execve(binary, [binary, ...args], env);
    } catch {
      return;
    }
  }
  const { spawn } = await import("node:child_process");
  const { constants } = await import("node:os");
  let child;
  try {
    child = spawn(binary, args, { stdio: "inherit", env });
  } catch {
    return;
  }
  const handlers = new Map();
  const forwarded = new Set();
  for (const signal of process.platform === "win32"
    ? []
    : ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT"]) {
    const forward = () => {
      if (child.pid && child.exitCode === null && child.kill(signal))
        forwarded.add(signal);
    };
    handlers.set(signal, forward);
    process.on(signal, forward);
  }
  const result = await new Promise((resolve) => {
    child.on("error", (error) => {
      if (!child.pid) resolve(null);
      else console.error(`pi-hand: ${error.message}`);
    });
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  for (const [signal, forward] of handlers) process.off(signal, forward);
  if (!result) return;
  if (result.signal) {
    if (!forwarded.has(result.signal))
      console.error(
        `pi-hand: native frontend stopped by ${result.signal}. Check pi-hand --doctor.`,
      );
    process.exit(128 + (constants.signals[result.signal] ?? 0));
  }
  process.exit(result.code ?? 1);
}
