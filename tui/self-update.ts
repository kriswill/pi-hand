import { objectJSON } from "../src/values.ts";
import { npmShim, updateWarnings } from "./doctor.ts";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { bunFlags, installed as packaged, quotePosix } from "./platform.ts";
import { bunInstallation, bunInstall } from "./bun-update.ts";
import { setup } from "./bun-launcher.ts";
import { motion } from "./activity.ts";
import { updates } from "./update.ts";

const name = "@kriswill/pi-hand";
const bin = dirname(process.execPath);
const windows = process.platform === "win32";
const cli = windows
  ? join(bin, "node_modules/npm/bin/npm-cli.js")
  : resolve(bin, "../lib/node_modules/npm/bin/npm-cli.js");
const root = resolve(import.meta.dirname, "..");

// Never search the project or PATH for an updater. Only use Node's adjacent
// npm CLI and refuse local dependencies, linked checkouts and alternate layouts.
function npm(...args: Array<string>) {
  return execFileSync(process.execPath, [cli, ...args], {
    cwd: homedir(),
    encoding: "utf8",
    timeout: 120_000,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}
export function globalTarget(home: string, prefix: string, win = windows) {
  const modules = join(prefix, win ? "node_modules" : "lib/node_modules");
  const scope = join(modules, "@kriswill");
  const pkg = join(scope, "pi-hand");
  return (
    ![modules, scope, pkg].some((file) => lstatSync(file).isSymbolicLink()) &&
    realpathSync(pkg) === realpathSync(home)
  );
}
export function launcherMatches(home: string, prefix: string, win = windows) {
  const shim = win ? join(prefix, "pi-hand.cmd") : join(prefix, "bin/pi-hand");
  const entry = join(home, "bin/pi-hand.mjs");
  if (!existsSync(shim) || !existsSync(entry) || !lstatSync(entry).isFile()) {
    return false;
  }
  if (!win) {
    return realpathSync(shim) === realpathSync(entry);
  }
  return npmShim(shim);
}
function installation(version: string) {
  if (!packaged || !existsSync(join(root, "bin/pi-hand.mjs"))) {
    return;
  }
  const bun = bunInstallation(root, name, version);
  if (typeof Bun !== "undefined") {
    return bun;
  }
  if (bun) {
    return;
  }
  if (!existsSync(cli)) {
    return;
  }
  const prefix = npm("prefix", "-g");
  if (!isAbsolute(prefix) || !globalTarget(root, prefix)) {
    return;
  }
  if (!launcherMatches(root, prefix)) {
    return;
  }
  if (
    npm("config", "get", "registry", "--global") !==
    "https://registry.npmjs.org/"
  ) {
    return;
  }
  const registry = npm("config", "get", "@kriswill:registry", "--global");
  if (!["undefined", "https://registry.npmjs.org/"].includes(registry)) {
    return;
  }
  return { manager: "npm" as const, prefix, binary: cli };
}

export async function selfUpdate(current: string) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw Error("Run --update in an interactive terminal.");
  }
  for (const line of updateWarnings()) {
    console.log(line);
  }
  const check = updates(current, false, process.env);
  console.log(await check.refresh());
  const version = check.available;
  if (!version) {
    if (!check.disabled && check.failed) {
      process.exitCode = 1;
    }
    return;
  }
  const selected = installation(current);
  if (!selected) {
    console.error(
      "Not a supported global npm or Bun install. Use your original installer (Bun, from your home folder: bun add -g --ignore-scripts @kriswill/pi-hand && bun run pi-hand --setup).",
    );
    process.exitCode = 1;
    return;
  }
  await replaceInstall(selected, current, version);
}
async function replaceInstall(
  selected: NonNullable<ReturnType<typeof installation>>,
  current: string,
  version: string,
) {
  const { manager, prefix, binary } = selected;
  const matches = (version: string) => {
    const actual = installation(version);
    return (
      actual?.manager === manager &&
      actual.prefix === prefix &&
      actual.binary === binary
    );
  };
  const target = `${name}@${version}`;
  console.log(
    `Close other pi-hand sessions first. Replace the global ${manager} install at ${JSON.stringify(prefix)} with ${target}?`,
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let answer: string;
  try {
    answer = await rl.question("Type yes to install, or Enter to cancel: ");
  } finally {
    rl.close();
  }
  if (answer !== "yes") {
    return console.log("Cancelled.");
  }
  if (
    !matches(current) ||
    installed().name !== name ||
    installed().version !== current
  ) {
    throw Error("Installation changed. Run --update again.");
  }
  console.log(`Installing ${target}…`);
  if (manager === "bun") {
    bunInstall(prefix, binary, target);
  } else {
    npmInstall(prefix, target);
  }
  if (
    !matches(version) ||
    installed().name !== name ||
    installed().version !== version
  ) {
    throw Error("Could not verify the installed version.");
  }
  const entry = join(root, "bin/pi-hand.mjs");
  if (manager === "bun" && !setup(entry)) {
    // The user may be in a project. bun run would start that project's code.
    return console.error(
      `${target} is installed, but its setup failed. pi-hand needs Node to start until this works:\n${[quotePosix(binary), ...bunFlags, quotePosix(entry), "--setup"].join(" ")}`,
    );
  }
  verifyLauncher(manager, version);
}
function npmInstall(prefix: string, target: string) {
  npm(
    "install",
    "--global",
    `--prefix=${prefix}`,
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--registry=https://registry.npmjs.org/",
    target,
  );
}
function verifyLauncher(manager: string, version: string) {
  const reported = execFileSync(
    process.execPath,
    [
      ...(manager === "bun" ? bunFlags : []),
      join(root, "bin/pi-hand.mjs"),
      "--version",
    ],
    {
      cwd: homedir(),
      encoding: "utf8",
      timeout: 15_000,
      stdio: ["ignore", "pipe", "pipe"],
    },
  ).trim();
  if (reported !== `pi-hand ${version}`) {
    throw Error("Launcher version mismatch.");
  }
  console.log(
    `${motion ? "(╯°□°)╯︵ ┻━┻  " : ""}Installed pi-hand ${version}. Start pi-hand again.`,
  );
}
const installed = () =>
  objectJSON(readFileSync(join(root, "package.json"), "utf8"));
