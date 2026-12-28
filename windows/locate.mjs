import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";

const name = "@earendil-works/pi-coding-agent";
const supportedVersion = /^1\.12\.\d+$/;
const json = (file) =>
  JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

export function installedPi(root) {
  if (!isAbsolute(root)) {
    throw Error("Expected an absolute Pi package root.");
  }
  const physical = realpathSync(root);
  const pkg = json(join(physical, "package.json"));
  if (
    pkg.name !== name ||
    !supportedVersion.test(pkg.version) ||
    pkg.bin?.pi !== "dist/bundle/cli.js"
  ) {
    throw Error(
      "The Windows ZIP requires Pi 1.12.x with the official npm package layout.",
    );
  }
  const cli = join(physical, pkg.bin.pi);
  if (!statSync(cli).isFile()) {
    throw Error("Missing Pi CLI.");
  }
  return { root: physical, cli, version: pkg.version };
}

// The official Windows installer switches releases through this pointer. Never
// silently run an old release (or another Pi on PATH) after a managed update.
export function resolvePi(source) {
  if (source.managed) {
    const dir = source.managed;
    if (!isAbsolute(dir)) {
      throw Error("Invalid managed Pi root.");
    }
    const marker = json(join(dir, "managed-install.json"));
    if (
      marker.kind !== "pi-managed-install" ||
      marker.schemaVersion !== 1 ||
      marker.layout !== "releases-v1"
    ) {
      throw Error("Unsupported managed Pi installation.");
    }
    const version = readFileSync(join(dir, "current-version"), "utf8").trim();
    if (!supportedVersion.test(version)) {
      throw Error("The Windows ZIP requires managed Pi 1.12.x.");
    }
    const pi = installedPi(
      join(dir, "releases", version, "node_modules", name),
    );
    if (pi.version !== version) {
      throw Error("Pi release and active version disagree.");
    }
    return pi;
  }
  return installedPi(source.root);
}

export function findLauncher(path) {
  for (const entry of path.split(delimiter)) {
    const dir = entry.replace(/^"(.*)"$/, "$1");
    if (!isAbsolute(dir)) {
      continue;
    }
    for (const file of ["pi.exe", "pi.cmd", "pi.ps1", "pi.bat"]) {
      const command = join(dir, file);
      if (existsSync(command)) {
        return command;
      }
    }
  }
  throw Error(
    "Pi not found on PATH. Supply --pi-root with the installed Pi package directory.",
  );
}

export function locate(command) {
  if (!isAbsolute(command)) {
    throw Error("Expected an absolute Pi launcher.");
  }
  const location = dirname(realpathSync(command));
  const managed = join(location, "..", "install");
  if (
    existsSync(join(location, "pi-launcher.js")) ||
    existsSync(join(managed, "managed-install.json"))
  ) {
    return { managed };
  }
  // npm global prefix and local node_modules/.bin shims.
  for (const root of [
    join(location, "node_modules", name),
    join(location, "..", name),
  ]) {
    if (existsSync(join(root, "package.json"))) {
      return { root };
    }
  }
  throw Error(
    "Unsupported Pi launcher. Supply --pi-root with the installed Pi package directory.",
  );
}
