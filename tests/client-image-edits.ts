import assert from "node:assert/strict";
import { fixture, requests } from "./fixture.ts";
import {
  keys,
  launch,
  png,
  restart,
  terminal,
  waitFor,
} from "./client-workspace.ts";
import { required } from "./required.ts";

const command = launch.replace("test.jsonl", "image-edits.jsonl");
async function quit() {
  keys("C-d");
  await waitFor("EXIT=0");
}
async function turn(label: string, omitted: boolean) {
  fixture.reply = `Completed ${label}`;
  keys(label, "Enter");
  await waitFor(fixture.reply);
  const wire = JSON.stringify(required(requests.at(-1)).messages);
  assert.ok(wire.includes("inspect pixel"));
  assert.equal(wire.includes(png), !omitted);
  assert.equal(wire.includes("[Image omitted by user]"), omitted);
}
async function change(key: string, omitted: boolean) {
  keys("/context", "Enter");
  await waitFor("[All]");
  keys("Tab", "Tab", "Tab");
  await waitFor("[Images]");
  await waitFor(omitted ? "d Omit" : "r Restore");
  keys(key);
  await waitFor(
    omitted
      ? "Omit image in future requests?"
      : "Restore image in future requests?",
  );
  const modal = await waitFor("[ No ]");
  assert.doesNotMatch(modal, /Type yes|Esc to cancel/);
  assert.match(modal, /Original history stays saved/);
  keys("\u001b[C");
  await waitFor("[ Yes ]");
  keys("Enter");
  await waitFor(omitted ? "Omitted from context" : "Included in context");
  keys("Escape");
  await waitFor("[Images]", true);
  await waitFor("Loading session", true);
}
requests.length = 0;
fixture.bashCall = undefined;
restart(command);
await terminal.ready();
keys("/image pixel.png", "Enter");
await waitFor("Attached: pixel.png");
await turn("inspect pixel", false);
await turn("next task", false);
await change("d", true);
await quit();
restart(command);
await waitFor("Completed next task");
await waitFor("Loading session", true);
await turn("resume omitted", true);
await change("r", false);
await turn("restored", false);
await change("u", true);
await turn("undone", true);
await quit();
