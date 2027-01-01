// `ph icon` and `ph setup herdr`. The herdr app has no command that adds an entry to its +
// menu, so this changes its programs.json, after a question. It never starts the app.
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { field } from "../src/values.ts";
import {
  addEntry,
  blank,
  development,
  iconPath,
  programsText,
  standard,
} from "./herdr-programs.ts";
import type { Edit } from "./herdr-programs.ts";
import { root } from "./layout.ts";
import { checkoutLauncher, quotePosix, quotePowerShell } from "./platform.ts";

/** The picture for menus and docks, in every kind of install. */
export const icon = join(root, "media/pi-hand-icon-256.png");
/** The entry to write. `bun start` has one of its own, for the checkout that it runs. */
const program = checkoutLauncher
  ? development(realpathSync.native(root))
  : standard;
const { name } = program.entry;
const command = checkoutLauncher
  ? "bun start setup herdr"
  : "pi-hand setup herdr";

/** A file, where its links lead, what was in it and who could read it. */
type Spot = { path: string; real: string; bytes?: Buffer; mode?: number };
/** The same before and after a missing folder is made. Without `native`, .. behind a link
 * would mean the folder that has the link. */
const placeOf = (path: string): string =>
  existsSync(path)
    ? realpathSync.native(path)
    : join(placeOf(dirname(path)), basename(path));
function look(path: string): Spot {
  const real = placeOf(path);
  if (!lstatSync(path, { throwIfNoEntry: false })) {
    return { path, real };
  }
  const mode = statSync(real).mode & 0o7777;
  return { path, real, mode, bytes: readFileSync(real) };
}
/** Throws if the file cannot be replaced. A file that is read only stays as it is, even if
 * its folder would let us put another one there. */
function writable({ real, bytes }: Spot) {
  if (bytes) {
    accessSync(real, constants.W_OK);
  }
  const folder = dirname(real);
  accessSync(
    existsSync(folder) ? folder : dirname(folder),
    constants.W_OK | constants.X_OK,
  );
}
/** Paths and our own words, without what could act on the terminal. */
const printable = (text: string) =>
  text.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");
const say = (...lines: Array<string>) =>
  void process.stdout.write(`${lines.join("\n")}\n`);
function refuse(...lines: Array<string>) {
  process.stderr.write(`${lines.join("\n")}\n`);
  process.exitCode = 1;
}
const indented = (text: string) => text.replaceAll(/^/gmu, "  ");

function copyCommand(target: string) {
  const windows = process.platform === "win32";
  if (
    printable(target) !== target ||
    (checkoutLauncher && printable(icon) !== icon)
  ) {
    const which = checkoutLauncher
      ? printable(icon)
      : "that pi-hand icon prints";
    return `Copy the file ${which} to ${printable(target)}.`;
  }
  const quote = windows ? quotePowerShell : quotePosix;
  // The command may be missing, or another version.
  const own = checkoutLauncher && quote(icon);
  const folder = quote(dirname(target));
  return windows
    ? `New-Item -ItemType Directory -Force ${folder}; Copy-Item ${own ?? "(pi-hand icon)"} ${quote(target)}`
    : `mkdir -p ${folder} && cp ${own ?? '"$(pi-hand icon)"'} ${quote(target)}`;
}
/** What is still to do, for a user who does it without us, if we know what is in the file. */
function byHand({ programs, edit, copy, target }: Plan) {
  if (!edit.text) {
    return [`Repair that, then run ${command} again.`];
  }
  const path = printable(programs.path);
  const own = `your own entry "${program.key}" in ${path}:`;
  const where = {
    file: `make ${path} with this in it:`,
    top: `add this to the object in ${path}:`,
    programs: `add this under "programs" in ${path}:`,
    entry: `add this to ${own}`,
    run: `put this in place of "run" in ${own}`,
  }[edit.place];
  const text =
    edit.place === "file"
      ? edit.text
      : edit.place === "top"
        ? programsText(program)
        : edit.added;
  const over = copy?.spot.bytes ? " over the picture that is there" : "";
  return [
    "",
    "To do it yourself:",
    ...(edit.added ? ["", where, "", indented(text)] : []),
    ...(target
      ? ["", `copy the icon${over}:`, "", indented(copyCommand(target))]
      : []),
  ];
}
function reason(error: unknown, path: string, known = true) {
  const code = String(field(error, "code") ?? error);
  const where = printable(String(field(error, "path") ?? path));
  if (known && ["EACCES", "EPERM", "EROFS"].includes(code)) {
    return `${where} cannot be changed (${code}). If a tool such as NixOS or Home Manager makes it, add the entry there.`;
  }
  return code === "ENOENT"
    ? `${where} is missing, or a link to it leads nowhere (ENOENT).`
    : `${where} could not be read or written (${code}).`;
}

