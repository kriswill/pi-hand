// A disposable copy of the checkout, saved synthetic sessions and one Pi process
// per turn. Every turn therefore also exercises reopening.
import { cp, mkdir, mkdtemp, realpath, symlink } from "node:fs/promises";
import { copyFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { pinFor } from "./pins.ts";
import type { Files } from "../src/config/source.ts";
import { rpcTransport } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { required } from "./required.ts";

const source = join(import.meta.dir, "..");
process.env.PI_HAND_TEST_BIN = join(source, "scripts/bun-bin/pi");
const { configure, fixture } = await import("./fixture.ts");
const { rpcTurn } = await import("./pictx-rpc.ts");
const { promptFor } = await import("./context-rpc.ts");

export const home = await realpath(await mkdtemp(join(tmpdir(), "receipts-")));
export const scratch = join(home, "scratch");
const root = join(home, "checkout"),
  agent = join(home, "agent");
await mkdir(agent);
await mkdir(root);
await mkdir(scratch);
for (const name of ["src", "dev", "scripts", "tui", "tests", "package.json"]) {
  await cp(join(source, name), join(root, name), { recursive: true });
}
await symlink(join(source, "node_modules"), join(root, "node_modules"));
await configure(agent);
writeFileSync(join(agent, "trust.json"), JSON.stringify({ [root]: true }));

export type Call = { command: string; description?: string };
type Turn = {
  calls?: Array<Call>;
  message?: string;
  approve?: boolean;
  profile?: Profile;
};
const extra = {
  source: ["--standalone-hand-confirm-edits"],
  ordinary: ["--standalone-hand-confirm-edits"],
  automatic: [],
  "source-no-tools": ["--no-tools"],
  "source-untrusted": ["--no-approve"],
  pictx: ["--standalone-hand-pictx"],
  readonly: ["--standalone-hand-confirm-edits", "--standalone-hand-read-only"],
  installed: [],
  "installed-readonly": ["--standalone-hand-read-only"],
  "installed-custom": ["--system-prompt", "CUSTOM"],
  "installed-untrusted": ["--no-approve"],
  "installed-no-tools": ["--no-tools"],
  "installed-pictx": ["--standalone-hand-pictx"],
  extension: [],
  "extension-pictx": ["--hand-pictx"],
};
export type Profile = keyof typeof extra;
const installed = (profile: Profile) =>
  profile === "ordinary" || profile.startsWith("installed");
const env = {
  HOME: home,
  PATH: process.env.PATH,
  TMPDIR: scratch,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
export const pinned = (files?: Files, more: NodeJS.ProcessEnv = {}) =>
  pinFor(root, { ...env, ...more }, files);
export function launch(profile: Profile) {
  // Ordinary Pi with the packaged extension: `pi --hand`.
  if (profile === "extension" || profile === "extension-pictx") {
    return ["-e", join(root, "src/index.ts"), "--hand", ...extra[profile]];
  }
  const entry = installed(profile)
    ? "src/standalone.ts"
    : "scripts/dev-profile.ts";
  return [
    "-e",
    join(root, entry),
    "--standalone-hand",
    "--standalone-hand-client",
    "--standalone-hand-review-v1",
    "--standalone-hand-settings",
    pinned(),
    ...extra[profile],
  ];
}
export function turn(path: string, options: Turn = {}) {
  const { calls, message = "MORE", approve = true } = options;
  return rpcTurn({
    cwd: root,
    env,
    path,
    message,
    approve,
    // The Bash schema refuses calls without a description.
    command: calls?.map((c) => ({ description: "Maintain context", ...c })),
    stock: true,
    flags: launch(options.profile ?? "source"),
  });
}
// Let the default source checkpoint retire the oldest turn of a small window.
export async function compact(
  path: string,
  keepRecentTokens: number,
  profile: Profile = "source",
) {
  await configure(agent, false, 8192);
  writeFileSync(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, keepRecentTokens, reserveTokens: 768 },
    }),
  );
  fixture.usage = true;
  fixture.bashCall = undefined;
  fixture.summaryReply = "SUMMARY_FIXTURE";
  fixture.nextInput = 7800;
  return prompts(path, profile, ["COMPACT"]);
}
// Several prompts in one Pi process, unlike turn().
export async function prompts(
  path: string,
  profile: Profile,
  messages: Array<string>,
) {
  const events: Array<Event> = [];
  const rpc = rpcTransport(
    {
      cwd: root,
      bin: join(root, "scripts/bun-bin/pi"),
      env,
      args: [
        "--no-extensions",
        "--no-mcp",
        "--provider",
        "localtest",
        "--model",
        "fixture",
        "--session",
        path,
        ...launch(profile),
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  try {
    const send = promptFor(rpc, events);
    let notes = "";
    for (const message of messages) {
      notes += await send(message);
    }
    return notes;
  } finally {
    rpc.close();
    await running;
  }
}
let copies = 0;
// Same bytes, same branch: a matched starting point for another profile.
export function copy(path: string) {
  const next = join(home, `copy-${copies++}.jsonl`);
  copyFileSync(path, next);
  return next;
}
export const branch = (path: string) =>
  SessionManager.open(path, home, root).getBranch();
export function callId(path: string, description: string) {
  return required(
    branch(path).findLast(
      (e) =>
        e.type === "message" &&
        e.message.role === "assistant" &&
        e.message.content.some(
          (c) =>
            c.type === "toolCall" && c.arguments.description === description,
        ),
    ),
  ).id;
}
