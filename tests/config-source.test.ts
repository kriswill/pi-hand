import { afterAll, expect, test } from "bun:test";
import { chmodSync, linkSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { readConfig } from "../dev/config-file.ts";
import { prepare } from "../dev/config-launch.ts";
import {
  explicitPin,
  layeredPin,
  personalFile,
  readPin,
  stateHome,
} from "../dev/config-source.ts";
import { parseLaunch } from "../tui/launch.ts";
import { tree } from "./config-fixture.ts";

const t = tree();
afterAll(t.remove);
const host = (env: Record<string, string | undefined>, platform = "linux") => ({
  platform,
  home: "/home/user",
  env,
});

test("personal and state paths follow the platform, never a relative root", () => {
  for (const platform of ["linux", "darwin"]) {
    const file = (env: Record<string, string | undefined>) =>
      personalFile(host(env, platform));
    expect(file({ XDG_CONFIG_HOME: "/cfg" })).toBe("/cfg/pi-hand/config.toml");
    for (const env of [{}, { XDG_CONFIG_HOME: "" }, { XDG_CONFIG_HOME: "x" }]) {
      expect(file(env)).toBe("/home/user/.config/pi-hand/config.toml");
    }
  }
  expect(stateHome(host({ XDG_STATE_HOME: "../s" }))).toBe(
    "/home/user/.local/state/pi-hand",
  );
  expect(personalFile({ ...host({}), home: "." })).toBeUndefined();
});
test("Windows path rules (synthetic; no native Windows run)", () => {
  const file = (APPDATA: string) => personalFile(host({ APPDATA }, "win32"));
  expect(file(String.raw`C:\Users\k\AppData\Roaming`)).toBe(
    String.raw`C:\Users\k\AppData\Roaming\pi-hand\config.toml`,
  );
  expect(file(String.raw`\\server\share\k`)).toBe(
    String.raw`\\server\share\k\pi-hand\config.toml`,
  );
  for (const value of ["", "Roaming", String.raw`\Roaming`, "C:Roaming"]) {
    expect(file(value)).toBeUndefined();
  }
  for (const device of [String.raw`\\?\C:\x`, String.raw`\\.\pipe\x`]) {
    expect(file(device)).toBeUndefined();
  }
  // XDG and HOME never leak into Windows, or APPDATA into Unix.
  expect(
    personalFile(host({ XDG_CONFIG_HOME: "/c" }, "win32")),
  ).toBeUndefined();
  expect(personalFile(host({ APPDATA: "C:\\x" }))).toStartWith("/home/user");
});
test("the checkout is the only project; ancestors and nested folders are not", () => {
  const config = ".pi-hand/config.toml";
  t.write(`outer/${config}`, "");
  t.write(`outer/checkout/nested/${config}`, "");
  const pick = () => layeredPin(t.at("outer/checkout")).project;
  expect(pick()).toBeUndefined();
  t.dir("outer/checkout", config);
  // Even an unusable entry is reported rather than skipped.
  expect(pick()).toBe(t.at("outer/checkout", config));
});
test("explicit paths start at the checkout and survive a link change", () => {
  t.dir("one");
  symlinkSync(t.at("one"), t.at("current"));
  expect(explicitPin("current/x.toml", "--config", t.at()).explicit).toBe(
    t.at("one/x.toml"),
  );
  for (const value of ["", "  ", "a\0b"]) {
    expect(() => explicitPin(value, "--config", t.at())).toThrow(
      "needs a file path",
    );
  }
});
test("a pin round-trips and rejects anything but absolute paths", () => {
  const pin = layeredPin(t.at("outer/checkout"));
  expect(readPin(JSON.stringify(pin))).toEqual(pin);
  const chosen = { explicit: "/x.toml", via: "--config" as const };
  expect(readPin(JSON.stringify(chosen))).toEqual(chosen);
  for (const bad of [
    "[]",
    '{"explicit":"x.toml","via":"--config"}',
    '{"explicit":"/x.toml"}',
    '{"explicit":"/x.toml","via":"--config","personal":"/y.toml"}',
    '{"personal":"/a/../b"}',
    '{"project":1}',
  ]) {
    expect(() => readPin(bad)).toThrow();
  }
});
const reason = (path: string, kind: "selected" | "personal" | "project") => {
  try {
    return readConfig(path, kind);
  } catch (error) {
    return error instanceof Error ? error.message : "";
  }
};

test("personal refusal identifies the writable ancestor, not the safe file", () => {
  const path = t.write("shared/pi-hand/config.toml", "ok");
  for (const dir of [t.at("shared"), dirname(path)]) {
    chmodSync(dir, 0o775);
    expect(reason(path, "personal")).toContain(`directory ${dir} `);
    chmodSync(dir, 0o755);
  }
  expect(readConfig(path, "personal")).toBe("ok");
});
test("reads are bounded to one safe regular file and never quote it", () => {
  const good = t.write("cfg/pi-hand/config.toml", "ok");
  expect(readConfig(good, "personal")).toBe("ok");
  expect(reason(t.at("none/pi-hand/config.toml"), "personal")).toBe(
    "file not found",
  );
  expect(reason(t.dir("folder"), "selected")).toContain("not a regular file");
  expect(reason(t.write("big", "x".repeat(8193)), "selected")).toContain(
    "larger than 8 KiB",
  );
  expect(reason(t.write("open", "SECRET", 0o666), "selected")).toContain(
    "changed by other users",
  );
  symlinkSync(good, t.at("alias"));
  expect(reason(t.at("alias"), "selected")).toContain("is a link");
  linkSync(t.write("cfg2/pi-hand/config.toml", "ok"), t.at("second"));
  expect(reason(t.at("cfg2/pi-hand/config.toml"), "personal")).toContain(
    "hard link",
  );
  expect(readConfig(t.at("second"), "selected")).toBe("ok");
  t.dir("real");
  t.write("real/config.toml", "ok");
  t.dir("proj");
  symlinkSync(t.at("real"), t.at("proj/.pi-hand"));
  expect(reason(t.at("proj/.pi-hand/config.toml"), "project")).toContain(
    "linked .pi-hand",
  );
  // Shared checkouts are often group-writable. Exact approval covers changes.
  const shared = t.write("team/.pi-hand/config.toml", "ok", 0o664);
  expect(readConfig(shared, "project")).toBe("ok");
  expect(dirname(realpathSync(shared))).toBe(join(t.at("team"), ".pi-hand"));
});
test("unsaved sessions require the checkout; local commands and reload are exempt", () => {
  const checkout = t.at("checkout");
  const elsewhere = (args: Array<string>) => prepare(args, t.at(), checkout);
  expect(() => elsewhere(["--no-session"])).toThrow("Start from the checkout");
  for (const args of [["--help"], ["--version"], ["--hand-settings", "{}"]]) {
    expect(elsewhere(args)).toEqual(args);
  }
});
const onWindows = (args: Array<string>) =>
  prepare(
    args,
    String.raw`c:\Work\pi-hand`,
    String.raw`C:\work\pi-hand`,
    "win32",
  );
test("Windows sessions skip the starting-directory check (synthetic)", () => {
  for (const args of [[], ["--no-session"], ["--hand-read-only"]]) {
    expect(onWindows(args)).toEqual(args);
  }
  for (const args of [
    ["config", "show"],
    ["--config", "x.toml"],
  ]) {
    expect(() => onWindows(args)).toThrow("not connected on Windows");
  }
});
test("clients other than the checkout launcher reject configuration options", () => {
  for (const args of [
    ["--config", "x.toml"],
    ["--config=x.toml"],
    ["--hand-settings", "{}"],
    ["config", "show"],
  ]) {
    expect(() => parseLaunch(args, "")).toThrow("Unsupported option");
  }
});