/** A file to write, and what it gets. */
type Job = { spot: Spot; data: Uint8Array | string };
type Plan = {
  programs: Spot;
  edit: Edit;
  /** Where the icon goes, unless it is there or the user has another. */
  target?: string;
  copy?: Job;
  /** Why none of this is possible. */
  problem?: string;
};
/** A byte order mark stays, and JSON.parse refuses it. */
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** What to change, or why that is not possible. Writes nothing. */
function planned(home: string): Plan {
  const path = join(home, "programs.json");
  const plan: Plan = { programs: { path, real: path }, edit: blank };
  try {
    plan.programs = look(path);
    const { bytes } = plan.programs;
    plan.edit = addEntry(bytes && utf8.decode(bytes), program);
    const { problem, added, icon: whose } = plan.edit;
    if (problem) {
      return { ...plan, problem: `${printable(path)}: ${problem}.` };
    }
    if (whose !== "other") {
      plan.target = join(home, iconPath);
      const data = readFileSync(icon);
      const spot = look(plan.target);
      // If the user's own entry names it, a picture that is there is theirs.
      if (spot.bytes && (whose === "named" || spot.bytes.equals(data))) {
        plan.target = undefined;
      } else {
        plan.copy = { spot, data };
        writable(spot);
      }
    }
    if (added) {
      writable(plan.programs);
    }
  } catch (error) {
    plan.problem = reason(error, path, !!plan.edit.text);
  }
  return plan;
}

/** One of the two files, and where a link leads. */
function named(does: string, { path, real }: Spot) {
  const line = `  ${does} ${printable(path)}`;
  return real === path
    ? [line]
    : [line, `    which is really ${printable(real)}`];
}
function changes({ programs, edit, copy }: Plan) {
  const lines = [`This puts ${name} into the + menu of the herdr app:`, ""];
  if (copy) {
    lines.push(
      `  Copy the icon ${printable(icon)}`,
      ...named("to", copy.spot),
      ...(copy.spot.bytes
        ? ["    A different picture is there. It will be replaced."]
        : []),
      "",
    );
  }
  if (edit.from !== undefined) {
    lines.push(
      ...named("Change", programs),
      `    in your own entry ${program.key}, only the folder that it starts`,
      "",
      `    from ${printable(edit.from)}`,
      `    to   ${printable(program.folder ?? "")}`,
      "",
    );
  } else if (edit.added) {
    lines.push(
      ...named(programs.bytes ? "Add to" : "Create", programs),
      ...(edit.place === "entry"
        ? [`    in your own entry ${program.key}, which keeps what it has`]
        : []),
      "",
      indented(indented(edit.added)),
      "",
    );
  }
  return lines;
}
/** Anything but yes, also Ctrl+C or the end of the input, is a no. */
async function agreed() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise<boolean>((done) => {
      rl.once("close", () => done(false));
      rl.once("SIGINT", () => done(false));
      rl.question("Type yes to do this, or Enter to cancel: ", (answer) =>
        done(["y", "yes"].includes(answer.trim().toLowerCase())),
      );
    });
  } finally {
    rl.close();
  }
}

