// Serve the unpublished native matrix and wrapper. Public Pi peers still come from npm.
import assert from "node:assert/strict";
import {
  chmod,
  mkdtemp,
  mkdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isolatedEnv } from "../tui/platform.ts";
import { host, nativeBuild } from "./native-targets.mjs";
import pkg from "../package.json" with { type: "json" };

const mode = process.argv[2];
const { dest, targets } = nativeBuild(mode, process.argv[3]);
const consumer = process.argv[4] === "--consumer";
assert(
  targets.includes(host) && (consumer || process.platform !== "win32"),
  "Use --consumer for Windows",
);
const home = await realpath(await mkdtemp(join(tmpdir(), "hand-native-")));
const project = join(home, "empty");
const agent = join(home, "agent");
const env = {
  ...isolatedEnv(home, agent),
  BUN_INSTALL: join(home, ".bun"),
  npm_config_ignore_scripts: "true",
  npm_config_cache: join(home, "cache"),
  npm_config_prefix: join(home, "npm"),
  npm_config_userconfig: join(home, ".npmrc"),
  npm_config_audit: "false",
  npm_config_fund: "false",
};
async function run(cmd: string[], cwd = project, extra = {}) {
  const child = Bun.spawn(cmd, {
    cwd,
    env: { ...env, ...extra },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
    timeout: 180000,
  });
  const [out, err, status] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  assert.equal(status, 0, `${cmd[0]}: ${out}\n${err}`);
  return out;
}
const hostPackage = `${pkg.name}-${host}`;
const archives = ["pi-hand", ...targets];
const names = [pkg.name, ...targets.map((target) => `${pkg.name}-${target}`)];
const manifests = await Promise.all(
  archives.map(async (id) =>
    JSON.parse(
      await run(["tar", "-xOf", id + ".tgz", "package/package.json"], dest),
    ),
  ),
);
const registry = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname.slice(1));
    const index = names.indexOf(path);
    if (index >= 0) {
      const m = manifests[index];
      return Response.json({
        name: m.name,
        "dist-tags": { latest: m.version },
        versions: {
          [m.version]: {
            ...m,
            dist: { tarball: new URL(`/${archives[index]}.tgz`, req.url).href },
          },
        },
      });
    }
    return archives.some((id) => path === `${id}.tgz`)
      ? new Response(Bun.file(join(dest, path)))
      : new Response(null, { status: 404 });
  },
});
try {
  await mkdir(project);
  await writeFile(
    env.npm_config_userconfig,
    `@kriswill:registry=${registry.url}\n`,
  );
  const spec = `${pkg.name}@${pkg.version}`,
    version = `pi-hand ${pkg.version}`;
  if (consumer) {
    const win = process.platform === "win32";
    const command = (bin: string) =>
      win ? ["cmd.exe", "/d", "/c", bin + ".cmd"] : [bin];
    await run([
      ...command("npm"),
      "install",
      "--ignore-scripts",
      "--no-fund",
      "--no-audit",
      spec,
    ]);
    const launcher = command(join("node_modules", ".bin", "pi-hand"));
    assert.equal((await run([...launcher, "--version"])).trim(), version);
    assert.match(
      await run([...launcher, "--self-test"]),
      /Native frontend RPC check passed/,
    );
    console.log(`${host}: installed npm command selected the native frontend.`);
  } else {
    await mkdir(join(env.BUN_INSTALL, "bin"), { recursive: true });
    await symlink(process.execPath, join(env.BUN_INSTALL, "bin/bun"));
    const pi = resolve("node_modules/.bin/pi"); // The pinned SDK CLI, never a host Pi.
    for (const manager of ["npm", "bun"]) {
      const bin =
        manager === "npm"
          ? join(home, "npm/bin/pi-hand")
          : join(env.BUN_INSTALL, "bin/pi-hand");
      await run(
        manager === "npm"
          ? ["npm", "install", "-g", spec]
          : ["bun", "add", "-g", "--ignore-scripts", spec],
      );
      assert.equal((await run([bin, "--version"])).trim(), version);
      assert.match(
        await run([bin, "--self-test"]),
        /Native frontend RPC check passed/,
      );
      console.log(
        `${manager} global (${mode}): native launcher + Pi RPC passed`,
      );
      console.log(
        await run(["bun", "run", "product"], process.cwd(), {
          TEST_LAUNCHER: bin,
          TEST_FRONTEND: "Native binary",
          PI_HAND_TEST_BIN: pi,
        }),
      );
    }
    // On a Node install, Bun's control variables must not redirect the embedded runtime.
    const shim = join(home, "npm/bin/pi-hand"),
      plant = join(home, "plant");
    await mkdir(plant);
    await writeFile(join(plant, "preload.ts"), "console.log('preloaded')\n");
    for (const extra of [
      { BUN_BE_BUN: "1" },
      { BUN_OPTIONS: "--preload=./preload.ts" },
    ])
      assert.equal(
        (await run([shim, "--version"], plant, extra)).trim(),
        version,
      );
    // A matching package whose binary cannot run leaves the JS client in charge.
    const binary = join(
      home,
      "npm/lib/node_modules",
      pkg.name,
      "node_modules",
      hostPackage,
      "pi-hand",
    );
    for (const disable of [() => chmod(binary, 0o644), () => rm(binary)]) {
      await disable();
      const out = await run([shim, "--self-test"]);
      assert.match(out, /Native Pi RPC/);
      assert.doesNotMatch(out, /Native frontend RPC check passed/);
    }
    console.log(
      "Bun variables ignored under Node; unusable binary: JS fallback passed.",
    );
    await run([pi, "install", `npm:${spec}`]);
    const installed = await run([
      "find",
      agent,
      "-path",
      "*/node_modules/@kriswill/pi-hand/package.json",
    ]);
    assert.equal(installed.trim().split("\n").length, 1);
    assert(installed.includes("/node_modules/"));
    console.log(
      await run(["bun", "run", "smoke"], process.cwd(), {
        PI_HAND_TEST_PACKAGE: resolve(installed.trim(), ".."),
        PI_HAND_TEST_BIN: pi,
      }),
    );
    await run(["npm", "install", "--prefix", project, "--omit=optional", spec]);
    const out = await run([
      join(project, "node_modules/.bin/pi-hand"),
      "--self-test",
    ]);
    assert.match(out, /Native Pi RPC/);
    assert.doesNotMatch(out, /Native frontend RPC check passed/);
    console.log("No optional binary: JS fallback passed.");
    // Nothing outside the install tree may supply the frontend.
    const fake = join(plant, "node_modules", hostPackage);
    await mkdir(fake, { recursive: true });
    await writeFile(
      join(fake, "package.json"),
      JSON.stringify({
        name: hostPackage,
        version: pkg.version,
        piHandNative: { bytes: (await stat(process.execPath)).size },
      }),
    );
    await symlink(process.execPath, join(fake, "pi-hand"));
    await symlink(join(plant, "node_modules"), join(home, ".node_modules"));
    const launcher = join(project, "node_modules", pkg.name, "bin/pi-hand.mjs");
    for (const runtime of ["node", "bun"])
      assert.equal(
        (
          await run([runtime, launcher, "--version"], plant, {
            NODE_PATH: "node_modules",
          })
        ).trim(),
        version,
      );
    console.log(
      "Planted NODE_PATH, home and working-directory packages ignored.",
    );
  }
} finally {
  registry.stop(true);
  await rm(home, { recursive: true, force: true });
}
