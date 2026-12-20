import { bunLayout } from "../tui/bun-update.ts";
import { expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { lookup, newer, updateLabel, updates } from "../tui/update.ts";
import { globalTarget, launcherMatches } from "../tui/self-update.ts";
import {
  mkdtempSync,
  realpathSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("numeric versions, stable after RC, no downgrades or invalid targets", () => {
  for (const [a, b] of [
    ["0.1.0-rc.9", "0.1.0-rc.10"],
    ["0.1.0-rc.5", "0.1.0"],
    ["1.9.1", "1.10.0-rc.1"],
  ] as const) {
    expect(newer(a, b)).toBe(true);
    expect(newer(b, a)).toBe(false);
    expect(newer(b, b)).toBe(false);
  }
  for (const bad of [
    "9.0.0\n",
    "latest",
    "9.0.0-beta",
    "9.0.0-rc.01",
    "9.0.0; echo",
    "990000000000000000.0.0",
  ]) {
    expect(newer("1.0.0", bad)).toBe(false);
  }
  for (const width of [10, 20, 44]) {
    expect(visibleWidth(updateLabel("0.1.0-rc.10", width))).toBeLessThanOrEqual(
      width,
    );
  }
});

test("public dist-tags only, bounded body, strict tag", async () => {
  const signal = new AbortController().signal;
  expect(
    await lookup("next", signal, async (url, options) => {
      expect(url).toBe(
        "https://registry.npmjs.org/-/package/@kriswill%2fpi-hand/dist-tags",
      );
      expect(options.credentials).toBe("omit");
      expect(options.redirect).toBe("error");
      return Response.json({ latest: "1.0.0", next: "1.1.0-rc.1" });
    }),
  ).toBe("1.1.0-rc.1");
  for (const body of [
    "{}",
    "bad",
    '{"latest":"2.0.0 --flag"}',
    " ".repeat(4097) + '{"latest":"2.0.0"}',
  ]) {
    await expect(
      lookup("latest", signal, async () => new Response(body)),
    ).rejects.toThrow();
  }
});

test("disabled sessions never check; requests coalesce, cancel and clear stale notices", async () => {
  let calls = 0;
  const probe = async (channel: string, signal: AbortSignal) => {
    calls++;
    if (signal.aborted) {
      throw Error();
    }
    return channel === "next" ? "2.0.0" : "1.0.0";
  };
  for (const key of [
    "PI_OFFLINE",
    "PI_HAND_NO_UPDATE_CHECK",
    "PI_SKIP_VERSION_CHECK",
  ]) {
    await updates("1.0.0", false, { [key]: "1" }, probe).refresh();
  }
  await updates("1.0.0", true, {}, probe).refresh();
  expect(calls).toBe(0);
  const check = updates(
    "1.0.0",
    false,
    { PI_HAND_UPDATE_CHANNEL: "next" },
    probe,
  );
  await Promise.all([check.refresh(), check.refresh()]);
  expect(calls).toBe(1);
  expect(check.available).toBe("2.0.0");
  check.stop();
  expect(await check.refresh()).toContain("Could not check");
  expect(check.available).toBeUndefined();
  expect(await updates("1.0.0", false, {}, probe).refresh()).toContain(
    "No newer",
  );
});

test("only matching global package directories, not local dependencies or links", () => {
  const prefix = realpathSync(mkdtempSync(join(tmpdir(), "pi-hand update ")));
  try {
    const local = join(prefix, "node_modules/@kriswill/pi-hand");
    const pkg = join(prefix, "lib/node_modules/@kriswill/pi-hand");
    mkdirSync(local, { recursive: true });
    mkdirSync(pkg, { recursive: true });
    expect(globalTarget(pkg, prefix, false)).toBe(true);
    expect(globalTarget(local, prefix, false)).toBe(false);
    expect(globalTarget(local, prefix, true)).toBe(true);
    mkdirSync(join(local, "bin"));
    writeFileSync(join(local, "bin/pi-hand.mjs"), "");
    const shim = join(prefix, "pi-hand.cmd");
    for (const contents of [
      "",
      "@echo other launcher",
      "node node_modules/other/bin/pi-hand.mjs",
    ]) {
      writeFileSync(shim, contents);
      expect(launcherMatches(local, prefix, true)).toBe(false);
    }
    rmSync(shim);
    symlinkSync(join(local, "bin/pi-hand.mjs"), shim);
    expect(launcherMatches(local, prefix, true)).toBe(false);
    rmSync(pkg, { recursive: true });
    symlinkSync(local, pkg, "dir");
    expect(globalTarget(local, prefix, false)).toBe(false);
  } finally {
    rmSync(prefix, { recursive: true, force: true });
  }
});

test("Bun global ownership requires a direct registry dependency, lock and matching bin link", () => {
  const prefix = realpathSync(mkdtempSync(join(tmpdir(), "pi-hand bun ")));
  const name = "@kriswill/pi-hand";
  const global = join(prefix, "install/global");
  const pkg = join(global, "node_modules", name);
  const entry = join(pkg, "bin/pi-hand.mjs");
  const launcher = join(prefix, "bin/pi-hand");
  const layout = () => bunLayout(pkg, prefix, name, "1.2.3");
  try {
    mkdirSync(join(pkg, "bin"), { recursive: true });
    mkdirSync(join(prefix, "bin"));
    writeFileSync(entry, "");
    symlinkSync(entry, launcher);
    const manifest = (spec: string) =>
      writeFileSync(
        join(global, "package.json"),
        JSON.stringify({ dependencies: { [name]: spec } }),
      );
    manifest("^1.2.3");
    expect(layout()).toBeUndefined();
    writeFileSync(join(global, "bun.lock"), "");
    expect(layout()).toBe(global);
    for (const bad of [
      "file:../checkout",
      "link:local",
      "npm:other@1.2.3",
      "1.2.2",
    ]) {
      manifest(bad);
      expect(layout()).toBeUndefined();
    }
    manifest("1.2.3");
    expect(layout()).toBe(global);
    expect(bunLayout(prefix, prefix, name, "1.2.3")).toBeUndefined();
    for (const file of [".npmrc", "bunfig.toml", ".env"]) {
      writeFileSync(join(global, file), "");
      expect(layout()).toBeUndefined();
      rmSync(join(global, file));
    }
    rmSync(launcher);
    writeFileSync(launcher, "");
    expect(layout()).toBeUndefined();
  } finally {
    rmSync(prefix, { recursive: true, force: true });
  }
});
