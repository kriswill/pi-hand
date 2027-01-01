// `ph icon` and `ph setup herdr`. The herdr app has no command that adds an entry to its +
// menu, so this changes its programs.json, after a question. It never starts the app.
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { field } from "../src/values.ts";
import { addEntry, entryText, iconPath } from "./herdr-programs.ts";
import type { Edit } from "./herdr-programs.ts";
import { root } from "./layout.ts";
import { quotePosix, quotePowerShell } from "./platform.ts";

/** The picture for menus and docks, in every kind of install. */
export const icon = join(root, "media/pi-hand-icon-256.png");

/** A file, where its links lead, and what was in it. */
type Spot = { path: string; real: string; bytes?: Buffer };
function look(path: string): Spot {
  if (!lstatSync(path, { throwIfNoEntry: false })) {
    const folder = dirname(path);
    const real = existsSync(folder) ? realpathSync(folder) : folder;
    return { path, real: join(real, basename(path)) };
  }
  const real = realpathSync(path);
  return { path, real, bytes: readFileSync(real) };
}
const same = (a: Spot, b: Spot) =>
  a.real === b.real &&
  (a.bytes && b.bytes ? a.bytes.equals(b.bytes) : a.bytes === b.bytes);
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
/** In one step: a reader finds the old file or the new one. */
function replace(
  { real, bytes }: Spot,
  data: Uint8Array | string,
  ready = () => {},
) {
  const next = join(dirname(real), `.${basename(real)}.${process.pid}.tmp`);
  writeFileSync(next, data, { flag: "wx" });
  try {
    if (bytes) {
      chmodSync(next, statSync(real).mode);
    }
    ready();
    renameSync(next, real);
  } catch (error) {
    rmSync(next, { force: true });
    throw error;
  }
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
  if (printable(target) !== target) {
    return `Copy the file that pi-hand icon prints to ${printable(target)}.`;
  }
  const quote = windows ? quotePowerShell : quotePosix;
  const folder = quote(dirname(target));
  return windows
    ? `New-Item -ItemType Directory -Force ${folder}; Copy-Item (pi-hand icon) ${quote(target)}`
    : `mkdir -p ${folder} && cp "$(pi-hand icon)" ${quote(target)}`;
}
const byHand = (home: string) => [
  'To do it yourself, add this under "programs" in programs.json:',
  "",
  indented(entryText),
  "",
  "and copy the icon:",
  "",
  indented(copyCommand(join(home, iconPath))),
];
function reason(error: unknown, path: string) {
  const code = String(field(error, "code") ?? error);
  const where = printable(String(field(error, "path") ?? path));
  if (["EACCES", "EPERM", "EROFS"].includes(code)) {
    return `${where} cannot be changed (${code}). If a tool such as NixOS or Home Manager makes it, add the entry there.`;
  }
  return code === "ENOENT"
    ? `${where} is missing, or a link to it leads nowhere (ENOENT).`
    : `${where} could not be read or written (${code}).`;
}

type Plan = {
  programs: Spot;
  edit: Exclude<Edit, { problem: string }>;
  /** The icon, if it has to be copied. */
  copy?: { picture: Spot; image: Buffer };
};
/** The text, if these bytes are text. */
function decoded(bytes: Buffer) {
  try {
    // A byte order mark stays, and JSON.parse refuses it.
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return undefined;
  }
}
/** What to change, or why that is not possible. Writes nothing. */
function planned(home: string): Plan | { problem: string } {
  const path = join(home, "programs.json");
  const target = join(home, iconPath);
  try {
    const programs = look(path);
    const text = programs.bytes && decoded(programs.bytes);
    const edit: Edit =
      programs.bytes && text === undefined
        ? { problem: "it is not UTF-8 text" }
        : addEntry(text);
    if ("problem" in edit) {
      return { problem: `${printable(path)}: ${edit.problem}.` };
    }
    if (edit.added) {
      writable(programs);
    }
    if (edit.icon === "other") {
      return { programs, edit };
    }
    const image = readFileSync(icon);
    const picture = look(target);
    // If the user's own entry names it, a picture that is there is theirs.
    if (
      picture.bytes &&
      (edit.icon === "named" || picture.bytes.equals(image))
    ) {
      return { programs, edit };
    }
    writable(picture);
    return { programs, edit, copy: { picture, image } };
  } catch (error) {
    return { problem: reason(error, path) };
  }
}

