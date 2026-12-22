import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { field, objectJSON, present } from "../../src/values.ts";
import {
  digest,
  git,
  list,
  number,
  pages,
  registry,
  requireThat,
  run,
  sha,
  text,
  url,
} from "./io.ts";
import { names } from "./state.ts";
import type { Evidence } from "./state.ts";

export function checkManifest(pkg: unknown, version: string) {
  requireThat(
    field(pkg, "name") === "@kriswill/pi-hand" &&
      field(pkg, "version") === version &&
      field(pkg, "license") === "MIT" &&
      field(pkg, "private") !== true,
    "Unexpected npm manifest",
  );
  requireThat(
    field(field(pkg, "repository"), "url") === `git+${url}.git` &&
      field(field(pkg, "pi"), "image") ===
        `https://raw.githubusercontent.com/kriswill/pi-hand/v${version}/media/demo.gif`,
    "Wrong source or catalog tag",
  );
  for (const key of ["scripts", "dependencies", "optionalDependencies"]) {
    requireThat(field(pkg, key) === undefined, `Unexpected npm ${key}`);
  }
}
export function verifyTag(e: Evidence) {
  const ref = `refs/tags/v${e.version}`;
  requireThat(
    e.tag === present(e.target) &&
      git("rev-parse", ref) === e.tagObject &&
      git("rev-parse", `${ref}^{commit}`) === e.target,
    "Local signed tag must match remote object and release commit.",
  );
  git("verify-tag", ref);
}
export function download(e: Evidence, name: string, dir: string) {
  const id = present(e.qualified);
  const rows = pages(`actions/runs/${id}/artifacts`, "artifacts").filter(
    (row) => field(row, "name") === name,
  );
  requireThat(
    rows.length === 1 && field(rows[0], "expired") === false,
    `Missing, duplicate or expired ${name}; never rebuild this SHA.`,
  );
  const artifact = present(rows[0]);
  const expected = text(artifact, "digest");
  requireThat(
    /^sha256:[a-f0-9]{64}$/u.test(expected),
    "Missing artifact archive digest",
  );
  // Verify the outer GitHub artifact independently of the inner tarball.
  const archive = join(dir, `artifact-${name}.zip`);
  const path = `repos/kriswill/pi-hand/actions/artifacts/${number(artifact)}/zip`;
  const out = Bun.spawnSync(["gh", "api", "--allow-escape-sequences", path], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
    env: { ...process.env, GH_HOST: "github.com", GH_PROMPT_DISABLED: "1" },
  });
  requireThat(out.exitCode === 0, "Artifact download failed");
  writeFileSync(archive, out.stdout, { flag: "wx" });
  requireThat(
    `sha256:${digest(archive)}` === expected,
    "Artifact archive digest mismatch",
  );
  extract(name, archive, dir);
  return { id: number(artifact), digest: expected };
}
function extract(name: string, archive: string, dir: string) {
  const files =
    name === "pi-hand-npm"
      ? ["pi-hand.tgz"]
      : ["pi-hand-windows.zip", "pi-hand-windows.zip.sha256"];
  for (const file of files) {
    const data = Bun.spawnSync(
      [
        "python3",
        "-I",
        "-c",
        `import sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    f=sys.argv[2]
    if z.namelist().count(f)!=1 or z.getinfo(f).file_size>64000000: sys.exit(1)
    sys.stdout.buffer.write(z.read(f))`,
        archive,
        file,
      ],
      {
        stdout: "pipe",
        stderr: "pipe",
        timeout: 30_000,
      },
    );
    requireThat(
      data.exitCode === 0 && data.stdout.length > 0,
      `Missing ${file}`,
    );
    writeFileSync(join(dir, file), data.stdout, { flag: "wx" });
  }
}
export function inspect(e: Evidence, dir: string) {
  const archive = download(e, "pi-hand-npm", dir);
  const file = join(dir, "pi-hand.tgz");
  checkManifest(
    objectJSON(run("tar", ["-xOzf", file, "package/package.json"])),
    e.version,
  );
  for (const name of ["LICENSE.md", "THIRD_PARTY_NOTICES.md"]) {
    requireThat(
      run("tar", ["-xOzf", file, `package/${name}`]) ===
        git("show", `${sha(present(e.target))}:${name}`),
      `Notice mismatch: ${name}`,
    );
  }
  return { archive, sha256: digest(file), integrity: digest(file, "sha512") };
}
export function provenance(payload: unknown, e: Evidence, integrity: string) {
  const subject = list(field(payload, "subject"));
  const hash = Buffer.from(integrity.slice(7), "base64").toString("hex");
  requireThat(
    subject.length === 1 &&
      field(subject[0], "name") ===
        `pkg:npm/%40kriswill/pi-hand@${e.version}` &&
      field(field(subject[0], "digest"), "sha512") === hash,
    "Provenance subject mismatch",
  );
  const def = field(field(payload, "predicate"), "buildDefinition");
  const workflow = field(field(def, "externalParameters"), "workflow");
  const ref = `refs/tags/v${e.version}`;
  requireThat(
    field(workflow, "repository") === url &&
      field(workflow, "ref") === ref &&
      field(workflow, "path") === ".github/workflows/release.yml",
    "Provenance workflow mismatch",
  );
  const target = present(e.target);
  requireThat(
    list(field(def, "resolvedDependencies")).some(
      (d) =>
        field(d, "uri") === `git+${url}@${ref}` &&
        field(field(d, "digest"), "gitCommit") === target,
    ),
    "Provenance source mismatch",
  );
}
export function verify(e: Evidence, dir: string) {
  verifyTag(e);
  const info = inspect(e, dir);
  requireThat(
    e.integrity === info.integrity,
    "Missing or mismatched registry integrity. Do not republish.",
  );
  run(
    "bash",
    ["scripts/verify-npm.sh", e.version, e.channel, info.integrity, "--once"],
    {},
    80_000,
  );
  const data = objectJSON(
    run("curl", [
      "-fsS",
      "--max-time",
      "20",
      `https://registry.npmjs.org/-/npm/v1/attestations/${registry.split("/").at(-1)}@${e.version}`,
    ]),
  );
  const slsa = list(data.attestations).find(
    (row) => field(row, "predicateType") === "https://slsa.dev/provenance/v1",
  );
  const payload = text(field(field(slsa, "bundle"), "dsseEnvelope"), "payload");
  provenance(
    objectJSON(Buffer.from(payload, "base64").toString()),
    e,
    info.integrity,
  );
  return info;
}
function source(e: Evidence, dir: string) {
  const target = sha(present(e.target));
  const checkout = join(dir, "checkout");
  git("worktree", "add", "--quiet", "--detach", checkout, target);
  try {
    run("bash", [
      "-c",
      'cd -- "$1" && bash scripts/package.sh --release-tag',
      "package",
      checkout,
    ]);
    for (const file of names(e.version).slice(0, 2)) {
      copyFileSync(join(checkout, "dist", file), join(dir, file));
    }
  } finally {
    git("worktree", "remove", checkout);
  }
}
export function compareAssets(
  actual: Record<string, string>,
  expected: Record<string, string>,
) {
  for (const [file, hash] of Object.entries(actual)) {
    requireThat(
      Object.hasOwn(expected, file) && expected[file] === hash,
      `Unexpected or changed asset: ${file}. Never overwrite.`,
    );
  }
  return Object.keys(expected).filter((name) => !Object.hasOwn(actual, name));
}
export function stage(e: Evidence, dir: string) {
  const verified = verify(e, dir);
  download(e, "pi-hand-windows", dir);
  source(e, dir);
  const npm = `pi-hand-${e.version}-npm.tgz`;
  copyFileSync(join(dir, "pi-hand.tgz"), join(dir, npm));
  writeFileSync(join(dir, `${npm}.sha256`), `${verified.sha256}  ${npm}\n`, {
    flag: "wx",
  });
  const hashes: Record<string, string> = {};
  for (const file of names(e.version)) {
    const hash = digest(join(dir, file));
    if (!file.endsWith(".sha256")) {
      requireThat(
        readFileSync(join(dir, `${file}.sha256`), "utf8").trimEnd() ===
          `${hash}  ${file}`,
        `Bad checksum: ${file}`,
      );
    }
    hashes[file] = `sha256:${hash}`;
  }
  const missing = compareAssets(e.assets ?? {}, hashes);
  return { verified, hashes, missing };
}
