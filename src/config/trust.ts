// Pi asks whether to trust a folder only in its own terminal. In RPC mode it goes on
// without the folder's resources and says nothing. So our clients ask first, under the
// same conditions, on their own screen: tui/trust-dialog.ts and blood/client/trust.blood.
import {
  closeSync,
  existsSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { isatty } from "node:tty";
import {
  getAgentDir,
  hasTrustRequiringProjectResources,
  ProjectTrustStore,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { field, objectJSON } from "../values.ts";
import { answerName } from "./trusted.ts";

/** The folder that Pi will work in: this one, unless the user names a session of another. */
export function folderFor(args: ReadonlyArray<string>, cwd: string) {
  const name = args[args.lastIndexOf("--session") + 1] ?? "";
  if (
    !args.includes("--session") ||
    args.includes("--no-session") ||
    // Pi finds an ID only among the sessions of this folder.
    !/[/\\]|\.jsonl$/u.test(name)
  ) {
    return cwd;
  }
  const start = Buffer.alloc(65_536);
  try {
    const fd = openSync(
      resolve(cwd, name.replace(/^~(?=[/\\])/u, homedir())),
      "r",
    );
    try {
      const lines = start.toString("utf8", 0, readSync(fd, start)).split("\n");
      return lines.map(sessionFolder).find(Boolean) ?? cwd;
    } finally {
      closeSync(fd);
    }
  } catch {
    // Pi creates a session that is not there yet, in this folder.
  }
  return cwd;
}
function sessionFolder(line: string) {
  try {
    const header = objectJSON(line);
    const folder = field(header, "cwd");
    return field(header, "type") === "session" && typeof folder === "string"
      ? folder
      : undefined;
  } catch {
    return undefined;
  }
}
/** Pi waits a moment for the lock on its decisions. Two starts at once can need longer. */
function decision(cwd: string, agent: string) {
  const store = new ProjectTrustStore(agent);
  for (let tries = 0; ; tries++) {
    try {
      return store.get(cwd);
    } catch (error) {
      if (field(error, "code") !== "ELOCKED" || tries === 9) {
        throw error;
      }
    }
  }
}
/** Whether Pi would ask in its own terminal. */
export function undecided(cwd: string, agent = getAgentDir()) {
  try {
    return (
      hasTrustRequiringProjectResources(cwd) &&
      decision(cwd, agent) === null &&
      SettingsManager.create(cwd, agent, {
        projectTrusted: false,
      }).getDefaultProjectTrust() === "ask"
    );
  } catch (error) {
    process.stderr.write(
      `Pi’s trust decisions could not be read: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return false;
  }
}

const kinds: Array<[name: string, kind: string]> = [
  ["settings.json", "settings"],
  ["mcp.json", "MCP servers"],
  ["extensions", "extensions"],
  ["skills", "skills"],
  ["prompts", "prompts"],
  ["themes", "themes"],
  ["SYSTEM.md", "instructions"],
  ["APPEND_SYSTEM.md", "instructions"],
];
/** What Pi found, in words. Skills can also come from `.agents` in a parent folder. */
function found(folder: string) {
  const own = kinds.flatMap(([name, kind]) =>
    existsSync(join(folder, ".pi", name)) ? [kind] : [],
  );
  const all = [...new Set(own.length ? own : ["skills"])];
  const last = all.pop() ?? "";
  return all.length ? `${all.join(", ")} and ${last}` : last;
}
function short(folder: string) {
  const home = homedir();
  const path = folder.startsWith(home + sep)
    ? `~${folder.slice(home.length)}`
    : folder;
  return path.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "\u{fffd}");
}

/** What a client asks. An option is its name, and on a second line what it means. */
export type TrustQuestion = {
  folder: string;
  title: string;
  text: string;
  options: Array<string>;
};
export const question = (folder: string): TrustQuestion => ({
  folder,
  title: "Do you trust this folder?",
  text: `${short(folder)}

It comes with its own Pi ${found(folder)}. Pi can run code from there and install packages, so say yes only if you know who wrote it.`,
  // In the order of `answer` in trusted.ts.
  options: [
    "Yes, and remember it\nAlso for the folders inside it",
    "Yes, for this session\npi-hand asks again next time",
    "No, continue without them\nThe model cannot show pictures in the chat then",
  ],
});
/** The question to ask before Pi starts, if there is one. */
export function questionFor(args: ReadonlyArray<string>, cwd: string) {
  // One from outside this run is no answer.
  delete process.env[answerName];
  if (!isatty(0) || !isatty(1)) {
    return undefined;
  }
  const folder = folderFor(args, cwd);
  return undecided(folder) ? question(realpathSync(folder)) : undefined;
}
