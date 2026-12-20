import { required } from "./required.ts";
import { expect, test } from "bun:test";
import {
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { modelPreference } from "../tui/model-preference.ts";

test("explicit models, providers and session launches bypass the standalone preference", () => {
  for (const flag of [
    "--provider",
    "--model",
    "--session",
    "--continue",
    "--no-session",
  ]) {
    expect(modelPreference(["--no-tools", flag], tmpdir())).toBeUndefined();
  }
});

test("save only the exact model pair in its own profile and tolerate broken or missing storage", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hand-model-")));
  try {
    const file = join(dir, "pi-hand-model.json");
    const settings = join(dir, "settings.json");
    writeFileSync(settings, '{"defaultModel":"original"}');
    const store = required(modelPreference([], dir));
    for (const bad of [
      "{",
      "null",
      "{}",
      '{"provider":1,"id":"x"}',
      " ".repeat(8193),
    ]) {
      writeFileSync(file, bad);
      expect(store.read()).toBeUndefined();
    }
    const choice = { provider: "local", id: "example/v2", extra: "not saved" };
    expect(store.save(choice)).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      provider: "local",
      id: "example/v2",
    });
    expect(store.save({ provider: "local", id: "bad\nname" })).toBe(false);
    expect(store.read()?.id).toBe("example/v2");
    expect(readFileSync(settings, "utf8")).toBe('{"defaultModel":"original"}');
    const other = required(modelPreference([], join(dir, "missing")));
    expect(other.read()).toBeUndefined();
    expect(other.save(choice)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
