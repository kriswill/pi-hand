// Pictures for the prompt: a file, or the clipboard. Agrees with
// blood/client/image_file.blood.
import { execFile, spawn } from "node:child_process";
import { access, constants } from "node:fs/promises";
import { join } from "node:path";
import {
  attachment,
  imageBytes,
  imageProblem,
  maxImageBytes,
} from "../src/local-image.ts";
import { searched } from "../tui/at-files.ts";
import { cleanEnv, remote } from "./wasm-env.ts";

type Picture = { data: string; mimeType: string };
const noPicture =
  "No supported clipboard image (up to 10 MiB). Try /image PATH.";

/** Never a program of the project. */
async function find(name: string) {
  const windows = process.platform === "win32";
  for (const folder of searched(
    process.cwd(),
    process.env.PATH ?? "",
    windows,
  )) {
    const file = join(folder, name);
    const runs = await access(file, constants.X_OK).then(
      () => true,
      () => false,
    );
    if (runs) {
      return file;
    }
  }
  return;
}
function output(program: string, args: Array<string>, signal: AbortSignal) {
  return new Promise<Buffer>((resolve, reject) => {
    execFile(
      program,
      args,
      {
        signal,
        encoding: "buffer",
        env: cleanEnv(),
        killSignal: "SIGKILL",
        maxBuffer: maxImageBytes,
        timeout: 5000,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}
/** Only when the user asks for it. Never text instead. */
async function clipboard(signal: AbortSignal): Promise<Picture> {
  // A Wayland session counts on any system.
  const paste = process.env.WAYLAND_DISPLAY && (await find("wl-paste"));
  if (paste) {
    const type = ["--no-newline", "--type", "image/png"];
    return imageBytes(await output(paste, type, signal));
  }
  if (remote()) {
    throw Error("The clipboard is on another computer");
  }
  const { getNativeClipboard } = await import("@earendil-works/pi-tui");
  const bytes = await getNativeClipboard()?.getImage();
  if (!bytes) {
    throw Error("No picture there");
  }
  if (bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    return imageBytes(bytes);
  }
  const { clipboardPng } = await import("../tui/bitmap.ts");
  return imageBytes(clipboardPng(bytes, maxImageBytes));
}
/** Gives a program its input. Some leave a process behind that holds the clipboard, so it
 * is not ended with the client. */
function fed(program: string, args: Array<string>, input: Buffer) {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const child = spawn(program, args, {
    env: cleanEnv(),
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
    timeout: 5000,
  });
  child.once("error", () => resolve(false));
  child.stdin.once("error", () => resolve(false));
  child.once("exit", (code) => resolve(code === 0));
  child.stdin.end(input);
  return promise;
}
type Way = { program: string; args: Array<string>; script?: boolean };
/** The clipboards of this desktop, the likeliest first. A Wayland session has its own on any
 * system, and then no other is touched. */
export function clipboards({
  env,
  platform,
}: Pick<NodeJS.Process, "env" | "platform"> = process): Array<Way> {
  const type = "image/png";
  const x11 = {
    program: "xclip",
    args: ["-selection", "clipboard", "-t", type, "-i"],
  };
  const others = env.DISPLAY ? [x11] : [];
  if (platform === "win32") {
    return [];
  }
  if (env.WAYLAND_DISPLAY) {
    return [{ program: "wl-copy", args: ["--type", type] }, ...others];
  }
  return platform === "darwin"
    ? [{ program: "/usr/bin/osascript", args: ["-"], script: true }]
    : others;
}
/** Puts a PNG on the clipboard of this computer. */
export async function copyPicture(png: Uint8Array) {
  if (remote() || !png.length) {
    return false;
  }
  for (const { program, args, script } of clipboards()) {
    const file = program.startsWith("/") ? program : await find(program);
    const input = script
      ? `set the clipboard to «data PNGf${Buffer.from(png).toString("hex")}»\n`
      : png;
    if (file && (await fed(file, args, Buffer.from(input)))) {
      return true;
    }
  }
  return false;
}
/** The picture in a file, or in the clipboard if none is named. Fails with what to tell
 * the user. `said` is how they wrote it. */
export async function picture(path: string, said: string, signal: AbortSignal) {
  try {
    return path ? attachment(path) : await clipboard(signal);
  } catch (error) {
    throw Error(path ? imageProblem(error, said) : noPicture, { cause: error });
  }
}
