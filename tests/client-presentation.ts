import { messageText } from "./fixture.ts";
import { required } from "./required.ts";
// Drive the actual standalone executable and Pi through an isolated PTY.
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { configure, fixture, requests, server } from "./fixture.ts";

import {
  home,
  cwd,
  agent,
  terminal,
  waitFor,
  restart,
  keys,
  click,
  png,
  launch,
} from "./client-workspace.ts";
try {
  await import("./client-profile.ts");
  requests.length = 0;
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({ compaction: { enabled: false } }),
  );
  await configure(agent, true, 100_000, true);
  const pressure = launch.replace("test.jsonl", "pressure.jsonl");
  restart(pressure + " --hand-telemetry");
  await terminal.ready();
  // Keep each side of a tool result open. Neither /status nor settlement
  // should be necessary for the bar to reflect the same usage Pi sees.
  fixture.nextInput = 87_000;
  fixture.bashCall = {
    command:
      "while [ ! -e release-tool ]; do sleep 0.05; done; printf '%024000d' 1",
    timeout: 15,
    description: "Wait for context sample",
  };
  fixture.reply = "Live sample complete";
  keys("sample during work", "Enter");
  const beforeResult = await waitFor(" 87%");
  assert.match(beforeResult, /Running…/);
  assert.doesNotMatch(beforeResult, /The context is/);
  assert.equal(requests.length, 1);
  let release!: () => void;
  fixture.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await writeFile(join(cwd, "release-tool"), "");
    const afterResult = await waitFor(" 93%");
    assert.doesNotMatch(afterResult, /Worked for|The context is/);
    for (let i = 0; i < 100 && requests.length < 2; i++) {
      await Bun.sleep(20);
    }
    assert.equal(requests.length, 2);
    const telemetry = messageText(
      required(required(requests[1]).messages.at(-1)),
    );
    const tokens = /context ~(\d+)\/100000 /.exec(telemetry);
    assert.ok(tokens, telemetry);
    assert.ok(
      afterResult.includes(` ${Math.round(Number(tokens[1]) / 1000)}%`),
    );
  } finally {
    fixture.hold = undefined;
    release();
  }
  await waitFor("Live sample complete");
  await waitFor("Worked for");
  await waitFor(" 0%");
  keys("C-d");
  await waitFor("EXIT=0");
  // The meter, the counters and the notice must not need the counter line.
  restart(pressure);
  await terminal.ready();
  fixture.bashCall = undefined;
  requests.length = 0;
  const alert = "The context is 86% full.";
  for (const [i, level] of [86_000, 89_000, 72_000, 86_000].entries()) {
    fixture.nextInput = level;
    fixture.reply = `pressure reply ${i}`;
    keys(`step ${i}`, "Enter");
    await waitFor(fixture.reply);
    // An earlier warning can contain the same percentage as the next sample.
    const percent = ` ${Math.round(level / 1000)}%`;
    const panel = await terminal.until(
      (text) =>
        text.trimEnd().endsWith(percent) &&
        text.split(alert).length > (i === 3 ? 2 : 1),
      `footer ${percent} and current pressure notice`,
    );
    assert.match(
      panel,
      /Worked for [^\n]+\n\s*\n +The context is 86% full\. Open \/context and press z to sort by size\./,
    );
    assert.equal(
      panel.match(/The context is/g)?.length,
      i === 3 ? 2 : 1,
      panel,
    );
    assert.equal(requests.length, i + 1);
    const before = requests[i - 1]?.messages ?? [];
    assert.deepEqual(requests[i]?.messages.slice(0, before.length), before);
  }
  assert.ok(terminal.view.hasColor([242, 184, 75], "The context is"));
  assert.ok(!JSON.stringify(requests).includes(alert));
  assert.ok(!JSON.stringify(requests).includes("[pi-hand: turn "));
  keys("/hand stats", "Enter");
  await waitFor(/calls \d+ \(/u);
  keys("C-d");
  await waitFor("EXIT=0");
  assert.ok(
    !(await readFile(join(home, "pressure.jsonl"), "utf8")).includes(alert),
  );
  requests.length = 0;
  await configure(agent, true);
  fixture.reply = "Clipboard received";
  restart(
    'WAYLAND_DISPLAY=fixture PATH="$HOME:$PATH" ' +
      launch.replace('--session "$HOME/test.jsonl"', "--no-session"),
  );
  await terminal.ready();
  keys("caption", "C-v");
  await waitFor("› [Image #1] caption");
  assert.equal(requests.length, 0);
  keys("Enter");
  await waitFor(fixture.reply);
  assert.equal(requests.length, 1);
  const transmitted = JSON.stringify(required(requests[0]).messages.at(-1));
  assert.ok(transmitted.includes(png) && transmitted.includes("caption"));
  assert.doesNotMatch(transmitted, /Image #|pixel\.png/);
  keys("C-d");
  await waitFor("EXIT=0");
  requests.length = 0;
  await mkdir(join(agent, "skills", "fixture"), { recursive: true });
  await writeFile(
    join(agent, "skills", "fixture", "SKILL.md"),
    `---
name: fixture
description: Exercise the terminal
---
Only for fixture: SKILL_BODY_7913`,
  );
  fixture.reply = "Skill received";
  fixture.bashCall = {
    description: "deliberately long ".repeat(15),
    command: "printf " + "xyz".repeat(200) + "TAIL_ARGS",
  };
  restart(launch.replace("test.jsonl", "presentation.jsonl"));
  await terminal.ready();
  keys("/skill:fixture test instructions", "Enter");
  const folded = await waitFor("Worked for");
  assert.match(folded, /› \/skill:fixture test instructions/);
  assert.match(folded, /Not executed · description:[^\n]*160/);
  assert.doesNotMatch(folded, /SKILL_BODY_7913|TAIL_ARGS/);
  assert.equal(requests.length, 2);
  assert.match(
    JSON.stringify(required(requests[0]).messages),
    /SKILL_BODY_7913/,
  );
  assert.match(
    JSON.stringify(required(requests[1]).messages.at(-1)),
    /Received arguments.*TAIL_ARGS/,
  );
  await click("click for skill instructions");
  await waitFor("SKILL_BODY_7913");
  await click("Not executed");
  await waitFor("TAIL_ARGS");
  keys("C-d");
  await waitFor("EXIT=0");
  restart(launch.replace("test.jsonl", "presentation.jsonl"));
  const restoredSkill = await waitFor("click for skill instructions");
  assert.doesNotMatch(restoredSkill, /SKILL_BODY_7913|TAIL_ARGS/);
  keys("C-d");
  await waitFor("EXIT=0");
  assert.equal(requests.length, 2);
  fixture.bashCall = undefined;
  // Preview is a local read; staging and selecting pictures is independent.
  requests.length = 0;
  const chart = await readFile(join(import.meta.dir, "assets", "checks.png"));
  const tinyGif = "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==";
  await writeFile(join(cwd, "local chart.png"), chart);
  await writeFile(join(cwd, "third.gif"), Buffer.from(tinyGif, "base64"));
  fixture.reply = "![sample chart](local%20chart.png)";
  restart(launch.replace("test.jsonl", "artifacts.jsonl"));
  await terminal.ready();
  keys("show a chart link", "Enter");
  const link = await waitFor("Worked for");
  assert.doesNotMatch(link, /408x116/);
  keys("/image pixel.png", "Enter");
  await waitFor("Attached: pixel.png");
  keys("/preview", "Enter");
  await waitFor("Local preview only");
  keys("Enter");
  await waitFor("Ctrl+P preview");
  keys("C-a", "Enter");
  await waitFor("Ctrl+P preview");
  keys("C-p");
  const preview = await waitFor("408x116");
  assert.ok(preview.includes("Attached: pixel.png"));
  assert.equal(requests.length, 1);
  fixture.reply = "Preview check done";
  keys("single attachment", "Enter");
  await waitFor(fixture.reply);
  const user = JSON.stringify(required(requests[1]).messages.at(-1));
  assert.ok(user.includes(png) && !user.includes(chart.toString("base64")));
  keys("/preview local chart.png", "Enter");
  await waitFor("Ctrl+P preview");
  keys("Escape");
  await waitFor("Ctrl+P preview", true);
  for (const [i, path] of [
    "local chart.png",
    "pixel.png",
    "third.gif",
  ].entries()) {
    keys("/image " + path, "Enter");
    await waitFor(
      i === 2 ? "#2 #3 #4 Attached: third.gif" : `[Image #${i + 2}]`,
    );
  }
  keys("/detach 3", "Enter");
  await waitFor("› [Image #2] [Image #4]");
  fixture.reply = "Multiple images received";
  keys("only two please", "Enter");
  await waitFor(fixture.reply);
  assert.equal(requests.length, 3);
  const wireImages = JSON.stringify(required(requests[2]).messages.at(-1));
  assert.ok(
    wireImages.includes(chart.toString("base64")) &&
      wireImages.indexOf(tinyGif) >
        wireImages.indexOf(chart.toString("base64")),
  );
  assert.ok(
    !wireImages.includes(png) &&
      !wireImages.includes("Image #") &&
      !wireImages.includes("local chart.png"),
  );
  assert.equal(wireImages.match(/image_url":"data:|data:image\//g)?.length, 2);
  keys("C-d");
  await waitFor("EXIT=0");
  const saved = await readFile(join(home, "artifacts.jsonl"), "utf8");
  assert.doesNotMatch(saved, /Local preview only|\/preview local|\/detach 3/);
  // Synthetic RPC-only paths: deliberately rejected preflight and a stalled shutdown.
  await writeFile(
    join(home, "pi"),
    `#!/usr/bin/env bun
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
let branch = 'old view';
let stateReads = 0;
for await (const line of console) {
  if (!line.trim()) continue;
  const c = JSON.parse(line);
  const send = o => console.log(JSON.stringify(o));
  if (c.type === 'prompt' && c.message.startsWith('/branch')) {
    branch = c.message === '/branch fail' ? 'fail' : 'new view';
    send({type:'response', command:c.type, id:c.id, success:true, data:{disposition:'handled'}});
  } else if (c.type === 'get_messages' && branch === 'fail') {
    send({type:'response', command:c.type, id:c.id, success:false, error:'History unavailable'});
  } else if (c.type === 'prompt' && branch === 'fail') {
    send({type:'extension_error', event:'test', error:'UNEXPECTED_SUBMISSION'});
  } else if (c.type === 'prompt') {
    setTimeout(() => send({type:'response', command:c.type, id:c.id, success:false, error:'Rejected fixture'}), 400);
  } else {
    const data = {sessionId:'one', model:{id:'probe',input:['image']}, commands:[{name:'branch',source:'extension'}], messages:[{role:'user',content:branch}], thinkingLevel:'off'};
    if (c.type === 'get_state' && ++stateReads === 2) data.model = {id:'updated',provider:'test'};
    if (c.type === 'get_session_stats') Object.assign(data, {tokens:{input:1,cacheRead:0,cacheWrite:0,output:1}, assistantMessages:1,toolCalls:0});
    send({type:'response', command:c.type, id:c.id, success:true, data});
    if (c.type === 'get_commands') {
      send({type:'thinking_level_changed',level:'high'});
      send({type:'auto_retry_end',success:false,finalError:'Retries failed'});
      send({type:'compaction_end',errorMessage:'Compaction failed'});
    }
  }
}`,
    { mode: 0o700 },
  );
  restart('WAYLAND_DISPLAY=fixture PATH="$HOME:$PATH" "$CLIENT"');
  await waitFor("probe · high");
  await waitFor("Retries failed");
  assert.match(
    await waitFor("Compaction failed"),
    / │\n ├─ Retries failed\n │\n ├─ Compaction failed/,
  );
  await waitFor("old view");
  keys("/status", "Enter");
  await waitFor("updated · off · test");
  keys("/branch change", "Enter");
  assert.ok(!(await waitFor("new view")).includes("old view"));
  await waitFor("Loading session", true);
  keys("C-v");
  await waitFor("Attached: clipboard");
  keys("/image third.gif", "Enter");
  await waitFor("› [Image #1] [Image #2]");
  keys("recover this draft", "Enter", "newer text");
  const rejection = await waitFor("Rejected fixture");
  assert.ok(rejection.includes("newer text"));
  keys("C-c", "/recover", "Enter");
  await waitFor("restored image");
  await waitFor("› [Image #1] [Image #2] recover this draft");
  keys("C-c", "/branch fail", "Enter");
  await waitFor("History unavailable");
  keys("blocked text", "Enter");
  const blocked = await waitFor("Press Enter again when ready");
  assert.ok(
    !blocked.includes("UNEXPECTED_SUBMISSION") &&
      blocked.includes("blocked text"),
  );
  keys("C-c", "C-d");
  await waitFor("forced exit");
  await waitFor("EXIT=1");
  console.log(
    "RPC presentation, pressure, images, clicks, rejection and shutdown passed.",
  );
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
