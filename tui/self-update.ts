import { field, objectJSON } from "../src/values.ts";
import { npmShim, updateWarnings } from "./doctor.ts";
import { execFileSync } from "node:child_process";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { bunFlags, installed as packaged, quotePosix } from "./platform.ts";
import { bunInstallation, bunInstall } from "./bun-update.ts";
import { setup } from "./bun-launcher.ts";
import { motion } from "./activity.ts";
import { updates } from "./update.ts";
import { clean } from "./view-style.ts";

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
  // npm may have a global folder without this package, as beside a Bun install.
  return (
    existsSync(pkg) &&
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
// Upgrading writes in the package's scope folder and the launcher's folder only.
// Under sudo npm can have another prefix, so the command names this one.
export function systemInstall(
  prefix: string,
  version: string,
  win = windows,
  access = accessSync,
) {
  if (win) {
    return;
  }
  const refused = new Map<unknown, string>();
  for (const folder of ["lib/node_modules/@kriswill", "bin"]) {
    try {
      access(join(prefix, folder), constants.W_OK | constants.X_OK);
    } catch (error) {
      refused.set(field(error, "code"), join(prefix, folder));
    }
  }
  // npm expands ${NAME}; a terminal hides or changes the other characters.
  const unsafe =
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]|(?! )\p{Zs}|\$\{/u.test(
      prefix,
    );
  const shown = (folder: string) =>
    unsafe ? "its folder" : JSON.stringify(folder);
  const readOnly = refused.get("EROFS");
  if (readOnly) {
    return `pi-hand cannot be updated here: ${shown(readOnly)} is on a read-only file system. Use your original installer.`;
  }
  const denied = refused.get("EACCES") ?? refused.get("EPERM");
  if (!denied) {
    return;
  }
  const problem = `pi-hand is installed system-wide: you cannot write to ${shown(denied)}.`;
  return unsafe
    ? `${problem} The path has characters that are not safe to show in a command. Use your original installer.`
    : `${problem} To update it, run:\nsudo npm install --global --prefix=${quotePosix(prefix)} --ignore-scripts ${name}@${version}`;
}
export class InstallFailure extends Error {
  static is(value: unknown): value is InstallFailure {
    return (
      typeof value === "object" &&
      value !== null &&
      Object.prototype.isPrototypeOf.call(this.prototype, value)
    );
  }
}
const certificate =
  "CERT_HAS_EXPIRED|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|UNABLE_TO_VERIFY_LEAF_SIGNATURE";
const npmCode = new RegExp(
  `^npm (?:error|ERR!) code (E[A-Z0-9_]{1,24}|${certificate})\\s*$`,
  "m",
);
// npm names the file that is in the way: one of our commands, not our package's folder.
const takenCommand =
  /^npm (?:error|ERR!) path .*(?<!@kriswill)[/\\](?:ph|pi-hand)(?:\.cmd|\.ps1)?\s*$/m;
// The error repeats the installer's whole log, which can hold credentials.
// Name only its code.
export function failureReason(manager: string, error: unknown) {
  const text = (key: string, form: RegExp) => {
    const value = field(error, key);
    return typeof value === "string" && form.test(value) ? value : "";
  };
  const log = clean(text("stderr", /./));
  const status = field(error, "status");
  const reason =
    npmCode.exec(log)?.[1] ||
    text("code", /^E[A-Z0-9_]{1,24}$/) ||
    /\b(?:EACCES|EPERM|ENOSPC|EROFS|ENOENT|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT)\b/.exec(
      log,
    )?.[0] ||
    (typeof status === "number"
      ? `exit code ${status}`
      : text("signal", /^SIG[A-Z0-9]{1,10}$/)) ||
    "an unknown error";
  const taken =
    reason === "EEXIST" && takenCommand.test(log)
      ? " Something else already has the command ph or pi-hand in npm's folder. Your pi-hand was not changed. Find out what it is, remove it if you do not need it, then run --update again."
      : "";
  return `Reason: ${manager} failed with ${reason}.${taken}`;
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
  const blocked =
    selected.manager === "npm" && systemInstall(selected.prefix, version);
  if (blocked) {
    console.error(blocked);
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
  const entry = join(root, "bin/pi-hand.mjs");
  install(selected, target, entry);
  if (
    !matches(version) ||
    installed().name !== name ||
    installed().version !== version
  ) {
    throw Error("Could not verify the installed version.");
  }
  if (manager === "bun" && !setup(entry)) {
    // The user may be in a project. bun run would start that project's code.
    return console.error(
      `${target} is installed, but its setup failed. pi-hand needs Node to start until this works:\n${[quotePosix(binary), ...bunFlags, quotePosix(entry), "--setup"].join(" ")}`,
    );
  }
  verifyLauncher(manager, version);
}
function install(
  { manager, prefix, binary }: NonNullable<ReturnType<typeof installation>>,
  target: string,
  entry: string,
) {
  try {
    if (manager === "bun") {
      bunInstall(prefix, binary, target);
    } else {
      npmInstall(prefix, target);
    }
  } catch (error) {
    // Bun can fail after it has replaced the package, which then needs Node.
    if (manager === "bun" && existsSync(entry)) {
      setup(entry);
    }
    throw new InstallFailure(failureReason(manager, error));
  }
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