/** One of the two files, and where a link leads. */
function named(does: string, { path, real }: Spot) {
  const line = `  ${does} ${printable(path)}`;
  return real === path
    ? [line]
    : [line, `    which is really ${printable(real)}`];
}
function changes({ programs, edit, copy }: Plan) {
  const lines = ["This puts pi-hand into the + menu of the herdr app:", ""];
  if (copy) {
    lines.push(
      `  Copy the icon ${printable(icon)}`,
      ...named("to", copy.picture),
      ...(copy.picture.bytes
        ? ["    A different picture is there. It will be replaced."]
        : []),
      "",
    );
  }
  if (edit.added) {
    lines.push(
      ...named(programs.bytes ? "Add to" : "Create", programs),
      ...(edit.added === entryText
        ? []
        : ["    in your own entry pi-hand, which keeps what it has"]),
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
        done(/^y(?:es)?$/iu.test(answer.trim())),
      );
    });
  } finally {
    rl.close();
  }
}

class Changed extends Error {
  static is(value: unknown): value is Changed {
    return (
      typeof value === "object" &&
      value !== null &&
      Object.prototype.isPrototypeOf.call(this.prototype, value)
    );
  }
}
function unchanged(...spots: Array<Spot>) {
  for (const spot of spots) {
    if (!same(look(spot.path), spot)) {
      throw new Changed(
        `${printable(spot.path)} has changed in the meantime. Nothing was changed. Try again.`,
      );
    }
  }
}
/** Copies the icon. What comes back takes that back. */
function place({ picture, image }: NonNullable<Plan["copy"]>) {
  const folder = dirname(picture.real);
  const made = !existsSync(folder);
  mkdirSync(folder, { recursive: true });
  const undo = () => {
    if (picture.bytes) {
      replace({ ...picture, bytes: image }, picture.bytes);
    } else {
      rmSync(picture.real, { force: true });
    }
    if (made) {
      rmdirSync(folder);
    }
  };
  try {
    replace(picture, image);
  } catch (error) {
    if (made) {
      rmdirSync(folder);
    }
    throw error;
  }
  return undo;
}
/** Both files or none. The icon is there before the app can read the entry. */
function carryOut({ programs, edit, copy }: Plan) {
  const all = copy ? [programs, copy.picture] : [programs];
  unchanged(...all);
  const undo = copy ? place(copy) : () => {};
  if (!edit.added) {
    return;
  }
  try {
    replace(programs, edit.text, () => unchanged(programs));
  } catch (error) {
    undo();
    throw error;
  }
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
  if ("problem" in plan) {
    return refuse(`Nothing was changed. ${plan.problem}`, "", ...byHand(home));
  }
  if (!plan.edit.added && !plan.copy) {
    return say(
      `pi-hand is already in ${printable(plan.programs.path)}. Nothing was changed.`,
    );
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return refuse(
      "Nothing was changed: the question before that needs a terminal.",
      "",
      ...byHand(home),
    );
  }
  say(...changes(plan));
  if (!(await agreed())) {
    return say("Cancelled. Nothing was changed.");
  }
  try {
    carryOut(plan);
  } catch (error) {
    return refuse(
      ...(Changed.is(error)
        ? [error.message]
        : [
            `Nothing was changed. ${reason(error, plan.programs.path)}`,
            "",
            ...byHand(home),
          ]),
    );
  }
  return say("Done. pi-hand is in the + menu of the herdr app.");
}