/** What takes back one step, and what to say if it cannot. */
type Undo = [back: () => void, left: string];
/** Writes a new file next to the old one, which others can read only once it is complete. */
function written({ spot, data }: Job, undo: Array<Undo>) {
  const folder = dirname(spot.real);
  if (mkdirSync(folder, { recursive: true })) {
    undo.push([() => rmdirSync(folder), `A new folder is left: ${folder}`]);
  }
  const next = join(folder, `.${basename(spot.real)}.${randomUUID()}`);
  const file = openSync(`${next}.tmp`, "wx", 0o600);
  const drop = () => rmSync(`${next}.tmp`, { force: true });
  undo.push([drop, `A temporary file is left: ${next}.tmp`]);
  try {
    writeFileSync(file, data);
    fchmodSync(file, spot.mode ?? 0o666 & ~process.umask());
  } finally {
    closeSync(file);
  }
  return { ...spot, next: `${next}.tmp`, old: `${next}.old` };
}
/** Says what it could not take back. */
const takeBack = (undo: ReadonlyArray<Undo>) =>
  undo.toReversed().flatMap(([back, left]) => {
    try {
      back();
      return [];
    } catch {
      return [printable(left)];
    }
  });
/** All files or none. Once all are written, only renames are left. The last file is never
 * missing. One before it goes aside first, so that it can come back without being written. */
function carryOut(home: string, plan: Plan) {
  const { programs, edit, copy } = plan;
  const entry = edit.added ? [{ spot: programs, data: edit.text }] : [];
  const undo: Array<Undo> = [];
  const aside: Array<Undo> = [];
  try {
    const files = [...(copy ? [copy] : []), ...entry].map((job) =>
      written(job, undo),
    );
    // As late as possible: a large file takes a while to write.
    if (!isDeepStrictEqual(planned(home), plan)) {
      const why = "Something has changed in the meantime. Try again.";
      return { why, left: takeBack(undo) };
    }
    for (const [at, { real, next, old, bytes }] of files.entries()) {
      if (bytes && at < files.length - 1) {
        renameSync(real, old);
        undo.push([() => renameSync(old, real), `Your old file is now ${old}`]);
        aside.push([() => rmSync(old), `The old file is left: ${old}`]);
      }
      renameSync(next, real);
      if (!bytes) {
        undo.push([() => rmSync(real), `A new file is left: ${real}`]);
      }
    }
  } catch (error) {
    // The first error is the one to show.
    const steps = byHand(plan);
    return { why: reason(error, home), steps, left: takeBack(undo) };
  }
  return { left: takeBack(aside) };
}
function finish(home: string, plan: Plan) {
  const { why, steps = [], left } = carryOut(home, plan);
  const kept = left.length ? "This failed." : "Nothing was changed.";
  return why
    ? refuse(`${kept} ${why}`, ...left, ...steps)
    : say(`Done. ${name} is in the + menu of the herdr app.`, ...left);
}

function already({ programs }: Plan) {
  const starts = program.folder && ` and starts ${printable(program.folder)}`;
  return `${name} is already in ${printable(programs.path)}${starts ?? ""}. Nothing was changed.`;
}
/** Reports by itself. */
export async function setupHerdr() {
  const home = resolve(
    process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app"),
  );
  if (!statSync(home, { throwIfNoEntry: false })?.isDirectory()) {
    return refuse(
      `Nothing was changed: there is no folder ${printable(home)}.`,
      "Run this on the computer where the herdr app runs, after its first start.",
    );
  }
  const plan = planned(home);
  const { edit, copy, problem } = plan;
  if (!problem && !edit.added && !copy) {
    return say(already(plan));
  }
  if (problem || !process.stdin.isTTY || !process.stdout.isTTY) {
    const why = problem ?? "The question before that needs a terminal.";
    return refuse(`Nothing was changed. ${why}`, ...byHand(plan));
  }
  say(...changes(plan));
  if (!(await agreed())) {
    return say("Cancelled. Nothing was changed.");
  }
  // Ctrl+C has to wait until the files are done. Nothing comes after them, so this stays:
  // without it, Bun would still act on one that came before.
  process.on("SIGINT", () => {});
  return finish(home, plan);
}
