// Read-only macOS input selection. Never use a status or a run conclusion as
// qualification, and never keep searching after selecting a qualified run.
import assert from "node:assert/strict";
import { appendFileSync } from "node:fs";
import { objectJSON, present } from "../src/values.ts";
import type { Json, JsonObject } from "../src/values.ts";

type Read = (path: string) => JsonObject;
const workflow = "workflows/ci.yml";
function record(value: Json | undefined) {
  assert(
    value && typeof value === "object" && !Array.isArray(value),
    "Missing object",
  );
  return value;
}
function id(value: Json | undefined) {
  assert(
    typeof value === "number" && Number.isSafeInteger(value) && value > 0,
    "Invalid ID",
  );
  return value;
}
function time(value: Json | undefined) {
  assert(
    typeof value === "string" && Number.isFinite(Date.parse(value)),
    "Invalid timestamp",
  );
  return Date.parse(value);
}
function page(data: JsonObject, key: string) {
  const rows = data[key];
  assert(Array.isArray(rows), `Missing ${key}`);
  if (key !== "workflow_runs") {
    assert.equal(rows.length, data.total_count, `Incomplete ${key} evidence`);
  }
  return rows.map(record);
}
function candidates(read: Read, run: string, sha: string) {
  if (run === "" && sha === "") {
    return page(
      read(`${workflow}/runs?branch=main&per_page=20`),
      "workflow_runs",
    ).sort((a, b) => id(b.run_number) - id(a.run_number));
  }
  assert.match(run, /^[1-9]\d{0,15}$/, "Provide both CI run ID and SHA");
  assert.match(sha, /^[a-f0-9]{40}$/, "Provide a full lowercase CI SHA");
  const exact = read(`runs/${run}`);
  assert.equal(String(id(exact.id)), run, "Wrong CI run");
  assert.equal(exact.head_sha, sha, "Wrong CI SHA");
  return [exact];
}

function evidence(read: Read, run: number, sha: string) {
  const jobs = page(read(`runs/${run}/jobs?filter=all&per_page=100`), "jobs");
  const successes = (name: string) =>
    jobs
      .filter((job) => job.name === name && job.conclusion === "success")
      .sort((a, b) => id(a.run_attempt) - id(b.run_attempt));
  // Each attempt has exactly one job of each of these names at most.
  for (const name of ["build", "qualified"]) {
    const attempts = jobs
      .filter((job) => job.name === name)
      .map((job) => id(job.run_attempt));
    assert.equal(
      new Set(attempts).size,
      attempts.length,
      `Ambiguous ${name} jobs`,
    );
  }
  const qualified = successes("qualified")[0];
  if (!qualified) {
    return undefined;
  }
  // A retry of failed tests may qualify a build from an earlier attempt.
  // The producer refuses a rebuild after qualification, even on a full retry.
  const build = present(successes("build").at(-1));
  for (const job of [build, qualified]) {
    assert.equal(job.run_id, run, "Wrong job run");
    assert.equal(job.head_sha, sha, "Wrong job SHA");
    assert.equal(job.status, "completed", "Unfinished job");
  }
  assert(
    id(build.run_attempt) <= id(qualified.run_attempt),
    "Build after qualification",
  );
  const start = time(build.started_at);
  const end = time(build.completed_at);
  assert(end <= time(qualified.started_at), "Unqualified build window");
  return { start, end, build: id(build.id), qualified: id(qualified.id) };
}

function archives(
  read: Read,
  run: number,
  sha: string,
  repo: number,
  window: { start: number; end: number },
) {
  const rows = page(read(`runs/${run}/artifacts?per_page=100`), "artifacts");
  function archive(name: string) {
    const matches = rows.filter((row) => row.name === name);
    assert.equal(matches.length, 1, `Expected exactly one ${name}`);
    const item = present(matches[0]);
    const origin = record(item.workflow_run);
    assert.equal(origin.id, run, `Wrong ${name} run`);
    assert.equal(origin.repository_id, repo, `Wrong ${name} repository`);
    assert.equal(origin.head_repository_id, repo, `Forked ${name}`);
    assert.equal(origin.head_branch, "main", `Wrong ${name} branch`);
    assert.equal(origin.head_sha, sha, `Wrong ${name} SHA`);
    const created = time(item.created_at);
    assert(
      created >= window.start && created <= window.end,
      `${name} outside qualified build`,
    );
    assert(
      item.expired === false && time(item.expires_at) > Date.now(),
      `Expired ${name}`,
    );
    assert(
      typeof item.digest === "string" &&
        /^sha256:[a-f0-9]{64}$/.test(item.digest),
      `Missing or invalid ${name} digest`,
    );
    return { id: id(item.id), identity: `${id(item.id)}:${item.digest}` };
  }
  const pkg = archive("pi-hand-npm");
  const policy = archive("consumer-policy");
  assert.notEqual(pkg.id, policy.id, "Reused artifact ID");
  return { package: pkg.identity, policy: policy.identity };
}

export function select(
  read: Read,
  repository: string,
  run = "",
  expected = "",
  report: (line: string) => void = () => {},
) {
  const ci = read(workflow);
  assert.equal(ci.path, `.github/${workflow}`);
  for (const row of candidates(read, run, expected)) {
    if (row.event !== "push" && row.event !== "workflow_dispatch") {
      continue;
    }
    const repo = record(row.repository);
    const head = record(row.head_repository);
    assert.equal(row.workflow_id, id(ci.id), "Wrong workflow");
    assert.equal(row.path, ci.path, "Wrong workflow path");
    assert.equal(row.head_branch, "main", "Wrong branch");
    assert.equal(repo.full_name, repository, "Wrong repository");
    assert.equal(head.full_name, repository, "Wrong source repository");
    assert.equal(head.id, id(repo.id), "Wrong source repository ID");
    const number = id(row.id);
    const sha = row.head_sha;
    assert(
      typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha),
      "Invalid SHA",
    );
    const proof = evidence(read, number, sha);
    if (!proof) {
      continue;
    }
    const source = `CI run ${number}, SHA ${sha}, build job ${proof.build}, qualified job ${proof.qualified}`;
    report(source);
    return {
      source,
      ...archives(read, number, sha, id(repo.id), proof),
    };
  }
  throw Error(
    "No qualified main run in selection; specify exact CI run ID and SHA",
  );
}

if (import.meta.main) {
  const env = process.env;
  const repository = present(env.GITHUB_REPOSITORY);
  const summary = (line: string) =>
    appendFileSync(present(env.GITHUB_STEP_SUMMARY), `${line}\n`);
  const read: Read = (path) => {
    const result = Bun.spawnSync(
      ["gh", "api", `repos/${repository}/actions/${path}`],
      { stderr: "inherit" },
    );
    assert.equal(result.exitCode, 0, `GitHub API failed: ${path}`);
    return objectJSON(result.stdout.toString());
  };
  const selected = select(read, repository, env.CI_RUN, env.CI_SHA, summary);
  for (const [key, value] of Object.entries(selected)) {
    appendFileSync(present(env.GITHUB_OUTPUT), `${key}=${value}\n`);
    if (key !== "source") {
      summary(`- ${key}: ${value}`);
    }
  }
}
