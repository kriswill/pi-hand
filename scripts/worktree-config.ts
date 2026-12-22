import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { field } from "../src/values.ts";

export function git(cwd: string, ...args: Array<string>) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trimEnd();
}
export function checkouts(cwd: string) {
  return git(cwd, "worktree", "list", "--porcelain", "-z")
    .split("\0\0")
    .filter(Boolean)
    .map((record) => {
      const fields = record.split("\0");
      const path = fields[0]?.slice("worktree ".length);
      if (!path || fields.includes("bare")) {
        throw Error("Expected a non-bare Git checkout");
      }
      return {
        path: resolve(path),
        branch: fields
          .find((x) => x.startsWith("branch refs/heads/"))
          ?.slice("branch refs/heads/".length),
        head: fields.find((x) => x.startsWith("HEAD "))?.slice(5),
      };
    });
}
function localPath(value: string) {
  const path = value.startsWith("~/") ? join(homedir(), value.slice(2)) : value;
  if (!isAbsolute(path) || /\p{Cc}/u.test(path)) {
    throw Error("Use an absolute path or ~/… in worktree settings");
  }
  return resolve(path);
}
// Read only operator-owned configuration. Do not source the file, evaluate
// shell syntax, or propagate unrelated dotenv keys to another checkout.
function localSettings(primary: string): Record<string, string | undefined> {
  const file = join(primary, ".env");
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) {
    return {};
  }
  if (!stat.isFile() || git(primary, "ls-files", "--", ".env")) {
    throw Error(
      "Worktree settings require a local, untracked, regular .env in the primary checkout",
    );
  }
  return parseEnv(readFileSync(file, "utf8"));
}
export function settings(primary: string) {
  const values = localSettings(primary);
  const dir = values.PI_HAND_WORKTREE_DIR;
  const command = values.PI_HAND_WORKTREE_COMMAND;
  const launch = values.PI_HAND_WORKTREE_LAUNCH ?? "terminal";
  if (launch !== "terminal" && launch !== "herdr") {
    throw Error("PI_HAND_WORKTREE_LAUNCH must be terminal or herdr");
  }
  return {
    directory: dir
      ? localPath(dir)
      : join(dirname(primary), "wt", basename(primary)),
    command: command ? localPath(command) : undefined,
    launch,
  };
}
function children(value: unknown, key: string): ReadonlyArray<unknown> {
  const list = field(value, key);
  return Array.isArray(list) ? list : [];
}
export function originatingSpace(layout: unknown, terminal: string) {
  const matches = children(layout, "spaces").filter(
    (space) =>
      !field(space, "machine") &&
      children(space, "tabs").some((tab) =>
        children(tab, "terminals").some(
          (t) => field(t, "terminal") === terminal,
        ),
      ),
  );
  const id = field(matches[0], "id");
  if (matches.length !== 1 || typeof id !== "string" || !id) {
    throw Error("Cannot identify a unique local Herdr space for this terminal");
  }
  return id;
}
export function herdrSpace() {
  const terminal = process.env.HC_TERMINAL_ID;
  if (!terminal) {
    throw Error("Launch --herdr from a terminal in the intended Herdr space");
  }
  const layout: unknown = JSON.parse(
    execFileSync("herdr-app", ["ls"], { encoding: "utf8" }),
  );
  return originatingSpace(layout, terminal);
}
