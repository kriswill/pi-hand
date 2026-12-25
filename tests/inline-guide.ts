import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { branch, home, turn } from "./dev-receipts-workspace.ts";
import { configure, messageText, server, requests } from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { opening } from "../src/config/guide.ts";
import { protections } from "../src/prompt.ts";
import { required } from "./required.ts";
const cwd = join(home, "checkout"),
  dir = join(home, ".config/pi-hand");
const file = (name: string) => join(home, name + ".jsonl");
const msg = "Check the quay.";
const call = (command: string) => ({ command, description: "Check the quay" });
const preview = call("pictx system-prompt"),
  bare = call("pictx");
const intro = "Retain the measurements you still need.";
const system = (r: RequestBody) =>
  r.messages
    .filter((m) => m.role === "system" || m.role === "developer")
    .map(messageText)
    .join("\n");
const tools = (r: RequestBody) =>
  r.messages.filter((m) => m.role === "tool").map(messageText);
const occurrences = (s: string, t: string) => s.split(t).length - 1;
const log = (label: string, value: unknown) =>
  console.log(label, JSON.stringify(value));
const settings = (text: string) =>
  writeFileSync(join(dir, "config.toml"), text, { mode: 0o600 });
async function compare(mode: string) {
  settings(`[pictx]\nguide="${mode}"\nintroduction="${intro}"`);
  const path = file(mode),
    r = await turn(path, {
      message: msg,
      calls: mode === "first-call" ? [bare] : undefined,
    });
  const head = system(r.first),
    history = branch(path),
    saved = readFileSync(path, "utf8");
  const roles = history.flatMap((e) =>
    e.type === "message" ? [e.message.role] : [],
  );
  const p = await turn(path, {
    message: "Show the reference.",
    calls: [preview],
  });
  const block = p.output;
  assert.equal(occurrences(head, block), 1);
  assert.equal(system(p.first), head);
  assert.equal(r.calls.length, mode === "first-call" ? 2 : 1);
  assert.equal(tools(p.last).filter((t) => t === block).length, 1);
  assert.ok(
    !saved.includes(intro) && !saved.includes("make your first tool call"),
  );
  log("MODE", {
    mode,
    systemBytes: Buffer.byteLength(head),
    blockBytes: Buffer.byteLength(block),
    roles,
    requests: r.calls.length,
    tools: tools(r.last).length,
    previews: tools(r.last).filter((t) => t === block).length,
    savedVariant:
      saved.includes(intro) || saved.includes("make your first tool call"),
    matches: occurrences(head, block),
    stable: head === system(p.first),
    previewRequests: p.calls.length,
    dialogs: p.dialogs,
    block,
  });
  if (mode === "inline") {
    log("FIRST", {
      head,
      user: r.first.messages.filter((m) => m.role === "user"),
      schemas: r.first.tools?.map((t) => t.function.name),
      preview: block,
    });
  }
}
async function controls() {
  const fileName = file("controls");
  settings('[pictx]\nguide="inline"');
  const first = await turn(fileName, {
    message: msg,
    calls: [call("echo Depth 37")],
  });
  const later = await turn(fileName, { calls: [bare] });
  const refused = await turn(fileName, {
    calls: [call("pictx export"), bare, preview],
    approve: false,
  });
  const next = await turn(fileName, { calls: [preview] });
  assert.deepEqual(
    refused.calls.map((r) => system(r).includes("pictx export")),
    [true, false, false, false],
  );
  assert.ok(
    next.output.includes("pictx export") &&
      !tools(refused.last)
        .slice(-2)
        .some((t) => t.includes("pictx export")),
  );
  log("DENIAL", {
    block: occurrences(system(first.first), "pictx · Working context"),
    later: later.output,
    dialogs: refused.dialogs,
    results: tools(refused.last).slice(-3),
    advertised: refused.calls.map((r) => system(r).includes("pictx export")),
    recovered: next.output.includes("pictx export"),
  });
}
const profiles = [
  "installed",
  "source",
  "readonly",
  "automatic",
  "pictx",
  "source",
  "installed-readonly",
  "installed-pictx",
  "installed",
  "extension",
  "extension-pictx",
  "extension",
] as const;
// Source sessions without hints or a guide still say that they run live code.
// Pi keeps disabled tools with the session, so --no-tools stays in force.
async function plainSources() {
  await configure(join(home, "agent"), false, 100_000, true);
  for (const profile of ["source-no-tools", "source-untrusted"] as const) {
    const path = file(profile);
    const old = await turn(path, { profile, message: msg });
    assert.equal(occurrences(system(old.first), "Development mode:"), 1);
    const history = readFileSync(path, "utf8");
    const next = await turn(path, { profile: "installed", message: msg });
    const text = system(next.first);
    assert.equal(occurrences(text, "Development mode:"), 0, profile);
    assert.ok(text.startsWith(protections));
    assert.equal(occurrences(text, "You are a coding agent"), 1);
    assert.ok(readFileSync(path, "utf8").startsWith(history));
    log("PLAIN", { profile, tools: next.first.tools?.length ?? 0 });
  }
}
async function resumedAccess() {
  await configure(join(home, "agent"), false, 100_000, true);
  const path = file("history");
  for (const profile of profiles) {
    const history = existsSync(path) ? readFileSync(path, "utf8") : "";
    const message =
      "Do not use tools. Read-only metadata. Standalone Bash: pictx status";
    const r = await turn(path, { profile, message });
    assert.ok(readFileSync(path, "utf8").startsWith(history));
    assert.deepEqual(
      required(r.first.messages.findLast((m) => m.role === "user")).content,
      [{ type: "text", text: message }],
    );
    const text = system(r.first);
    assert.deepEqual(
      [
        occurrences(text, "eligible evidence and controls."),
        occurrences(text, "Read-only metadata."),
        occurrences(text, "Standalone Bash: pictx status"),
        occurrences(text, "pictx · Working context"),
        occurrences(text, opening),
        // Only the live source client may say so, and only about itself.
        occurrences(text, "Development mode:"),
        r.calls.length,
      ],
      [
        // Only pi --hand still advertises pictx with this older line.
        0,
        // Plain Pi RPC has no client to confirm edits, so --hand is read-only.
        Number(profile.endsWith("readonly") || profile === "extension"),
        Number(profile.endsWith("pictx")),
        Number(["source", "automatic", "installed"].includes(profile)),
        0,
        Number(/^(?:source|readonly|automatic|pictx)/u.test(profile)),
        1,
      ],
      profile,
    );
    log("SWITCH", {
      profile,
      open: occurrences(text, opening),
      inline: occurrences(text, "pictx · Working context"),
      fixed: text.includes(protections),
      readonly: text.includes("Read-only metadata"),
      requests: r.calls.length,
    });
  }
}
try {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  log("NO_PROJECT", { agents: existsSync(join(cwd, "AGENTS.md")) });
  const defaults = await turn(file("defaults"), { message: msg });
  log("DEFAULT", {
    inline: system(defaults.first).includes("pictx · Working context"),
    notes: defaults.notes.length,
  });
  for (const mode of ["off", "first-call", "inline"]) {
    await compare(mode);
  }
  await controls();
  await resumedAccess();
  await plainSources();
  log("COMPLETE_RPC", { requests: requests.length });
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
