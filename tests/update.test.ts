import { bunBinary } from "../tui/bun-prefix.ts";
import { bunLayout } from "../tui/bun-update.ts";
import { expect, test } from "bun:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { lookup, newer, updateLabel, updates } from "../tui/update.ts";
import {
  failureReason,
  globalTarget,
  launcherMatches,
  systemInstall,
} from "../tui/self-update.ts";
import {
  accessSync,
  chmodSync,
  mkdtempSync,
  realpathSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";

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

test.skipIf(process.platform === "win32")(
  "Bun is found where it installs itself, then where the system has it",
  () => {
    const home = join(process.env.BUN_INSTALL ?? join(homedir(), ".bun"));
    const [own, nix, system] = [
      join(home, "bin/bun"),
      "/run/current-system/sw/bin/bun",
      "/usr/bin/bun",
    ];
    const found = (...there: Array<string>) =>
      bunBinary(home, (path) => there.includes(String(path)));
    expect(found(system, nix, own)).toBe(own);
    expect(found(system, nix)).toBe(nix);
    expect(found(system)).toBe(system);
    // Not from PATH.
    expect(found("/usr/local/bin/bun", "./bun")).toBeUndefined();
  },
);

test("only matching global package directories, not local dependencies or links", () => {
  const prefix = realpathSync(mkdtempSync(join(tmpdir(), "pi-hand update ")));
  try {
    // npm's folder is there, but this package is not.
    expect(globalTarget(prefix, prefix, false)).toBe(false);
    mkdirSync(join(prefix, "lib/node_modules"), { recursive: true });
    expect(globalTarget(prefix, prefix, false)).toBe(false);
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

const refuse = (refused: Record<string, string>): typeof accessSync => {
  return (path) => {
    const code = refused[String(path)];
    if (code) {
      throw Object.assign(Error(code), { code });
    }
  };
};
const sudo = (folder: string, prefix: string) =>
  `pi-hand is installed system-wide: you cannot write to ${JSON.stringify(folder)}. To update it, run:\n` +
  `sudo npm install --global --prefix=${prefix} --ignore-scripts @kriswill/pi-hand@1.2.3`;

test("only the scope and launcher folders must be writable for an npm upgrade", () => {
  const prefix = realpathSync(mkdtempSync(join(tmpdir(), "pi-hand it's ")));
  const modules = join(prefix, "lib/node_modules");
  const scope = join(modules, "@kriswill");
  const pkg = join(scope, "pi-hand");
  const launchers = join(prefix, "bin");
  const quoted = `'${prefix.replaceAll("'", String.raw`'\''`)}'`;
  try {
    for (const folder of [pkg, launchers]) {
      mkdirSync(folder, { recursive: true });
    }
    expect(systemInstall(prefix, "1.2.3", false)).toBeUndefined();
    for (const folder of [modules, pkg, scope, launchers]) {
      chmodSync(folder, 0o555);
      // Permission bits do not stop root, so refuse on its behalf.
      const access =
        process.getuid?.() === 0 ? refuse({ [folder]: "EACCES" }) : accessSync;
      const needed = folder === scope || folder === launchers;
      expect(systemInstall(prefix, "1.2.3", false, access)).toBe(
        needed ? sudo(folder, quoted) : undefined,
      );
      expect(systemInstall(prefix, "1.2.3", true, access)).toBeUndefined();
      chmodSync(folder, 0o755);
    }
  } finally {
    rmSync(prefix, { recursive: true, force: true });
  }
});

const check = (refused: Record<string, string>) =>
  systemInstall("/opt/n", "1.2.3", false, refuse(refused));
test("sudo is offered for EACCES and EPERM only, never on a read-only file system", () => {
  const scope = "/opt/n/lib/node_modules/@kriswill";
  for (const code of ["EACCES", "EPERM"]) {
    expect(check({ "/opt/n/bin": code })).toBe(sudo("/opt/n/bin", "'/opt/n'"));
  }
  for (const code of ["ENOENT", "EIO"]) {
    expect(check({ "/opt/n/bin": code })).toBeUndefined();
    expect(check({ [scope]: code, "/opt/n/bin": "EACCES" })).toBe(
      sudo("/opt/n/bin", "'/opt/n'"),
    );
  }
  const readOnly =
    'pi-hand cannot be updated here: "/opt/n/bin" is on a read-only file system. Use your original installer.';
  expect(check({ "/opt/n/bin": "EROFS" })).toBe(readOnly);
  expect(check({ [scope]: "EACCES", "/opt/n/bin": "EROFS" })).toBe(readOnly);
});

test("no command for a prefix that npm or a terminal reads differently", () => {
  for (const part of [
    "\u001B[31m",
    "\n",
    "\u009B",
    "\u200B",
    "\u202E",
    "\u2028",
    "\u00A0",
    "\u3164",
    "${HOME}",
  ]) {
    const prefix = `/opt/a${part}b`;
    const told = (code: string) =>
      systemInstall(
        prefix,
        "1.2.3",
        false,
        refuse({ [join(prefix, "bin")]: code }),
      );
    expect(told("EACCES")).toBe(
      "pi-hand is installed system-wide: you cannot write to its folder. The path has characters that are not safe to show in a command. Use your original installer.",
    );
    expect(told("EROFS")).toBe(
      "pi-hand cannot be updated here: its folder is on a read-only file system. Use your original installer.",
    );
  }
  // Ordinary spaces, other scripts and a lone dollar sign stay exact.
  expect(
    systemInstall(
      "/opt/é $x",
      "1.2.3",
      false,
      refuse({ "/opt/é $x/bin": "EACCES" }),
    ),
  ).toBe(sudo("/opt/é $x/bin", "'/opt/é $x'"));
});

test("only short E codes and SIG names are accepted as a reason", () => {
  const long = `E${"A".repeat(25)}`;
  for (const [stderr, more, reason] of [
    ["npm error code NPM_TOKEN\n", { status: 1 }, "exit code 1"],
    [`npm error code ${long}\n`, { status: 1 }, "exit code 1"],
    [`npm error code ${long.slice(1)}\n`, { code: "ENOENT" }, "ENOENT"],
    [`npm error code ${long.slice(0, 25)}\n`, {}, long.slice(0, 25)],
    ["npm error code ERR_SOCKET_TIMEOUT\n", {}, "ERR_SOCKET_TIMEOUT"],
    ["", { code: "SECRET", status: 2 }, "exit code 2"],
    ["", { code: long, signal: "SIGKILL" }, "SIGKILL"],
    ["", { code: "ENOENT\nSECRET" }, "an unknown error"],
    ["", { signal: "SECRET" }, "an unknown error"],
    ["", { signal: `SIG${"A".repeat(11)}` }, "an unknown error"],
  ] as const) {
    expect(failed(stderr, more)).toBe(`Reason: npm failed with ${reason}.`);
  }
});

const failed = (stderr: string, more: object = { status: 243 }) =>
  failureReason("npm", Object.assign(Error(stderr), { stderr, ...more }));
test("a failed installer is reduced to one code, never its log", () => {
  const secret = "npm error //registry.npmjs.org/:_authToken=npm_SECRET\n";
  for (const [stderr, code] of [
    [`${secret}npm error code EACCES\nnpm error syscall rename\n`, "EACCES"],
    ["npm ERR! code ENOSPC\r\n", "ENOSPC"],
    ["npm \u001B[31merror\u001B[39m \u001B[94mcode\u001B[39m E404\n", "E404"],
    ["error: ENOSPC: no space left on device", "ENOSPC"],
    ["error: ENOENT: no such file or directory", "ENOENT"],
    ["npm error code CERT_HAS_EXPIRED\n", "CERT_HAS_EXPIRED"],
    ["npm error code CERT_SECRET\n", "exit code 243"],
    [secret, "exit code 243"],
    ["npm error code npm_SECRET\n", "exit code 243"],
  ] as const) {
    expect(failed(stderr)).toBe(`Reason: npm failed with ${code}.`);
  }
  expect(failed("", { code: "ETIMEDOUT", status: null })).toBe(
    "Reason: npm failed with ETIMEDOUT.",
  );
  expect(failed("", { status: null, signal: "SIGKILL" })).toBe(
    "Reason: npm failed with SIGKILL.",
  );
  expect(failureReason("bun", Error(secret))).toBe(
    "Reason: bun failed with an unknown error.",
  );
});

test("npm's EEXIST explains a taken command, and only that", () => {
  const code = "npm error code EEXIST\n";
  for (const path of [
    "/opt/n/bin/ph",
    "/opt/n/bin/pi-hand",
    String.raw`C:\Users\A B\npm\ph.cmd`,
    String.raw`C:\npm\pi-hand.ps1`,
  ]) {
    expect(failed(`${code}npm error path ${path}\r\n`)).toBe(
      "Reason: npm failed with EEXIST. Something else already has the command ph or pi-hand in npm's folder. Your pi-hand was not changed. Find out what it is, remove it if you do not need it, then run --update again.",
    );
  }
  for (const log of [
    "",
    "npm error path /home/me/.npm/_cacache/tmp/1a2b\n",
    "npm error path /opt/n/bin/graph\n",
    // Our package's folder, not a command.
    "npm error path /opt/n/lib/node_modules/@kriswill/pi-hand\n",
  ]) {
    expect(failed(code + log)).toBe("Reason: npm failed with EEXIST.");
  }
});
