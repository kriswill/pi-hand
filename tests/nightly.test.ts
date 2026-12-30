import { test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { select } from "../scripts/nightly.ts";
import type { JsonObject } from "../src/values.ts";

const repo = { id: 7, full_name: "owner/project" };
const ci = { id: 8, path: ".github/workflows/ci.yml" };
const sha = "a".repeat(40);
const run = {
  id: 42,
  run_number: 12,
  workflow_id: ci.id,
  path: ci.path,
  head_branch: "main",
  head_sha: sha,
  repository: repo,
  head_repository: repo,
  event: "push",
  conclusion: "failure",
};
const build = {
  id: 101,
  name: "build",
  run_id: 42,
  run_attempt: 1,
  head_sha: sha,
  status: "completed",
  conclusion: "success",
  started_at: "2026-04-01T00:00:00Z",
  completed_at: "2026-04-01T00:01:00Z",
};
const proof = {
  ...build,
  id: 102,
  name: "qualified",
  run_attempt: 2,
  started_at: "2026-04-01T00:02:00Z",
  completed_at: "2026-04-01T00:03:00Z",
};
const pkg = {
  id: 201,
  name: "pi-hand-npm",
  digest: `sha256:${"b".repeat(64)}`,
  expired: false,
  expires_at: "2099-01-01T00:00:00Z",
  created_at: "2026-04-01T00:00:20Z",
  workflow_run: {
    id: 42,
    repository_id: 7,
    head_repository_id: 7,
    head_branch: "main",
    head_sha: sha,
  },
};
const policy = {
  ...pkg,
  id: 202,
  name: "consumer-policy",
  digest: `sha256:${"c".repeat(64)}`,
};
const expected = {
  source: `CI run 42, SHA ${sha}, build job 101, qualified job 102`,
  package: `201:${pkg.digest}`,
  policy: `202:${policy.digest}`,
};

function fixture() {
  const duplicate = {
    ...run,
    id: 43,
    run_number: 13,
    conclusion: "success",
    event: "workflow_dispatch",
  };
  const skipped = { ...proof, run_attempt: 3, conclusion: "skipped" };
  const jobs: Array<JsonObject> = [skipped, proof, build];
  const artifacts: Array<JsonObject> = [pkg, policy];
  const paths = new Map<string, JsonObject>([
    ["workflows/ci.yml", ci],
    [
      "workflows/ci.yml/runs?branch=main&per_page=20",
      {
        workflow_runs: [
          run,
          duplicate,
          { ...run, id: 44, run_number: 14, event: "pull_request" },
        ],
      },
    ],
    ["runs/42", run],
    [
      "runs/43/jobs?filter=all&per_page=100",
      { jobs: [{ ...skipped, run_id: 43 }], total_count: 1 },
    ],
    [
      "runs/42/jobs?filter=all&per_page=100",
      { jobs, total_count: jobs.length },
    ],
    [
      "runs/42/artifacts?per_page=100",
      { artifacts, total_count: artifacts.length },
    ],
  ]);
  const calls: Array<string> = [];
  function read(path: string) {
    calls.push(path);
    const response = paths.get(path);
    assert(response, `Unexpected API request: ${path}`);
    return response;
  }
  return { read, calls, paths, jobs, artifacts };
}

test("newer duplicate skip and PR do not hide earlier-attempt qualification", () => {
  const { read, calls } = fixture();
  assert.deepEqual(select(read, repo.full_name), expected);
  assert.deepEqual(calls, [
    "workflows/ci.yml",
    "workflows/ci.yml/runs?branch=main&per_page=20",
    "runs/43/jobs?filter=all&per_page=100",
    "runs/42/jobs?filter=all&per_page=100",
    "runs/42/artifacts?per_page=100",
  ]);
});
test("exact main dispatch uses only the supplied run and SHA", () => {
  const { read, paths } = fixture();
  paths.set("runs/42", { ...run, event: "workflow_dispatch" });
  assert.deepEqual(select(read, repo.full_name, "42", sha), expected);
  for (const [number, hash] of [
    ["42", ""],
    ["", sha],
    ["42/../43", sha],
    ["42", sha.slice(1)],
    ["42", "c".repeat(40)],
  ]) {
    assert.throws(() => select(read, repo.full_name, number, hash));
  }
});
for (const change of [
  { event: "pull_request" },
  { event: "workflow_run" },
  { id: 43 },
  { head_branch: "topic" },
  { path: ".github/workflows/other.yml" },
  { workflow_id: 9 },
  { repository: { ...repo, full_name: "other/project" } },
  { head_repository: { ...repo, id: 9 } },
  { head_repository: { ...repo, full_name: "fork/project" } },
]) {
  test(`reject exact untrusted run ${JSON.stringify(change)}`, () => {
    const { read, paths } = fixture();
    paths.set("runs/42", { ...run, ...change });
    assert.throws(() => select(read, repo.full_name, "42", sha));
  });
}
test("a green run, status, skipped job or wrong job is not evidence", () => {
  const { read, paths, jobs } = fixture();
  paths.set("runs/42", { ...run, conclusion: "success", status: "completed" });
  for (const change of [
    { conclusion: "skipped" },
    { conclusion: "failure" },
    { name: "terminal" },
    { head_sha: "other" },
    { run_id: 99 },
    { status: "queued" },
  ]) {
    jobs[1] = { ...proof, ...change };
    assert.throws(() => select(read, repo.full_name, "42", sha));
  }
});
test("truncated, ambiguous or missing evidence fails closed", () => {
  const { read, jobs, artifacts, paths } = fixture();
  jobs[0] = proof;
  assert.throws(() => select(read, repo.full_name), /Ambiguous/);
  jobs.pop();
  assert.throws(() => select(read, repo.full_name), /Incomplete jobs/);
  jobs.push(build);
  jobs[0] = { ...build, run_attempt: 4 };
  assert.throws(() => select(read, repo.full_name), /after qualification/);
  jobs[0] = { ...build, run_attempt: 4, conclusion: "failure" };
  artifacts.pop();
  assert.throws(() => select(read, repo.full_name), /Incomplete artifacts/);
  paths.delete("runs/42/artifacts?per_page=100");
  assert.throws(() => select(read, repo.full_name), /Unexpected API/);
});
for (const change of [
  { name: "other" },
  { id: 201 },
  { expired: true },
  { expires_at: "2020-01-01T00:00:00Z" },
  { created_at: "2026-04-01T00:01:01Z" },
  { digest: null },
  { digest: "sha256:bad" },
  ...[
    { id: 1 },
    { head_sha: "other" },
    { head_branch: "other" },
    { head_repository_id: 99 },
    { repository_id: 99 },
  ].map((fields) => ({ workflow_run: { ...pkg.workflow_run, ...fields } })),
]) {
  test(`reject invalid policy ${JSON.stringify(change)}`, () => {
    const { read, artifacts } = fixture();
    artifacts[1] = { ...policy, ...change };
    assert.throws(() => select(read, repo.full_name));
  });
}
test("duplicate package on newest qualified run never falls back to older bytes", () => {
  const { read, paths, calls } = fixture();
  paths.set("workflows/ci.yml/runs?branch=main&per_page=20", {
    workflow_runs: [run, { ...run, id: 41, run_number: 11 }],
  });
  paths.set("runs/42/artifacts?per_page=100", {
    artifacts: [pkg, policy, pkg],
    total_count: 3,
  });
  assert.throws(() => select(read, repo.full_name), /exactly one pi-hand-npm/);
  assert(!calls.some((path) => path.includes("runs/41")));
});

test("first attempt needs its own successful build", () => {
  const { read, jobs } = fixture();
  jobs[1] = { ...proof, run_attempt: 1 };
  assert.deepEqual(select(read, repo.full_name, "42", sha), expected);
  jobs[2] = { ...build, conclusion: "failure" };
  assert.throws(() => select(read, repo.full_name, "42", sha));
});

test("selector CLI passes only checked identities to the checkout-free job", () => {
  const dir = mkdtempSync(join(tmpdir(), "nightly-"));
  try {
    const { paths } = fixture();
    // Only this executable is on PATH. No host gh, credentials or network.
    const shell = Bun.which("bash");
    assert(shell);
    const responses = Array.from(
      paths,
      ([path, body]) =>
        `'api repos/owner/project/actions/${path}') printf '%s' '${JSON.stringify(body)}' ;;`,
    );
    writeFileSync(
      join(dir, "gh"),
      `#!${shell}\ncase "$*" in\n${responses.join("\n")}\n*) exit 1 ;;\nesac\n`,
      { mode: 0o700 },
    );
    const output = join(dir, "output");
    const summary = join(dir, "summary");
    const result = Bun.spawnSync(
      [
        process.execPath,
        "--no-install",
        "--no-env-file",
        join(import.meta.dir, "../scripts/nightly.ts"),
      ],
      {
        cwd: dir,
        env: {
          PATH: dir,
          HOME: dir,
          PI_OFFLINE: "1",
          npm_config_offline: "true",
          GITHUB_REPOSITORY: repo.full_name,
          GITHUB_OUTPUT: output,
          GITHUB_STEP_SUMMARY: summary,
        },
      },
    );
    assert.equal(result.exitCode, 0, result.stderr.toString());
    assert.equal(
      readFileSync(output, "utf8"),
      `source=${expected.source}\npackage=${expected.package}\npolicy=${expected.policy}\n`,
    );
    const report = readFileSync(summary, "utf8");
    for (const identity of Object.values(expected)) {
      assert(report.includes(identity));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unrelated retry keeps the qualified build; later producer evidence stops selection", () => {
  const { read, jobs } = fixture();
  jobs[1] = { ...proof, run_attempt: 1 };
  jobs[0] = { ...build, id: 103, name: "terminal", run_attempt: 2 };
  assert.deepEqual(select(read, repo.full_name), expected);
  // Neither a repeated ID under a conflicting attempt nor a new build is safe.
  for (const producer of [
    build,
    {
      ...build,
      id: 104,
      started_at: "2026-04-01T00:04:00Z",
      completed_at: "2026-04-01T00:05:00Z",
    },
  ]) {
    jobs[0] = { ...producer, run_attempt: 2 };
    assert.throws(
      () => select(read, repo.full_name),
      /Build after qualification/,
    );
  }
});

test("the source archive includes the nightly test, its selector and all test assets", () => {
  const inputs = Bun.spawnSync(
    [
      process.execPath,
      "--no-install",
      "--no-env-file",
      "scripts/runtime.mjs",
      "archive",
    ],
    { cwd: join(import.meta.dir, "..") },
  );
  assert.equal(inputs.exitCode, 0, inputs.stderr.toString());
  const patterns = inputs.stdout.toString().trim().split("\n");
  const assets = Array.from(
    new Bun.Glob("tests/assets/**").scanSync(join(import.meta.dir, "..")),
  );
  assert(assets.length > 0);
  for (const file of [
    "tests/nightly.test.ts",
    "scripts/nightly.ts",
    ...assets,
  ]) {
    assert(
      patterns.some((pattern) => new Bun.Glob(pattern).match(file)),
      `Missing ${file}`,
    );
  }
});
