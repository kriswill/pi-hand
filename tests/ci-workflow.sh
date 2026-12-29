#!/usr/bin/env bash
# Offline contracts for main qualification. No workflow commands contact GitHub.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export FIXTURE="$work"
bun - <<'JS'
  import assert from "node:assert/strict";
  const read = async path => Bun.YAML.parse(await Bun.file(path).text());
  const {jobs} = await read(".github/workflows/ci.yml");
  const setup = await read(".github/actions/linux-setup/action.yml");
  const steps = job => jobs[job].steps;
  const artifacts = (job, action) => steps(job).filter(s => s.uses?.startsWith(`actions/${action}-artifact@`)).map(s => s.with.name);
  assert.equal(jobs.linux.if, "github.event_name == 'pull_request'");
  const mandatory = step => step.if === undefined && !step["continue-on-error"];
  assert(mandatory(steps("linux").at(-1)));
  assert.equal(steps("linux").at(-1).run,"bun run ci:pr");
  assert.equal(jobs.suites.if, jobs.linux.if);
  assert(!jobs.suites["continue-on-error"]);
  assert.deepEqual(jobs.suites.strategy,{"fail-fast":false,matrix:{suite:["terminal","development"]}});
  // Never skipped, no extra rights, the pinned checkout of the build.
  assert.deepEqual([jobs.suites.needs,jobs.suites.permissions,jobs.suites["timeout-minutes"]],[undefined,undefined,15]);
  assert.deepEqual(steps("suites").slice(0,-1),[steps("build")[0],{uses:"./.github/actions/linux-setup",with:{tool:"tmux"}}]);
  assert(steps("suites").every(mandatory));
  assert.equal(steps("suites").at(-1).run,"bash scripts/ci.sh ${{ matrix.suite }}");
  assert(!jobs.consumer["continue-on-error"]);
  assert(!jobs.qualified["continue-on-error"]);
  const distribution = ["installed", "packages"];
  assert.equal(jobs.consumer.if, undefined);
  for (const id of ["qualification","build","qualified"]) {
    assert.equal(jobs[id].permissions.actions, "read");
    assert.equal(jobs[id].permissions.statuses, id === "qualified" ? "write" : "read");
  }
  assert.deepEqual(jobs.qualified.needs.slice().sort(), ["build","consumer","development","installed","packages","qualification","terminal"]);
  assert.equal(jobs.qualified.if, "github.ref == 'refs/heads/main' && needs.qualification.outputs.build == 'true'");
  assert.equal(jobs.qualification.if, "github.event_name != 'pull_request' && github.ref == 'refs/heads/main'");
  for (const id of ["build","terminal","development",...distribution]) {
    const job = jobs[id];
    const built = distribution.includes(id);
    assert.equal(job.needs, built ? "build" : "qualification");
    assert.equal(job.if, built ? undefined : "needs.qualification.outputs.build == 'true'");
    assert(!job["continue-on-error"]);
    const tasks = steps(id).filter(s => s.run?.startsWith("bash scripts/ci.sh task "));
    assert(tasks.every(s => s.name && mandatory(s)));
    const plan = Bun.spawnSync(["bash","scripts/ci.sh","list",id]);
    assert.equal(plan.exitCode,0);
    assert.deepEqual(tasks.map(s=>s.run),plan.stdout.toString().trim().split("\n").map(t=>`bash scripts/ci.sh task ${t}`));
    const setup = steps(id).slice(0,steps(id).indexOf(tasks[0]));
    const stock = setup.filter(s=>s.run === "bash scripts/ci.sh stock");
    assert.equal(stock.length, ["build","installed"].includes(id) ? 0 : 1);
    assert(stock.every(mandatory));
    if (built) {
      assert(setup.some(s=>s.uses === "./.github/actions/linux-setup" && s.with?.tool === "tmux" && mandatory(s)));
      const downloads = setup.filter(s=>s.uses?.startsWith("actions/download-artifact@"));
      const expected = [{name:"pi-hand-npm", path:"dist/npm"}];
      if (id === "packages") expected.push({name:"pi-hand-windows",path:"dist"});
      assert.deepEqual(downloads.map(s=>s.with),expected);
      assert(downloads.every(mandatory));
      assert.equal(artifacts(id,"upload").length,0);
    }
  }
  assert.deepEqual(artifacts("build","upload"),["pi-hand-npm","consumer-policy","pi-hand-windows"]);
  const all = Bun.spawnSync(["bash","scripts/ci.sh","list","distribution"]);
  assert.equal(all.exitCode,0);
  assert.deepEqual(all.stdout.toString().trim().split("\n"),["login","update","settings","package","windows"]);
  assert.equal(jobs.consumer.needs,"build");
  assert.deepEqual(jobs.consumer.strategy,{"fail-fast":false,matrix:{os:["ubuntu-latest","windows-latest"]}});
  assert.equal(jobs.consumer["runs-on"],"${{ matrix.os }}");
  assert.deepEqual(artifacts("consumer","download"),artifacts("build","upload"));
  assert(!steps("consumer").some(s => /checkout|setup-bun/.test(s.uses)));
  const nightly = await read(".github/workflows/nightly.yml");
  assert.deepEqual(Object.keys(nightly.on).sort(), ["schedule","workflow_dispatch"]);
  assert.deepEqual(nightly.on.schedule, [{cron:"23 4 * * *"}]);
  assert.deepEqual(Object.keys(nightly.on.workflow_dispatch.inputs).sort(),["ci_run","ci_sha"]);
  assert.deepEqual(nightly.permissions,{});
  assert.deepEqual(Object.keys(nightly.jobs).sort(),["development","macos","select"]);
  const {development,select,macos} = nightly.jobs;
  assert.deepEqual(development.permissions,{contents:"read"});
  assert.deepEqual(select.permissions,{contents:"read",actions:"read"});
  assert.deepEqual(macos.permissions,{actions:"read"});
  for (const job of Object.values(nightly.jobs)) {
    assert(mandatory(job));
    assert(job.steps.slice(0,-1).every(mandatory));
    assert(job.steps.at(-1).run.includes("GITHUB_STEP_SUMMARY"));
    for (const step of job.steps) {
      if (step.uses && step.uses !== "./.github/actions/linux-setup") {
        assert.match(step.uses,/^(actions\/(checkout|setup-node)|oven-sh\/setup-bun)@[0-9a-f]{40}$/);
      }
    }
  }
  for (const [key,job] of Object.entries({development,select})) {
    assert.equal(job.needs,undefined);
    assert.equal(job["runs-on"],"ubuntu-latest");
    assert.equal(job.steps[1].uses,steps("build")[0].uses);
    assert.deepEqual(job.steps[1].with,{ref:"${{ github.sha }}","persist-credentials":false});
    await Bun.write(`${process.env.FIXTURE}/${key}`,job.steps[0].run);
  }
  assert.equal(development.steps[2].uses,"./.github/actions/linux-setup");
  assert.equal(development.steps[2].with.tool,"tmux");
  assert.deepEqual(development.steps.slice(3,-1).map(s=>s.run),["bash scripts/ci.sh stock","bash scripts/ci.sh task reload"]);
  assert.equal(select.steps[3].id,"pick");
  assert.equal(select.steps[2].uses,setup.runs.steps[1].uses);
  assert.deepEqual(select.steps[2].with,setup.runs.steps[1].with);
  assert.equal(select.steps[3].run,"bun --no-install --no-env-file scripts/nightly.ts");
  assert.equal(select.steps[3].env.CI_RUN,"${{ inputs.ci_run }}");
  assert.equal(select.steps[3].env.CI_SHA,"${{ inputs.ci_sha }}");
  for (const [key,variable] of Object.entries({source:"SOURCE",package:"PACKAGE_ARCHIVE",policy:"POLICY_ARCHIVE"})) {
    assert.equal(select.outputs[key],"${{ steps.pick.outputs."+key+" }}");
    assert.equal(macos.env[variable],"${{ needs.select.outputs."+key+" }}");
  }
  assert.equal(macos.needs,"select");
  assert.equal(macos["runs-on"],"macos-latest");
  assert.deepEqual(macos.steps.map(s=>s.uses).filter(Boolean),[steps("consumer")[0].uses]);
  assert.deepEqual(macos.steps[0].with,{"node-version":24,"package-manager-cache":false});
  assert.equal(macos.steps[1].shell,"bash");
  assert.deepEqual(macos.steps.slice(2,-1).map(s=>s.run),["npm install --ignore-scripts --no-audit --no-fund ./pi-hand.tgz","node check-lifecycle.mjs"]);
  assert.deepEqual(steps("consumer").slice(3,5),macos.steps.slice(2,-1));
  assert(steps("consumer").slice(0,5).every(mandatory));
  assert.equal(steps("consumer").length,7);
  assert(steps("consumer").slice(5).every(s=>s.if==="runner.os == 'Windows'" && !s["continue-on-error"]));
  assert.match(steps("consumer")[6].run,/install\.ps1[\s\S]*pi-hand\.ps1.*--self-test/);
  await Bun.write(`${process.env.FIXTURE}/fetch`,macos.steps[1].run);
  const retry = steps("build").find(s=>s.if==="github.run_attempt > 1");
  const finish = steps("qualified").at(-2);
  assert.equal(finish.if, "github.run_attempt > 1");
  for (const [file,step] of Object.entries({lookup:steps("qualification").find(s=>s.id==="lookup"),retry,finish,tool:setup.runs.steps.find(s=>s.env?.TOOL)})) {
    await Bun.write(process.env.FIXTURE+"/"+file, step.run);
  }
