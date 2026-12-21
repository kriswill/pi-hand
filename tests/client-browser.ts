import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { required } from "./required.ts";
import { fixture, requests } from "./fixture.ts";
import { keys, waitFor, terminal } from "./client-workspace.ts";
const inspector = "Edit your context. Keep your history.";
async function click(label: string) {
  const rows = (await waitFor(label)).split("\n");
  const y = rows.findIndex((row) => row.includes(label));
  const line = required(rows[y]);
  const x =
    visibleWidth(line.slice(0, line.indexOf(label))) +
    Math.ceil(visibleWidth(label) / 2);
  keys(`\u001b[<0;${x};${y + 1}M\u001b[<0;${x};${y + 1}m`);
}
async function open() {
  keys("/context", "Enter");
  await waitFor(inspector);
}
async function close() {
  await click("Esc Close");
  await waitFor(inspector, true);
  await waitFor("Loading session", true);
}
async function find() {
  keys("/", "ORIGINAL_MARK", "Enter");
  await waitFor("s Summarize");
}
await open();
const pane = await waitFor("Protected");
assert.doesNotMatch(pane, /Ask anything|for shortcuts/);
await click("b Hive");
const heat = await waitFor("Working heat");
await click(required(heat.match(/Shell <?\d+%/u)?.[0]));
await waitFor("[Shell]");
await click("Shell 100%");
await waitFor("[All]");
keys("t");
await waitFor("Original heat");
keys("t");
await waitFor("Working heat");
keys("f");
await waitFor("[Editable]");
await waitFor("d Omit");
keys("f");
await waitFor("[All]");
keys("g", " ", "l", " ");
await waitFor("2 marked");
keys("d");
await waitFor("Clear marks to edit");
keys("m");
await waitFor("[Marked]");
keys("c");
await waitFor("[All]");
keys("/", "ORIGINAL_MARK");
await waitFor("1 match");
keys("Enter");
await waitFor("s Summarize");
keys("Escape");
await waitFor("/ ORIGINAL_MARK", true);
await click("b List");
await waitFor("b Hive");
await click("Conversation");
await waitFor("[Conversation]");
await click("Omitted");
await waitFor("No omitted entries");
await click("All");
await waitFor("[All]");
await click("? Help");
await waitFor("Inspector shortcuts");
await click("Esc Back");
await waitFor("[All]");
await click("Enter Expand");
await waitFor("Preview · Formatted");
keys("Down", "Escape");
await waitFor("[All]");
assert.match(terminal.screen(), /✦ Assistant/);
await click("/ Search");
await waitFor("Enter Keep matches");
keys("zzzzzzzzz");
await waitFor("No matches in All");
await click("Esc Clear");
await waitFor("Included in context");
keys("j");
await waitFor("● User");
keys("\u001b[<0;5;5M\u001b[<0;5;5m");
await waitFor("✦ Assistant");
keys("j");
await waitFor("● User");
keys("k");
await waitFor("✦ Assistant");
keys("\u001b[<65;10;6M");
await waitFor(/ [2-5]\/5 /);
keys("g");
await waitFor("✦ Assistant");
keys("Tab");
await waitFor("[Commands]");
await waitFor("s Summarize");
keys("s");
await waitFor("Send this result for a summary?");
keys("Escape");
await waitFor(inspector);
await waitFor("[Commands]");
assert.equal(requests.length, 3);
await click("d Omit");
await waitFor("Context: omit");
await click("  Yes  ");
await waitFor("Omitted from context");
keys("u");
await waitFor("Context: restore");
keys("Tab", "Enter");
await waitFor("s Summarize");
keys("d");
await waitFor("Context: omit");
keys("Tab", "Enter");
await waitFor("Omitted from context");
await close();
assert.equal(requests.length, 3);
fixture.reply = "Third task finished";
keys("third task", "Enter");
await waitFor("Third task finished");
assert.ok(!JSON.stringify(requests.at(-1)?.messages).includes("ORIGINAL_MARK"));
keys("C-o");
await waitFor("ORIGINAL_MARK");
await open();
keys("\u001b[Z");
await waitFor("[Omitted]");
await waitFor("r Restore");
keys("r");
await waitFor("Context: restore");
keys("Tab", "Enter");
await waitFor("No omitted entries");
await close();
assert.equal(requests.length, 4);
fixture.reply = "Restored task finished";
keys("check restore", "Enter");
await waitFor("Restored task finished");
assert.ok(JSON.stringify(requests.at(-1)?.messages).includes("ORIGINAL_MARK"));
keys("!!printf '%s_%s' LOCAL ONLY_777", "Enter");
await waitFor("LOCAL_ONLY_777");
await waitFor("Running Bash", true);
fixture.usage = true;
fixture.reply = "Draft marker";
await open();
await find();
keys("s");
await waitFor("Send this result for a summary?");
keys("Tab", "Enter");
await waitFor("Draft marker");
terminal.resize(34, 14);
await waitFor("a Review");
await waitFor("Esc Cancel");
terminal.resize(106, 46);
await waitFor("Continue to confirmation");
const isolated = required(requests.at(-1));
assert.equal(isolated.messages.length, 2);
assert.equal(isolated.tools?.length ?? 0, 0);
assert.match(JSON.stringify(isolated.messages), /printf ORIGINAL_MARK/);
assert.doesNotMatch(
  JSON.stringify(isolated.messages),
  /LOCAL_ONLY_777|first task|Second task|check restore|pi-hand: turn/,
);
await click("Continue to confirmation");
await waitFor("Replace output with: Draft marker");
keys("Escape");
await waitFor(inspector);
await waitFor("/ ORIGINAL_MARK");
keys("s");
await waitFor("Send this result for a summary?");
keys("Tab", "Enter");
await waitFor("Draft marker");
fixture.reply = "Revised marker";
keys("g");
await waitFor("Send this result for a summary?");
assert.equal(requests.length, 7);
keys("Tab", "Enter");
await waitFor("Revised marker");
assert.equal(requests.length, 8);
keys("e");
await waitFor("Edit summary · one line");
keys("\u0005", " edited", "Enter");
await waitFor("Replace output with: Revised marker edited");
keys("Tab", "Enter");
await waitFor("Command + summary");
keys("Escape");
await waitFor("/ ORIGINAL_MARK", true);
await close();
fixture.reply = "Summary check finished";
keys("check draft", "Enter");
await waitFor("Summary check finished");
assert.match(
  JSON.stringify(requests.at(-1)?.messages),
  /Model summary of Bash output.*Revised marker edited/,
);

// All three drafts count, even the discarded first draft and regeneration.
keys("/usage", "Enter");
await waitFor("in 900 (70.0% cached) · out 108 · ~$0.00171");
await open();
keys("/", "ORIGINAL_MARK", "Enter");
await waitFor("r Restore");
keys("r");
await waitFor("Context: restore");
keys("Tab", "Enter");
await waitFor("s Summarize");
fixture.summaryDelay = 3000;
keys("s");
await waitFor("Send this result for a summary?");
keys("Tab", "Enter");
await waitFor("Drafting summary… Esc to cancel");
keys("Escape");
await waitFor("s Summarize");
fixture.summaryDelay = undefined;
keys("Escape");
await waitFor("/ ORIGINAL_MARK", true);
await close();
await waitFor("Draft cancelled.");

keys("/hand stats", "Enter");
await waitFor("cost ~$0.00171 + 1 unreported", false, true);
await waitFor("Loading session", true);
fixture.reply = "Accounting verified";
keys("check cancelled draft accounting", "Enter");
await waitFor(fixture.reply);
assert.match(
  JSON.stringify(required(requests.at(-1)).messages),
  /branch partial in 900 .*?cost ~\$0\.00171 \+ 1 unreported \|/,
);
