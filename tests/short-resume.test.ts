import { resumeFlags } from "../tui/launch.ts";
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { resolveShortSession, shortSession } from "../tui/resume.ts";
import { options } from "../tui/options.ts";
import { resumeLauncher } from "../tui/doctor.ts";
import { resumeCommand } from "../tui/platform.ts";

const flipDrive = (s: string) =>
  s.replace(/^[A-Za-z]:/, (drive) =>
    drive === drive.toLowerCase() ? drive.toUpperCase() : drive.toLowerCase(),
  );

test("short IDs disambiguate shared UUID suffixes and check the selected header", () => {
  const home = mkdtempSync(join(tmpdir(), "hand-resume-"));
  const old = process.env.PI_CODING_AGENT_DIR;
  try {
    process.env.PI_CODING_AGENT_DIR = home;
    const cwd = process.cwd();
    const dir = SessionManager.create(cwd).getSessionDir();
    expect(dir.startsWith(home)).toBe(true);
    mkdirSync(dir, { recursive: true });
    const id = "01234567-89ab-7def-8000-ab98deadbeef";
    const other = id.replace("ab98", "ab99");
    const file = join(dir, `2026-12-19T06-15-18-755Z_${id}.jsonl`);
    const save = (path: string, id: string, project = cwd) =>
      writeFileSync(
        path,
        JSON.stringify({ type: "session", id, cwd: project }) + "\n",
      );

    save(file, id, process.platform === "win32" ? flipDrive(cwd) : cwd);
    if (process.platform === "win32") {
      expect(shortSession(cwd, flipDrive(file), id)).toBe("deadbeef");
    }
    expect(shortSession(cwd, file, id)).toBe("deadbeef");
    expect(options(["--no-tools", "--resume", "DEADBEEF"]).args).toEqual([
      "--no-tools",
      "--session",
      file,
    ]);
    expect(shortSession(cwd, join(home, "custom.jsonl"), id)).toBeUndefined();
    save(file.replace(id, other), other);
    expect(shortSession(cwd, file, id)).toBe("8deadbeef");
    expect(options(["--resume", id.toUpperCase()]).args).toEqual([
      "--session",
      file,
    ]);
    expect(resolveShortSession(cwd, id.replaceAll("-", "")).id).toBe(id);
    expect(() => resolveShortSession(cwd, "deadbeef")).toThrow(/Ambiguous/);
    expect(resolveShortSession(cwd, "8deadbeef").path).toBe(file);
    save(file, id, join(home, "different"));
    expect(() => resolveShortSession(cwd, "8deadbeef")).toThrow(/No matching/);
    save(file, other);
    expect(() => resolveShortSession(cwd, "8deadbeef")).toThrow(/No matching/);
    rmSync(file);
    expect(() => resolveShortSession(cwd, "8deadbeef")).toThrow(/No matching/);
  } finally {
    if (old === undefined) {
      delete process.env.PI_CODING_AGENT_DIR;
    } else {
      process.env.PI_CODING_AGENT_DIR = old;
    }
    rmSync(home, { recursive: true, force: true });
  }
});

test("short resume never accepts paths or conflicting session selectors", () => {
  for (const args of [
    ["--continue"],
    ["--session", "file.jsonl"],
    ["--no-session"],
    ["--resume", "12345678"],
  ]) {
    expect(() => options(["--resume", "abcd1234", ...args])).toThrow(
      /--resume/,
    );
  }
  for (const key of [
    "",
    "123",
    "abcd1234.jsonl",
    "abcd-1234",
    "012345678-9ab-7def-8000-ab98deadbeef",
    "../bad",
    "a".repeat(33),
  ]) {
    expect(() => options(["--resume", key])).toThrow(/hex digits/);
  }
  expect(
    resumeCommand(
      "C:/app",
      "C:/sessions/name.jsonl",
      true,
      false,
      true,
      "deadbeef",
      "pi-hand-dev.cmd",
    ),
  ).toBe("pi-hand-dev.cmd --resume deadbeef");
});

test("resume launcher uses the exact dev shim and falls back when missing or shadowed", () => {
  const home = mkdtempSync(join(tmpdir(), "hand launcher "));
  try {
    const bin = join(home, ".local/bin");
    const other = join(home, "other");
    const win = process.platform === "win32";
    const name = win ? "pi-hand-dev.cmd" : "pi-hand-dev";
    const path = [other, bin].join(delimiter);
    const live = () => resumeLauncher("live", home, true, home, home, path);
    expect(live()).toBeUndefined();
    mkdirSync(bin, { recursive: true });
    mkdirSync(other);
    writeFileSync(join(bin, name), "", { mode: 0o755 });
    for (const ext of [".exe", ".ps1"]) {
      writeFileSync(join(other, "pi-hand-dev" + ext), "");
    }
    expect(live()).toBe(name);
    const root = join(
      home,
      ".local/share/pi-hand-dev/node_modules/@kriswill/pi-hand",
    );
    expect(resumeLauncher("npm", home, true, root, home, path)).toBe(name);
    writeFileSync(join(other, name), "", { mode: 0o755 });
    expect(live()).toBe(
      win
        ? String.raw`& "$HOME\.local\bin\pi-hand-dev.cmd"`
        : '"$HOME/.local/bin/pi-hand-dev"',
    );
    expect(resumeLauncher("source", home, true, home)).toBe(
      win ? undefined : "./pi-hand",
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("unsafe tool values suppress the hint instead of widening access", () => {
  expect(resumeFlags(options(["--tools", "bash;echo unsafe"]))).toBeUndefined();
});