JS
# Exercise the local dispatcher in isolation. Stop at the npm boundary rather
# than installing Pi; installed must not reach it, packages must reach it.
mkdir "$work/scripts" "$work/tests" "$work/bin"
cp scripts/ci.sh "$work/scripts/"
cp package.json "$work/"
cd "$work"
printf 'echo login\n' > tests/installed-login.sh
printf 'echo update\n' > tests/installed-update.sh
printf '#!/bin/sh\nexit 85\n' > bin/npm
printf '#!/bin/sh\n[ "$1" = tests/packaged-settings.ts ] || exit 86\n' > bin/bun
chmod +x bin/*
original_path=$PATH
(
  unset PI_HAND_TEST_BIN
  export PATH="$work/bin:$PATH"
  result=$(bash scripts/ci.sh installed)
  [[ $result == $'==> login\nlogin\n==> update\nupdate\n==> settings' ]]
  status=0
  bash scripts/ci.sh packages || status=$?
  [[ $status == 85 ]]
  if bash scripts/ci.sh task package >missing 2>&1; then exit 1; fi
  grep -q PI_HAND_TEST_BIN missing
)
printf '%s\n' 'echo "$PRIOR"; exit "$RESULT"' > scripts/qualified-run.sh
export GITHUB_OUTPUT=$work/output GITHUB_STEP_SUMMARY=$work/summary RESULT=0 PRIOR=''
bash -e lookup
grep -qx 'build=true' output
bash -e retry
: > output
PRIOR=42 bash -e lookup
[[ ! -s output ]]
if PRIOR=42 bash -e retry >/dev/null; then exit 1; fi
export GITHUB_RUN_ID=42
bash -e finish
PRIOR=42 bash -e finish
if PRIOR=43 bash -e finish >/dev/null; then exit 1; fi
for step in lookup retry finish; do
  if RESULT=1 bash -e "$step"; then exit 1; fi
done
printf '#!/bin/sh\necho "$*" >> "$FIXTURE/calls"\n' > sudo
chmod +x sudo
shell=$(command -v bash)
PATH=$work TOOL=zip "$shell" -e tool
[[ $(wc -l <calls) == 2 ]]
ln -s "$shell" zip
PATH=$work TOOL=zip "$shell" -e tool
[[ $(wc -l <calls) == 2 ]]
echo 'CI graph, shared tasks, retry protection and conditional host dependencies passed.'

# Run the workflow guards and actual SHA-256 checks, never a live download.
export GITHUB_SHA=fixture GITHUB_REPOSITORY=owner/project
for guard in development select; do
  GITHUB_REF=refs/heads/main bash -e "$guard"
  for ref in refs/tags/main refs/heads/topic refs/heads/Main; do
    if GITHUB_REF=$ref bash -e "$guard"; then exit 1; fi
  done
done
cat >bin/gh <<'MOCK'
#!/usr/bin/env bash
case "$*" in
  'api repos/owner/project/actions/artifacts/201/zip') printf 'pi-hand.tgz' ;;
  'api repos/owner/project/actions/artifacts/202/zip') printf 'check-lifecycle.mjs' ;;
  *) exit 1 ;;
esac
MOCK
cat >bin/unzip <<'MOCK'
#!/usr/bin/env bash
case $1 in
  -Z1) cat "$2"; if [[ ${EXTRA_MEMBER:-} == 1 ]]; then printf "\nextra.txt\n"; fi ;;
  -p) echo "read $3" >> extracted; cat "$2" ;;
  *) exit 1 ;;
esac
MOCK
chmod +x bin/gh bin/unzip
export PATH="$work/bin:$original_path"
digest() { printf '%s' "$1" | shasum -a 256 | cut -d' ' -f1; }
export PACKAGE_ARCHIVE POLICY_ARCHIVE
PACKAGE_ARCHIVE=201:sha256:$(digest pi-hand.tgz)
POLICY_ARCHIVE=202:sha256:$(digest check-lifecycle.mjs)
bash -e fetch
[[ $(cat extracted) == $'read pi-hand.tgz\nread check-lifecycle.mjs' ]]
: > extracted
# Run the real function in an if condition so errexit cannot enforce either
# predicate. Both fixtures would pass the digest and single-file extraction.
sed '/^fetch /,$d' fetch > guards
cat >> guards <<'GUARDS'
if fetch "$PACKAGE_ARCHIVE" pi-hand.tgz; then exit 1; fi
GUARDS
PACKAGE_ARCHIVE="201:invalid:${PACKAGE_ARCHIVE##*:}" bash guards
EXTRA_MEMBER=1 bash guards
[[ ! -s extracted ]]
if PACKAGE_ARCHIVE=201:sha256:$(digest wrong) bash -e fetch >/dev/null 2>&1; then exit 1; fi
if PACKAGE_ARCHIVE=$POLICY_ARCHIVE bash -e fetch >/dev/null 2>&1; then exit 1; fi
[[ ! -s extracted ]]
if POLICY_ARCHIVE=202:sha256:$(digest wrong) bash -e fetch >/dev/null 2>&1; then exit 1; fi
[[ $(cat extracted) == 'read pi-hand.tgz' ]]
echo 'Nightly main guards, independent jobs, archive ID downloads, digest and member checks passed.'
