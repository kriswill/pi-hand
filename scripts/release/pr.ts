import { readFileSync } from "node:fs";
import { gh, git, remote, requireThat, sha, url } from "./io.ts";
import type { Evidence } from "./state.ts";
import { decide } from "./state.ts";
export function openPr(e: Evidence, reviewed: string, body: string) {
  const name = `release/${e.version}`;
  requireThat(
    decide(e).action === "prepare" && !e.pr,
    "Existing release or PR. Reconcile first.",
  );
  requireThat(
    !git("status", "--porcelain") && git("branch", "--show-current") === name,
    "Use the clean release branch",
  );
  requireThat(
    sha(reviewed) === git("rev-parse", "HEAD") &&
      git("rev-parse", "HEAD^") === e.main,
    "Review the signed release commit against current main",
  );
  git("verify-commit", reviewed);
  const edits = git("diff", "--name-only", e.main, reviewed).split("\n");
  requireThat(
    edits.join(",") ===
      "docs/CHANGELOG.md,docs/EXTENSION.md,docs/RELEASE.md,docs/SPEC.md,package.json",
    "Review unexpected release paths",
  );
  requireThat(
    readFileSync("package.json", "utf8").includes(`"version": "${e.version}"`),
    "Version mismatch",
  );
  requireThat(
    readFileSync(body, "utf8").trim(),
    "Missing reviewed PR description",
  );
  const ref = `refs/heads/${name}`;
  const current = remote(ref);
  requireThat(!current || current === reviewed, "Conflicting release branch");
  if (!current) {
    git(
      "push",
      "--no-follow-tags",
      `--force-with-lease=${ref}:`,
      `${url}.git`,
      `${reviewed}:${ref}`,
    );
  }
  requireThat(
    remote(ref) === reviewed && remote("refs/heads/main") === e.main,
    "Branch or base changed",
  );
  return gh(
    "pr",
    "create",
    "--base",
    "main",
    "--head",
    name,
    "--title",
    `Prepare pi-hand ${e.version}`,
    "--body-file",
    body,
  );
}
