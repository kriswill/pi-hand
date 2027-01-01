import assert from "node:assert/strict";
import { mkdir, readFile, rm } from "node:fs/promises";
import { required } from "./required.ts";
import { pi, server } from "./fixture.ts";
import {
  home,
  cwd,
  terminal,
  restart,
  waitFor,
  keys,
} from "./client-workspace.ts";
try {
  await mkdir(cwd);
  const { resize } = terminal;
  const moving = "The model is editing its own context";
  // Check what the child actually inherited, not the parent configuration.
  restart(
    'printf %s "$PI_HAND_TEST_BIN" > ./demo-pi; PI_HAND_FAST_DEMO=1 "$CLIENT" --demo',
  );
  const demo = await waitFor("FAIL 32 columns");
  assert.equal(await readFile(`${cwd}/demo-pi`, "utf8"), pi);
  assert.ok(demo.includes("408x116") || demo.includes("▀"));
  const lift = await waitFor(moving);
  assert.match(lift, /context ━/);
  assert.match(
    await waitFor("Demo · Trace kept in history."),
    /editing its own context/,
  );
  assert.doesNotMatch(lift, /Type yes|Your call|Model proposal:|\(confirmed\)/);
  const drop = await waitFor("The model edited its own context");
  const measured = drop.match(/~(\d+) → ~(\d+) message tokens/);
  assert.ok(measured && Number(measured[1]) - Number(measured[2]) > 2000, drop);
  await waitFor("300 measurements out of view");
  await waitFor("Compacting…");
  await waitFor("Context compacted");
  const comparison = await waitFor("summary kept the 40-column breakpoint");
  assert.equal(comparison.split("Context compacted").length, 2, comparison);
  const second = required(comparison.split("verify all three widths?").at(-1));
  assert.ok(second.includes("640x168") || second.includes("▀"));
  await waitFor("demo replay");
  const report = await waitFor("? for shortcuts");
  assert.match(report, /summary kept the 40-column breakpoint/);
  assert.ok(report.includes("node - <<'JS'"));
  assert.ok(
    report.includes('console.log(width, width < 40 ? "compact" : "full");'),
  );
  const loop = "for (const width of [32, 40, 80])";
  assert.notDeepEqual(
    terminal.view.tokenColor(loop, "for"),
    terminal.view.tokenColor(loop, "32"),
  );
  assert.match(report, /32 +│ Compact │ ✅ Pass/);
  assert.equal(report.match(/✅ Pass/g)?.length, 3);
  keys("/status", "Enter");
  const panel = await waitFor("replies 9 · tool calls 6");
  assert.match(panel, /0 MCP registered at start/);
  resize(40, 26);
  keys("demo", "Enter");
  await waitFor("Original footer width trace");
  await waitFor("Locate the old trace");
  await waitFor(moving);
  keys("Escape");
  const stopped = await waitFor("Interrupted after");
  assert.doesNotMatch(stopped, /Compacting…|The summary kept/);
  resize(106, 46);
  keys("C-d");
  assert.doesNotMatch(
    await waitFor("EXIT=0"),
    /--session|resume [0-9a-f]{8}|Ask anything|for shortcuts/,
  );
  console.log("Demo replay, compaction and interruption passed.");
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
