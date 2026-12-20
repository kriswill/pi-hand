import { test, expect } from "bun:test";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";

// Only load the native binding on hosts with the pinned prebuilds.
const supported =
  (process.platform === "linux" && ["x64", "arm64"].includes(process.arch)) ||
  (process.platform === "darwin" && process.arch === "arm64");
const pty = test.skipIf(!supported);
async function create(timeout = 3000) {
  const { terminalDriver } = await import("./terminal-driver.ts");
  return terminalDriver(
    tmpdir(),
    { PATH: process.env.PATH, LANG: "C.UTF-8" },
    timeout,
  );
}
pty(
  "VT state tracks wide glyphs, foreground color and the visible buffer",
  async () => {
    const { Screen } = await import("./terminal-screen.ts");
    const view = new Screen(10, 3, () => {});
    try {
      const write = (text: string) => view.vt.vtWrite(Buffer.from(text));
      write("界\u001b[38;2;31;41;59mOK\u001b[0m");
      expect(view.hasColor([31, 41, 59], "OK")).toBe(true);
      expect(view.hasColor([31, 41, 60], "OK")).toBe(false);
      write("\r\nline2\r\nline3\r\nline4");
      expect(view.text()).toBe("line2\nline3\nline4");
      write("\u001b[?1049h\u001b[Hsample");
      expect(view.text()).toBe("sample");
      write("\u001b[?1049l");
      expect(view.text()).toBe("line2\nline3\nline4");
    } finally {
      view.vt.close();
    }
  },
);
pty(
  "PTY resize reaches the child, persists across restarts and cancels old waits",
  async () => {
    const driver = await create();
    try {
      driver.start([
        "bash",
        "--norc",
        "-c",
        "echo ready; read -r; stty size; read -r",
      ]);
      await driver.waitFor("ready");
      driver.resize(50, 12);
      driver.keys("Enter");
      await driver.waitFor("12 50");
      const cancelled = assert.rejects(
        driver.waitFor("next"),
        /Terminal closed/,
      );
      driver.start(["bash", "--norc", "-c", "echo next; stty size; read -r"]);
      await cancelled;
      expect(await driver.waitFor("12 50")).toContain("next");
      expect(driver.screen()).not.toContain("ready");
    } finally {
      driver.close();
    }
  },
);
pty(
  "deadline includes the last screen and does not poison later waits",
  async () => {
    const driver = await create(500);
    try {
      driver.start(["bash", "--norc", "-c", "echo marker; read -r"]);
      await driver.waitFor("marker");
      await assert.rejects(
        driver.waitFor("missing"),
        /Expected missing:[\s\S]*marker/,
      );
      await driver.waitFor("marker");
    } finally {
      driver.close();
    }
  },
);
pty(
  "a read boundary inside synchronized output does not publish half a frame",
  async () => {
    const driver = await create();
    try {
      driver.start([
        "bash",
        "--norc",
        "-c",
        String.raw`printf '\033[?2026hfirst'; sleep 0.1; printf ' second\033[?2026l'; read -r`,
      ]);
      expect(await driver.waitFor("first")).toContain("first second");
    } finally {
      driver.close();
    }
  },
);
