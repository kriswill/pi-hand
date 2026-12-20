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
  assert.deepEqual(all.stdout.toString().trim().split("\n"),["login","update","package","windows"]);
  assert.equal(jobs.consumer.needs,"build");
  assert.deepEqual(jobs.consumer.strategy.matrix.os,["ubuntu-latest","windows-latest","macos-latest"]);
  assert.deepEqual(artifacts("consumer","download"),artifacts("build","upload"));
  assert(!steps("consumer").some(s => /checkout|setup-bun/.test(s.uses)));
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
printf '#!/bin/sh\nexit 86\n' > bin/bun
chmod +x bin/*
(
  unset PI_HAND_TEST_BIN
  export PATH="$work/bin:$PATH"
  result=$(bash scripts/ci.sh installed)
  [[ $result == $'==> login\nlogin\n==> update\nupdate' ]]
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
