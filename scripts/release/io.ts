import { spawnSync } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { field, isRecord } from "../../src/values.ts";
export const repo = "kriswill/pi-hand";
export const url = `https://github.com/${repo}`;
export const registry = "https://registry.npmjs.org/@kriswill%2fpi-hand";
export function requireThat(ok: unknown, message: string): asserts ok {
  if (!ok) {
    throw Error(message);
  }
}
export function clean(text: string) {
  return stripVTControlCharacters(text)
    .replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .trim()
    .slice(0, 300);
}
export function run(
  cmd: string,
  args: Array<string>,
  extra: Record<string, string> = {},
  timeout = 45_000,
) {
  const r = spawnSync(cmd, args, {
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      GH_HOST: "github.com",
      GH_REPO: repo,
      GH_PROMPT_DISABLED: "1",
      GIT_TERMINAL_PROMPT: "0",
      ...extra,
    },
  });
  if (r.status !== 0) {
    throw Error(
      `${cmd} ${args[0]}: ${clean(r.stderr || r.error?.message || `exit ${r.status}`)}. Reconcile before retrying.`,
    );
  }
  return r.stdout.trimEnd();
}
export const git = (...args: Array<string>) => run("git", args);
export const gh = (...args: Array<string>) => run("gh", args);
export function api(path: string) {
  const result: unknown = JSON.parse(gh("api", `repos/${repo}/${path}`));
  return result;
}
export function pages(path: string, key?: string) {
  const result: unknown = JSON.parse(
    gh(
      "api",
      "--paginate",
      "--slurp",
      `repos/${repo}/${path}${path.includes("?") ? "&" : "?"}per_page=100`,
    ),
  );
  return list(result).flatMap((page) => list(key ? field(page, key) : page));
}
export function list(value: unknown): Array<unknown> {
  requireThat(Array.isArray(value), "Expected an array");
  return value;
}
export function text(value: unknown, key: string) {
  const item = field(value, key);
  requireThat(typeof item === "string" && item.length > 0, `Missing ${key}`);
  return item;
}
export function number(value: unknown, key = "id") {
  const n = field(value, key);
  requireThat(
    typeof n === "number" && Number.isSafeInteger(n) && n > 0,
    `Invalid ${key}`,
  );
  return n;
}
export function sha(value: string) {
  requireThat(/^[0-9a-f]{40}$/u.test(value), "Expected full commit SHA");
  return value;
}
export function versionOf(value: string) {
  requireThat(
    /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}(?:-rc\.(?:0|[1-9]\d{0,8}))?$/u.test(
      value,
    ),
    "Expected X.Y.Z or X.Y.Z-rc.N",
  );
  return value;
}
export function temp<T>(fn: (dir: string) => T) {
  const dir = mkdtempSync(join(tmpdir(), "pi-hand-release-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function digest(
  file: string,
  algorithm: "sha256" | "sha512" = "sha256",
) {
  const hash = createHash(algorithm).update(readFileSync(file));
  return algorithm === "sha256"
    ? hash.digest("hex")
    : `sha512-${hash.digest("base64")}`;
}
export function npmMetadata() {
  const raw: unknown = JSON.parse(
    run("curl", ["-fsS", "--max-time", "20", registry]),
  );
  requireThat(
    field(raw, "name") === "@kriswill/pi-hand" &&
      isRecord(field(raw, "versions")),
    "Invalid registry metadata",
  );
  return raw;
}
export function remote(ref: string) {
  const line = git("ls-remote", url + ".git", ref);
  if (!line) {
    return undefined;
  }
  const [id, name] = line.split("\t");
  requireThat(id && name === ref, "Ambiguous remote ref");
  return sha(id);
}
