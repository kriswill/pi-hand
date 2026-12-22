import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { visibleWidth } from "@earendil-works/pi-tui";
import { home, terminal, keys, waitFor, png } from "./client-workspace.ts";
import { required } from "./required.ts";
import { requests } from "./fixture.ts";

async function icon(label: string, kind: string) {
  const frame = await waitFor(label);
  const lines = frame.split("\n");
  const y = lines.findIndex((line) => line.includes(label));
  const row = required(lines[y]);
  const x =
    visibleWidth(row.slice(0, row.indexOf(label) + label.indexOf("⧉"))) + 1;
  terminal.write(`\u001b[<35;${x};${y + 1}M`);
  await waitFor(`Copy ${kind}`);
  terminal.write(`\u001b[<0;${x};${y + 1}M\u001b[<0;${x};${y + 1}m`);
  await waitFor(`Copied ${kind}`);
  return readFile(join(home, "copied"));
}
export async function checkCopies(markdown: string) {
  const count = requests.length;
  const code = await icon("code ⧉", "code");
  assert.equal(code.toString(), "echo hi\n".repeat(14) + "echo END_SCRIPT");
  assert.ok(!terminal.screen().includes("END_SCRIPT"));
  await waitFor("Copied code", true);
  keys("/copy", "Enter");
  await waitFor("Copy · type to filter");
  keys("Markdown", "Enter");
  await waitFor("Copied markdown");
  assert.equal(await readFile(join(home, "copied"), "utf8"), markdown);
  await waitFor("Copied markdown", true);
  const bytes = await icon("image ⧉", "image");
  assert.deepEqual(bytes, Buffer.from(png, "base64"));
  assert.equal(
    await readFile(join(home, "copy-type"), "utf8"),
    "--type image/png",
  );
  // Transient copy feedback must not obscure either shell sharing policy.
  keys("!");
  await waitFor("shared with your next message");
  keys("!");
  await waitFor("not sent to the model");
  keys("C-c");
  assert.equal(requests.length, count);
}
