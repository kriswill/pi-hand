// Each process owns its Pi profile, PTY, loopback provider and captured requests.
// Wait for every child to finish cleanup even when one scenario fails.
const scenarios = [
  "history",
  "presentation",
  "demo",
  "question",
  "show",
  "compact",
  "outcomes",
];
async function run(scenario: string) {
  const path = new URL(`client-${scenario}.ts`, import.meta.url);
  const child = Bun.spawn([process.execPath, "run", Bun.fileURLToPath(path)], {
    stdout: "inherit",
    stderr: "inherit",
  });
  const status = await child.exited;
  if (status !== 0) {
    throw Error(`${scenario} exited with ${status}`);
  }
}
const results = await Promise.allSettled(scenarios.map(run));
for (const result of results) {
  if (result.status === "rejected") {
    throw result.reason;
  }
}
