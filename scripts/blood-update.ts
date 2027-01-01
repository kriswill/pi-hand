// `blood update` inside the devenv shell. Nix owns the compiler, so an update
// rewrites the pin that devenv.nix reads and downloads no toolchain itself.
// As upstream: --check exits 0 when current, 1 for an update and 2 on error.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { field, isRecord, objectJSON } from "../src/values.ts";

const repo = "anomalyco/blood";
const usage = `usage: blood update [--check] [--offline]
Checks the latest release of github.com/${repo} and updates blood-toolchain.json,
the devenv's pin. With --check, changes nothing and exits 0 if current, 1 if an
update is available, or 2 on error.
`;

export type Get = (url: string) => Promise<string>;
interface Archive {
  host: string;
  sha256: string;
}
interface Pin {
  version: string;
  archives: Record<string, Archive>;
}

function versionParts(version: string) {
  if (!/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}$/.test(version)) {
    throw Error(`Expected an X.Y.Z version, not ${JSON.stringify(version)}`);
  }
  return version.split(".").map(Number);
}
export function newer(candidate: string, current: string) {
  const old = versionParts(current);
  for (const [i, part] of versionParts(candidate).entries()) {
    const other = old[i] ?? 0;
    if (part !== other) {
      return part > other;
    }
  }
  return false;
}
export function parsePin(text: string): Pin {
  const pin = objectJSON(text);
  const version = field(pin, "version");
  const listed = field(pin, "archives");
  if (typeof version !== "string" || !isRecord(listed)) {
    throw Error("blood-toolchain.json needs a version and archives");
  }
  versionParts(version);
  const archives: Record<string, Archive> = {};
  for (const system of Object.keys(listed)) {
    const host = field(field(listed, system), "host");
    const sha256 = field(field(listed, system), "sha256");
    if (typeof host !== "string" || typeof sha256 !== "string") {
      throw Error(`blood-toolchain.json: ${system} needs a host and sha256`);
    }
    archives[system] = { host, sha256 };
  }
  return { version, archives };
}
function checksums(text: string) {
  const sums = new Map<string, string>();
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const [, digest, name] = /^([0-9a-f]{64}) [ *](\S+)$/.exec(line) ?? [];
    if (!digest || !name || sums.has(name)) {
      throw Error("Malformed SHA256SUMS.txt");
    }
    sums.set(name, digest);
  }
  return sums;
}
function assetDigests(release: unknown) {
  const assets = field(release, "assets");
  const digests = new Map<unknown, unknown>();
  for (const asset of Array.isArray(assets) ? assets : []) {
    digests.set(field(asset, "name"), field(asset, "digest"));
  }
  return digests;
}
// Returns the new pin, or undefined when the pin is current. Every pinned
// platform must be in the release: a partial update would break the others.
export async function latest(pin: Pin, get: Get): Promise<Pin | undefined> {
  const release: unknown = JSON.parse(
    await get(`https://api.github.com/repos/${repo}/releases/latest`),
  );
  const tag = field(release, "tag_name");
  if (typeof tag !== "string" || !tag.startsWith("v")) {
    throw Error("The latest release has no version tag");
  }
  const version = tag.slice(1);
  if (!newer(version, pin.version)) {
    return undefined;
  }
  const digests = assetDigests(release);
  const sums = checksums(
    await get(
      `https://github.com/${repo}/releases/download/${tag}/SHA256SUMS.txt`,
    ),
  );
  const archives: Record<string, Archive> = {};
  for (const [system, { host }] of Object.entries(pin.archives)) {
    const extension = host.startsWith("windows") ? "zip" : "tar.gz";
    const name = `blood-${version}-${host}.${extension}`;
    const sha256 = sums.get(name);
    if (!sha256) {
      throw Error(`Blood ${version} has no ${name}; the pin is unchanged`);
    }
    if (digests.get(name) !== `sha256:${sha256}`) {
      throw Error(`GitHub and SHA256SUMS.txt disagree about ${name}`);
    }
    archives[system] = { host, sha256 };
  }
  return { version, archives };
}

async function download(url: string) {
  const response = await fetch(url, {
    headers: { "User-Agent": "blood-devenv-update" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw Error(`${url}: HTTP ${response.status}`);
  }
  return response.text();
}
export async function update(
  root: string,
  args: Array<string>,
  get: Get = download,
  say = (text: string) => void process.stdout.write(text),
) {
  if (args.includes("--help") || args.includes("-h")) {
    say(usage);
    return 0;
  }
  const unknown = args.find((x) => x !== "--check" && x !== "--offline");
  if (unknown !== undefined) {
    throw Error(`Unknown argument ${unknown}\n${usage.trimEnd()}`);
  }
  if (args.includes("--offline") || process.env.BLOOD_OFFLINE === "1") {
    throw Error("Cannot check for a release offline");
  }
  const file = join(root, "blood-toolchain.json");
  const pin = parsePin(readFileSync(file, "utf8"));
  const next = await latest(pin, get);
  if (!next) {
    say(`blood ${pin.version} is current\n`);
    return 0;
  }
  if (args.includes("--check")) {
    say(`blood ${next.version} is available (pinned: ${pin.version})\n`);
    return 1;
  }
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`);
  renameSync(temporary, file);
  say(`Pinned blood ${next.version} (was ${pin.version}) in blood-toolchain.json.
Leave and re-enter the devenv shell to use it, then run: devenv test
Upgrade notes: blood guide upgrading
`);
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await update(
      join(import.meta.dir, ".."),
      process.argv.slice(2),
    );
  } catch (error) {
    process.stderr.write(
      `blood update: ${error instanceof Error ? error.message : "failed"}\n`,
    );
    process.exitCode = 2;
  }
}
