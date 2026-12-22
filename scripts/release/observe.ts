import { verifyTag } from "./assets.ts";
import { field, objectJSON, present } from "../../src/values.ts";
import {
  api,
  clean,
  list,
  npmMetadata,
  number,
  pages,
  remote,
  repo,
  requireThat,
  run,
  sha,
  text,
  versionOf,
} from "./io.ts";
import type { Evidence, Job } from "./state.ts";
import { names } from "./state.ts";

function unique(rows: Array<unknown>, label: string) {
  requireThat(rows.length <= 1, `Multiple ${label}; reconcile manually.`);
  return rows[0];
}
export function variables() {
  const rows = pages("actions/variables", "variables");
  const get = (name: string) => {
    const row = rows.find((v) => field(v, "name") === name);
    return row ? text(row, "value") : undefined;
  };
  return {
    enabled: get("NPM_PUBLISH_ENABLED") === "true",
    gate: get("NPM_JS_TAG"),
    latest: get("NPM_LATEST_TAG"),
  };
}
function record(value: unknown): Job {
  return {
    id: number(value),
    state:
      field(value, "status") === "completed"
        ? text(value, "conclusion")
        : text(value, "status"),
  };
}
function runs(workflow: string, target: string, branch: string, event: string) {
  return pages(
    `actions/workflows/${workflow}.yml/runs?head_sha=${target}&branch=${branch}&event=${event}`,
    "workflow_runs",
  )
    .filter(
      (row) =>
        field(row, "head_sha") === target &&
        field(row, "event") === event &&
        field(row, "head_branch") === branch &&
        field(field(row, "head_repository"), "full_name") === repo,
    )
    .map(record)
    .sort((a, b) => b.id - a.id);
}
function jobs(id: number) {
  return pages(`actions/runs/${id}/jobs`, "jobs");
}
export function diagnosis(id: number) {
  return jobs(id).map((row) => ({
    name: clean(text(row, "name")),
    state: record(row).state,
    steps: list(field(row, "steps") ?? [])
      .filter((step) => field(step, "conclusion") === "failure")
      .map((step) => clean(text(step, "name"))),
  }));
}
function observeRuns(e: Evidence, target: string) {
  const qualified = run("bash", ["scripts/qualified-run.sh"], {
    GITHUB_REPOSITORY: repo,
    GITHUB_SHA: target,
  });
  if (qualified) {
    requireThat(/^\d+$/u.test(qualified), "Invalid qualification ID");
    e.qualified = number({ id: Number(qualified) });
  } else {
    e.ci = [
      ...runs("ci", target, "main", "push"),
      ...runs("ci", target, "main", "workflow_dispatch"),
    ].sort((a, b) => b.id - a.id)[0];
  }
  if (e.ci && ["queued", "in_progress", "waiting"].includes(e.ci.state)) {
    e.active = diagnosis(e.ci.id)
      .filter((j) => ["queued", "in_progress", "waiting"].includes(j.state))
      .map((j) => `${j.name}: ${j.state}`);
  }
  e.validation = runs("release", target, "main", "workflow_dispatch")[0];
  if (e.validation?.state === "success") {
    const check = jobs(e.validation.id).find(
      (row) => field(row, "name") === "validate",
    );
    requireThat(
      field(check, "conclusion") === "success",
      "Manual run skipped validation",
    );
  }
  const deployments = runs("release", target, `v${e.version}`, "push");
  requireThat(
    deployments.length <= 1,
    "Multiple tag deployments; inspect before continuing",
  );
  e.deployment = deployments[0];
  if (e.deployment) {
    const steps = jobs(e.deployment.id);
    const upload = steps.find((row) =>
      text(row, "name").startsWith(`Publish v${e.version} to npm`),
    );
    if (upload) {
      requireThat(
        text(upload, "name") === `Publish v${e.version} to npm (${e.channel})`,
        "Unexpected deployment channel",
      );
      e.publish = record(upload).state;
    }
    const verify = steps.find((row) => field(row, "name") === "verify");
    if (verify) {
      e.verify = record(verify).state;
    }
  }
}
export function pageFor(version: string) {
  return unique(
    pages("releases").filter((row) => field(row, "tag_name") === `v${version}`),
    "release pages",
  );
}
function pageInfo(e: Evidence) {
  const page = pageFor(e.version);
  if (!page) {
    return;
  }
  requireThat(
    typeof field(page, "draft") === "boolean",
    "Missing release visibility",
  );
  requireThat(
    field(page, "name") === e.version &&
      field(page, "prerelease") === e.version.includes("-"),
    "Unexpected release title or channel",
  );
  e.page = field(page, "draft") ? "draft" : "public";
  const rows = list(field(page, "assets"));
  const files = Object.fromEntries(
    rows.map((row) => [text(row, "name"), text(row, "digest")]),
  );
  const expected = names(e.version);
  requireThat(
    Object.keys(files).length === rows.length &&
      Object.keys(files).every((name) => expected.includes(name)),
    "Unexpected or duplicate asset",
  );
  e.assets = files;
  e.missing = expected.filter((name) => !(name in files));
  if (e.page === "public" && !e.version.includes("-")) {
    e.latest = field(api("releases/latest"), "tag_name") === `v${e.version}`;
  }
}
function releasePr(e: Evidence) {
  const pr = unique(
    pages(`pulls?head=kriswill:release/${e.version}&base=main&state=all`),
    "release PRs",
  );
  if (!pr) {
    return;
  }
  requireThat(
    field(field(field(pr, "head"), "repo"), "full_name") === repo,
    "Unexpected release branch owner",
  );
  e.pr = number(pr, "number");
  e.prHead = sha(text(field(pr, "head"), "sha"));
  e.prState = text(pr, "state");
  if (field(pr, "merged_at")) {
    e.target = sha(text(pr, "merge_commit_sha"));
    e.prState = "merged";
  }
}
export function versionAt(commit: string) {
  const encoded = text(
    api(`contents/package.json?ref=${sha(commit)}`),
    "content",
  );
  const pkg = objectJSON(Buffer.from(encoded, "base64").toString());
  requireThat(
    pkg.name === "@kriswill/pi-hand" && pkg.private === true,
    "Wrong project",
  );
  return versionOf(text(pkg, "version"));
}
export function observe(requested?: string) {
  const main = present(remote("refs/heads/main"));
  const current = versionAt(main);
  const version = versionOf(requested ?? current);
  const { gate, enabled, latest } = variables();
  const tag = `v${version}`;
  const channel = version.includes("-") && latest !== tag ? "next" : "latest";
  const e: Evidence = {
    main,
    current,
    version,
    channel,
    gate: gate === undefined || gate === tag ? gate : "other",
    enabled,
  };
  releasePr(e);
  e.tagObject = remote(`refs/tags/${tag}`);
  if (e.tagObject) {
    e.tag = remote(`refs/tags/${tag}^{}`) ?? e.tagObject;
  }
  const metadata = npmMetadata();
  const published = field(field(metadata, "versions"), version);
  if (published) {
    e.integrity = text(field(published, "dist"), "integrity");
  }
  const channelVersion = field(field(metadata, "dist-tags"), channel);
  if (channelVersion !== undefined) {
    e.channelVersion = versionOf(text(field(metadata, "dist-tags"), channel));
  }
  pageInfo(e);
  if (e.target) {
    requireThat(
      versionAt(e.target) === version,
      "Release merge version mismatch",
    );
    observeRuns(e, e.target);
    if (e.publish === "waiting") {
      verifyTag(e);
      e.signed = true;
    }
  }
  return e;
}
