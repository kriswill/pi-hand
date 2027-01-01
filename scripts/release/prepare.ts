import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { field, objectJSON } from "../../src/values.ts";
import { git, requireThat, text, url, versionOf } from "./io.ts";
import type { Evidence } from "./state.ts";

const files = [
  "package.json",
  "docs/EXTENSION.md",
  "docs/SPEC.md",
  "docs/RELEASE.md",
  "docs/CHANGELOG.md",
];
export function changes(
  read: (path: string) => string,
  version: string,
  bullets: string,
) {
  versionOf(version);
  const current = versionOf(text(objectJSON(read("package.json")), "version"));
  requireThat(Bun.semver.order(version, current) > 0, "Version must advance");
  requireThat(
    bullets.trim().startsWith("- ") && !/^#/mu.test(bullets),
    "Provide reviewed changelog bullets, no heading",
  );
  const changes = new Map<string, string>();
  for (const path of files) {
    const old = read(path);
    const updated =
      path === "docs/CHANGELOG.md"
        ? changelog(old, version, bullets)
        : path === "package.json"
          ? old
              .replace(`"version": "${current}"`, `"version": "${version}"`)
              .replace(
                `/v${current}/media/demo.gif`,
                `/v${version}/media/demo.gif`,
              )
          : old.replaceAll(current, version);
    requireThat(updated !== old, `Version not found in ${path}`);
    changes.set(path, updated);
  }
  const pkg = objectJSON(changes.get("package.json") ?? "");
  requireThat(
    field(pkg.pi, "image") ===
      `https://raw.githubusercontent.com/kriswill/pi-hand/v${version}/media/demo.gif`,
    "Stale catalog image",
  );
  requireThat(
    pkg.version === version &&
      pkg.private === true &&
      pkg.name === "@kriswill/pi-hand",
    "Unexpected manifest",
  );
  return changes;
}
function changelog(old: string, version: string, bullets: string) {
  const header = "# pi-hand changelog\n\n";
  requireThat(
    old.startsWith(header) && !old.includes(`\n## ${version}\n`),
    "Unexpected changelog or duplicate version",
  );
  return `${header}## ${version}\n\n${bullets.trim()}\n\n${old.slice(header.length)}`;
}
export function prepare(e: Evidence, input: string, apply: boolean) {
  const branch = `release/${e.version}`;
  const base = (path: string) => git("show", `${e.main}:${path}`) + "\n";
  const edits = changes(base, e.version, readFileSync(input, "utf8"));
  if (!apply) {
    return { branch, paths: [...edits.keys()] };
  }
  requireThat(
    git("branch", "--show-current") === branch &&
      git("rev-parse", "HEAD") === e.main,
    `Use a fresh ${branch} worktree based on ${e.main}`,
  );
  requireThat(!git("diff", "--cached", "--name-only"), "Index must be clean");
  const dirty = git("status", "--porcelain").split("\n").filter(Boolean);
  requireThat(
    dirty.every((row) => row.startsWith(" M ") && edits.has(row.slice(3))),
    "Unexpected worktree changes",
  );
  for (const [path, next] of edits) {
    const old = readFileSync(path, "utf8");
    requireThat(
      old === base(path) || old === next,
      `Preserve unrelated edits: ${path}`,
    );
  }
  for (const [path, next] of edits) {
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, next, { flag: "wx", flush: true });
    renameSync(tmp, path);
  }
  git("diff", "--check");
  return {
    branch,
    paths: [...edits.keys()],
    next: "Review the diff, sign the commit and request independent review.",
  };
}
export function notes(
  version: string,
  previous: string,
  entry: string,
  channel = "latest",
) {
  versionOf(version);
  versionOf(previous);
  requireThat(
    Bun.semver.order(previous, version) < 0,
    "Unexpected previous version",
  );
  const section = entry
    .split(`\n## ${version}\n`)[1]
    ?.split("\n## ")[0]
    ?.trim();
  requireThat(section, "Missing release changelog section");
  // Who reads a release page has pi-hand already.
  const update =
    (channel === "next" ? "PI_HAND_UPDATE_CHANNEL=next " : "") +
    "pi-hand --update";
  return `${section}\n\n### Upgrade\n\nClose all sessions, then:\n\n\`\`\`sh\n${update}\npi-hand --self-test\n\`\`\`\n\n[Other ways to upgrade](${url}/blob/v${version}/docs/CLIENT.md#updates) · [Guide](${url}/blob/v${version}/README.md) · [Full comparison](${url}/compare/v${previous}...v${version})\n`;
}
