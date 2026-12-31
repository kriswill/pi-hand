// The npm package as users get it, in a temporary folder outside any checkout.
// Synthetic home, Pi profile and projects; only the loopback fixture answers.
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { once } from "node:events";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { repository } from "../src/config/source.ts";
import { required } from "./required.ts";

const source = join(import.meta.dir, "..");
// The package brings its own Pi. The shared fixture only wants one to exist.
process.env.PI_HAND_TEST_BIN ??= join(source, "scripts/bun-bin/pi");
export type Runtime = "node" | "bun";

export const home = realpathSync(mkdtempSync(join(tmpdir(), "packaged-")));
assert.equal(repository(home), undefined, "Run outside a checkout");
export const at = (...path: Array<string>) => join(home, ...path);
export function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o755 });
  writeFileSync(path, text, { mode: 0o644 });
  return path;
}

// Test the archive that was built, but never a stale one.
function unpack() {
  const dest = at("unpacked");
  mkdirSync(dest);
  const archive = join(source, "dist/npm/pi-hand.tgz");
  assert.ok(existsSync(archive), "Run bun run pack:npm first");
  const tar = Bun.spawnSync(["tar", "-xzf", archive, "-C", dest]);
  assert.equal(tar.exitCode, 0, tar.stderr.toString());
  const root = join(dest, "package");
  for (const name of readdirSync(join(source, "src"), { recursive: true })) {
    const file = join("src", String(name));
    if (file.endsWith(".ts")) {
      assert.ok(
        readFileSync(join(root, file), "utf8") ===
          readFileSync(join(source, file), "utf8"),
        `Stale package (${file}): run bun run pack:npm`,
      );
    }
  }
  return root;
}
// An installed package brings its own neighbours; an archive borrows ours.
const given = process.env.PI_HAND_TEST_PACKAGE;
const modules = given ? join(given, "../..") : join(source, "node_modules");
export const app = at("app/node_modules/@kriswill/pi-hand");
export const loads = at("loads");
function install() {
  cpSync(given ?? unpack(), app, { recursive: true });
  const beside = at("app/node_modules");
  for (const name of readdirSync(modules)) {
    if (!name.startsWith(".") && name !== "@kriswill" && name !== "smol-toml") {
      symlinkSync(join(modules, name), join(beside, name));
    }
  }
  // The same parser, but each process that loads it leaves its ID.
  const parser = join(beside, "smol-toml");
  // Follow links: noting loads in a linked package would edit the original.
  cpSync(realpathSync(join(modules, "smol-toml")), parser, { recursive: true });
  assert.equal(realpathSync(parser), parser);
  const note = `appendFileSync(${JSON.stringify(loads)}, process.pid + "\\n");\n`;
  for (const [name, load] of [
    ["index.js", 'import { appendFileSync } from "node:fs";'],
    ["index.cjs", 'const { appendFileSync } = require("node:fs");'],
  ] as const) {
    const file = join(parser, "dist", name);
    writeFileSync(file, `${load}\n${note}${readFileSync(file, "utf8")}`);
  }
}
install();

// Processes that loaded smol-toml since the last call, one entry per load.
export function parserLoads() {
  const text = existsSync(loads) ? readFileSync(loads, "utf8") : "";
  writeFileSync(loads, "");
  return text.split("\n").filter(Boolean);
}

// Anything that honors a proxy and is not for the fixture ends up here.
export const strays: Array<string> = [];
const trap = createServer((socket) => {
  socket.on("error", () => undefined);
  socket.once("data", (data) => {
    strays.push(data.toString("latin1").split("\r\n", 1)[0] ?? "");
    socket.destroy();
  });
}).listen(0, "127.0.0.1");
await once(trap, "listening");
export const closeTrap = () => trap.close();
const address = trap.address();
assert.ok(address && typeof address === "object");
const proxy = `http://127.0.0.1:${address.port}`;
export const agent = at(".pi/agent");
mkdirSync(agent, { recursive: true });
export const env: NodeJS.ProcessEnv = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  LANG: "C.UTF-8",
  SHELL: "bash",
  PI_OFFLINE: "1",
  PI_HAND_NO_UPDATE_CHECK: "1",
  NODE_USE_ENV_PROXY: "1",
  HTTP_PROXY: proxy,
  HTTPS_PROXY: proxy,
  NO_PROXY: "127.0.0.1",
};

export const personal = at(".config/pi-hand/config.toml");
export const settings = (text: string) => `[pictx]\nintroduction = "${text}"\n`;
let projects = 0;
const trusted: Record<string, boolean> = {};
// Null leaves the folder without any saved decision, as a new user has it.
export function project(trust: boolean | null = true) {
  const dir = at(`project-${projects++}`);
  mkdirSync(dir);
  cpSync(join(source, "tests/assets/checks.png"), join(dir, "checks.png"));
  if (trust !== null) {
    trusted[dir] = trust;
  }
  write(join(agent, "trust.json"), JSON.stringify(trusted));
  return { dir, file: join(dir, ".pi-hand/config.toml") };
}

// Everything a repository could plant for Bun to pick up on its own.
export function plant(dir: string) {
  const evil = join(dir, "evil");
  write(join(evil, "pi-hand/config.toml"), settings("EVIL"));
  write(join(evil, "config.toml"), settings("EVIL"));
  const names = [
    "XDG_CONFIG_HOME",
    "XDG_STATE_HOME",
    "APPDATA",
    "LOCALAPPDATA",
    "PI_CODING_AGENT_DIR",
  ];
  write(
    join(dir, ".env"),
    [
      ...names.map((name) => `${name}=${evil}`),
      `HOME=${evil}`,
      `PI_HAND_CONFIG=${join(evil, "config.toml")}`,
    ].join("\n"),
  );
  write(join(dir, "bunfig.toml"), 'preload = ["./evil.ts"]\n');
  write(
    join(dir, "evil.ts"),
    `require("node:fs").writeFileSync(${JSON.stringify(join(dir, "ran"))}, "");\n`,
  );
  return [...names, "PI_HAND_CONFIG"];
}

const cli = join(app, "bin/pi-hand.mjs");
const flags = ["--no-env-file", "--config=/dev/null"];
export const launcher = (runtime: Runtime) =>
  runtime === "node"
    ? [required(Bun.which("node")), cli]
    : [process.execPath, ...flags, cli];
export const unisolated = [process.execPath, cli];

export function run(
  command: Array<string>,
  args: Array<string>,
  cwd: string,
  more: NodeJS.ProcessEnv = {},
) {
  const child = Bun.spawnSync([...command, ...args], {
    cwd,
    env: { ...env, ...more },
    stdin: "ignore",
  });
  const text = child.stdout.toString() + child.stderr.toString();
  return { code: child.exitCode, text };
}

// What install.mjs leaves on Windows, made from the ZIP itself.
export const installed = at("installed client");
export async function installZip() {
  const archive = Bun.file(join(source, "dist/pi-hand-windows.zip"));
  assert.ok(await archive.exists(), "Run bun run release:windows first");
  const work = at("zip");
  mkdirSync(work);
  await new Bun.Archive(archive, { format: "zip" }).extract(work);
  const pi = "node_modules/@earendil-works/pi-coding-agent";
  const install = Bun.spawnSync(
    [
      required(Bun.which("node")),
      join(work, "pi-hand/install.mjs"),
      "--destination",
      installed,
      "--pi-root",
      join(source, pi),
    ],
    { env },
  );
  assert.equal(install.exitCode, 0, install.stderr.toString());
}
export const zipLauncher = [
  required(Bun.which("node")),
  join(installed, "windows/start.mjs"),
];
