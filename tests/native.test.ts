import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const moduleURL = new URL("../bin/native.mjs", import.meta.url).href;
const { matchesTarget } = await import(moduleURL);

test("native headers must match the executable type, OS and CPU", () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-header-"));
  try {
    const file = join(dir, "test");
    const header = Buffer.alloc(128);
    const check = (os: string, cpu: string) => {
      writeFileSync(file, header);
      return matchesTarget(file, os, cpu);
    };
    header.writeUInt32BE(0x7f454c46);
    header[4] = 2;
    header[5] = 1;
    header[18] = 62;
    expect(check("linux", "x64")).toBe(false);
    header[16] = 3;
    expect(check("linux", "x64")).toBe(true);
    expect(check("linux", "arm64")).toBe(false);
    header.fill(0);
    header.writeUInt32LE(0xfeedfacf);
    header.writeUInt32LE(0x0100000c, 4);
    header[12] = 6;
    expect(check("darwin", "arm64")).toBe(false);
    header[12] = 2;
    expect(check("darwin", "arm64")).toBe(true);
    expect(check("darwin", "x64")).toBe(false);
    header.fill(0);
    header.write("MZ");
    header[60] = 64;
    header.write("PE", 64);
    header.writeUInt16LE(0x8664, 68);
    header.writeUInt16LE(0x2002, 86);
    expect(check("win32", "x64")).toBe(false);
    header[87] = 0;
    expect(check("win32", "x64")).toBe(true);
    expect(check("win32", "arm64")).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// bun run adds a node -> bun symlink when Node isn't installed.
const candidate = Bun.which("node");
const node =
  candidate && realpathSync(candidate) !== realpathSync(process.execPath)
    ? candidate
    : undefined;
function launcher(body: string) {
  return spawn(
    node ?? process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import {runFrontend} from ${JSON.stringify(moduleURL)};
    await runFrontend(process.execPath,['-e',${JSON.stringify(body)}],process.env);
    process.exit(97); // unexpected fallback after the child started
  `,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
}

test("a started frontend is not replayed on nonzero exit", async () => {
  const child = launcher("process.exit(42)");
  expect((await once(child, "close"))[0]).toBe(42);
});

test.skipIf(!node || process.platform === "win32")(
  "the Node shim forwards SIGTERM without a crash warning",
  async () => {
    const child = launcher(
      "console.log(process.pid);setTimeout(()=>process.exit(99),3000)",
    );
    const closed = once(child, "close");
    let error = "";
    child.stderr.on("data", (data) => {
      error += data;
    });
    await once(child.stdout, "data");
    child.kill("SIGTERM");
    expect((await closed)[0]).toBe(143);
    expect(error).not.toContain("--doctor");
  },
);

test.skipIf(!node || process.platform === "win32")(
  "unexpected frontend termination is reported without replay",
  async () => {
    const child = launcher('process.kill(process.pid,"SIGKILL")');
    let error = "";
    child.stderr.on("data", (data) => {
      error += data;
    });
    expect((await once(child, "close"))[0]).toBe(137);
    expect(error).toContain("SIGKILL");
    expect(error).toContain("--doctor");
  },
);

test("a launch failure returns control to JavaScript under Node and Bun", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pi-no-launcher-"));
  try {
    for (const runtime of node
      ? [node, process.execPath]
      : [process.execPath]) {
      const child = spawn(
        runtime,
        [
          "--input-type=module",
          "-e",
          `
        import {runFrontend} from ${JSON.stringify(moduleURL)};
        await runFrontend(${JSON.stringify(join(dir, "missing"))},[],process.env);
        process.exit(77);
      `,
        ],
        { stdio: "ignore" },
      );
      expect((await once(child, "close"))[0]).toBe(77);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
