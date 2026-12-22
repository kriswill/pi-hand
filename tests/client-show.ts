import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { configure, fixture, requests, server } from "./fixture.ts";
import {
  agent,
  home,
  cwd,
  launch,
  terminal,
  keys,
  waitFor,
  restart,
} from "./client-workspace.ts";
try {
  await mkdir(cwd);
  await mkdir(agent, { recursive: true });
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  const chart = await readFile(join(import.meta.dir, "assets/checks.png"));
  await writeFile(join(home, "local chart.png"), chart);
  restart(`${launch} --no-extensions`);
  await terminal.ready();
  keys("/preview ~/absent.png", "Enter");
  await waitFor("Ctrl+P preview");
  keys("C-p");
  assert.doesNotMatch(
    await waitFor("Image not found:"),
    /ENOENT|stat '|Error:/,
  );
  keys("/preview ~/local chart.png", "Enter");
  await waitFor("Ctrl+P preview");
  keys("C-p");
  await waitFor("408x116");
  assert.equal(requests.length, 0);
  keys("/quit", "Enter");
  await waitFor("EXIT=0");
  restart(`${launch} --no-extensions`);
  await terminal.ready();
  fixture.bashCall = {
    description: "Show local chart",
    command: 'pi-hand:show {"path":"~/local chart.png"}',
  };
  fixture.reply = "Chart ready";
  keys("show the chart", "Enter");
  const panel = await waitFor("Chart ready");
  assert.match(panel, /408x116/);
  assert.doesNotMatch(panel, /Attached:/);
  const wire = JSON.stringify(requests);
  assert.match(wire, /Image sent to local display only/);
  assert.ok(!wire.includes(chart.toString("base64")));
  const id = /show-[0-9a-f-]{18}/.exec(wire)?.[0];
  assert.ok(id);
  await writeFile(join(home, "local chart.png"), "replaced");
  fixture.bashCall = {
    command: `pictx image ${id}`,
    description: "Recheck chart",
  };
  fixture.repeat = requests.length + 1;
  fixture.reply = "Checked the chart";
  keys("recheck", "Enter");
  await waitFor(fixture.reply);
  assert.ok(JSON.stringify(requests.at(-1)).includes(chart.toString("base64")));
  fixture.bashCall = undefined;
  fixture.reply = "No image";
  keys("move on", "Enter");
  await waitFor(fixture.reply);
  assert.ok(
    !JSON.stringify(requests.at(-1)).includes(chart.toString("base64")),
  );
  keys("/quit", "Enter");
  await waitFor("EXIT=0");
  assert.ok(
    !(await readFile(join(home, "test.jsonl"), "utf8")).includes(
      chart.toString("base64"),
    ),
  );
  restart(`${launch} --no-extensions`);
  await terminal.ready();
  fixture.bashCall = {
    command: `pictx image ${id}`,
    description: "Expired reference",
  };
  fixture.repeat = requests.length + 1;
  fixture.reply = "Reference expired";
  keys("check expired reference", "Enter");
  await waitFor(fixture.reply);
  assert.match(JSON.stringify(requests.at(-1)), /Displayed image expired/);
  assert.ok(
    !JSON.stringify(requests.at(-1)).includes(chart.toString("base64")),
  );
  keys("/quit", "Enter");
  await waitFor("EXIT=0");
  console.log(
    "Local display, one-request exact pixel recall, expiry and saved-session privacy passed.",
  );
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
