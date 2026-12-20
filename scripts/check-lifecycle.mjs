// Run against a fresh npm --ignore-scripts install, not the checkout or lockfile.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

// Reviewed does NOT mean allowed to execute. This hook only warns about version ranges.
const reviewed = [
  {
    name: "protobufjs",
    version: "7.6.6",
    hook: "postinstall",
    command: "node scripts/postinstall",
    entry: "./scripts/postinstall",
    sha256: "5af8463b97ee8e309b4a2111f9479bacdf0c180de0ca0155527679b1fc6d9e6c",
  },
];

// Follow npm's physical layout, including scoped and nested copies, not arbitrary
// package.json files shipped as examples. A registry consumer should have no links.
function* packages(dir, scope = false) {
  if (!lstatSync(dir).isDirectory()) {
    throw Error(`Expected a directory: ${dir}`);
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const path = join(dir, entry.name);
    if (!entry.isDirectory()) {
      throw Error(`Unexpected dependency entry: ${path}`);
    }
    if (!scope && entry.name.startsWith("@")) {
      yield* packages(path, true);
      continue;
    }
    yield path;
    const nested = join(path, "node_modules");
    if (existsSync(nested)) {
      yield* packages(nested);
    }
  }
}

function decision(path, pkg, hook, command) {
  const candidates = reviewed.filter(
    (r) => r.name === pkg.name && r.hook === hook,
  );
  if (!candidates.length) {
    return "New";
  }
  const review = candidates.find(
    (r) => r.version === pkg.version && r.command === command,
  );
  if (!review) {
    return "Changed";
  }
  // Resolve the actual argument to node without importing or executing it.
  const resolver = createRequire(join(path, "package.json"));
  let file;
  try {
    file = resolver.resolve(review.entry);
  } catch {
    return "Changed";
  }
  const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
  return hash === review.sha256 ? "Reviewed" : "Changed";
}

const modules = resolve(process.argv[2] ?? ".", "node_modules");
const rows = [];
for (const path of packages(modules)) {
  const pkg = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  const scripts = pkg.scripts ?? {};
  // npm supplies an implicit install command for native addons.
  if (
    !scripts.install &&
    !scripts.preinstall &&
    pkg.gypfile !== false &&
    existsSync(join(path, "binding.gyp"))
  ) {
    scripts.install = "node-gyp rebuild";
  }
  for (const hook of ["preinstall", "install", "postinstall"]) {
    const command = scripts[hook];
    if (command) {
      rows.push([
        pkg.name,
        pkg.version,
        hook,
        decision(path, pkg, hook, command),
      ]);
    }
  }
}
const added = rows.filter((row) => row[3] === "New").length;
const changed = rows.filter((row) => row[3] === "Changed").length;
const unreviewed = added + changed;
// Never launch an unreviewed graph. A passing probe establishes only what
// the installed RPC self-test exercises, not every optional runtime feature.
const passed =
  !unreviewed &&
  spawnSync(
    process.execPath,
    [join(modules, "@kriswill/pi-hand/bin/pi-hand.mjs"), "--self-test"],
    { stdio: "inherit", env: { ...process.env, PI_OFFLINE: "1" } },
  ).status === 0;
const table = [
  ["Package", "Version", "Hook", "Decision"],
  ...rows.sort((a, b) =>
    String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0,
  ),
];
const report = [
  "Dependency lifecycle policy",
  ...table.map((row) =>
    row
      .map((value, i) =>
        String(value)
          .replaceAll(/[^a-zA-Z0-9@/._+-]/g, "?")
          .padEnd([28, 16, 16, 0][i]),
      )
      .join(" "),
  ),
  "",
  `New scripts                       ${added}`,
  `Changed scripts                   ${changed}`,
  `Unreviewed scripts                ${unreviewed}`,
  `Scripts required for operation    ${passed ? "0 (RPC self-test)" : "not verified"}`,
  "",
  passed ? "PASS" : "FAIL",
].join("\n");
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `\n\`\`\`text\n${report}\n\`\`\`\n`,
  );
}
if (!passed) {
  process.exitCode = 1;
}
