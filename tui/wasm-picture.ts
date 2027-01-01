// Pictures for the prompt, from a file or the clipboard, and pictures and text for clipboards.
import { execFile, spawn } from "node:child_process";
import { delimiter } from "node:path";
import {
  attachment,
  imageBytes,
  imageProblem,
  maxImageBytes,
} from "../src/local-image.ts";
import type { JsonObject } from "../src/values.ts";
import { cleanEnv, findProgram, remote, trustedFolders } from "./wasm-env.ts";

type Picture = { data: string; mimeType: string };
const noPicture =
  "No supported clipboard image (up to 10 MiB). Try /image PATH.";

export function output(
  program: string,
  args: Array<string>,
  signal: AbortSignal,
  { env = herdrEnv(), timeout = 5000 } = {},
) {
  return new Promise<Buffer>((resolve, reject) => {
    execFile(
      program,
      args,
      {
        signal,
        encoding: "buffer",
        env,
        killSignal: "SIGKILL",
        maxBuffer: maxImageBytes,
        timeout,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}
/** Only when the user asks for it. Never text instead. */
async function clipboard(signal: AbortSignal): Promise<Picture> {
  // A Wayland session counts on any system.
  const paste = process.env.WAYLAND_DISPLAY && findProgram("wl-paste");
  if (paste) {
    const type = ["--no-newline", "--type", "image/png"];
    return imageBytes(await output(paste, type, signal));
  }
  if (remote()) {
    throw Error("The clipboard is on another computer");
  }
  const bytes = await (await native())?.getImage();
  if (!bytes) {
    throw Error("No picture there");
  }
  if (bytes[0] !== 0x42 || bytes[1] !== 0x4d) {
    return imageBytes(bytes);
  }
  const { clipboardPng } = await import("./bitmap.ts");
  return imageBytes(clipboardPng(bytes, maxImageBytes));
}
async function native() {
  const { getNativeClipboard } = await import("@earendil-works/pi-tui");
  return getNativeClipboard();
}
/** The text on the clipboard of this computer, or nothing. */
async function words(signal: AbortSignal) {
  // herdr keeps Ctrl+V for pictures. If it lets it through, the user's own clipboard may be
  // at another computer, and the text here is not what they mean.
  if (remote() || process.env.HC_TERMINAL_ID) {
    return "";
  }
  const paste = process.env.WAYLAND_DISPLAY && findProgram("wl-paste");
  if (paste) {
    const types = (await output(paste, ["--list-types"], signal)).toString();
    const text = ["--no-newline", "--type", "text"];
    return /^text\/plain/mu.test(types)
      ? (await output(paste, text, signal)).toString()
      : "";
  }
  const xclip = process.env.DISPLAY && findProgram("xclip");
  if (xclip && process.platform === "linux") {
    return (
      await output(xclip, ["-selection", "clipboard", "-o"], signal)
    ).toString();
  }
  return (await (await native())?.getText()) ?? "";
}
/** What Ctrl+V means: the text, or the picture. Programs that copy a table add a picture of
 * it, and browsers add the address of a picture. */
export async function pasted(pictures: boolean, signal: AbortSignal) {
  // The client refuses more than a megabyte, and need not get all of it for that.
  const text = (await words(signal).catch(() => "")).slice(0, 1_048_577);
  const address = /^\s*(?:https?|file|data):\S*\s*$/u.test(text);
  if (!pictures || (text.trim() && !address)) {
    return text ? { text } : undefined;
  }
  try {
    return await clipboard(signal);
  } catch (error) {
    if (text) {
      return { text };
    }
    throw Error(noPicture, { cause: error });
  }
}
/** herdr's program. What we ask is not about the terminal that this runs in. */
const herdr = () => findProgram("hc") ?? findProgram("herdr-core");
function herdrEnv() {
  const { HC_TERMINAL_ID: _, ...env } = cleanEnv();
  return env;
}
/** The computers that herdr knows, as it says it. */
export async function machines(signal: AbortSignal) {
  const program = herdr();
  return program
    ? (await output(program, ["machine", "ls"], signal)).toString()
    : "";
}
/** Asks all of them at once whether they can take a picture. An empty name is this computer,
 * and an empty answer is none in time. */
export function askMachines(
  { names, probe, patience }: JsonObject,
  signal: AbortSignal,
) {
  if (!Array.isArray(names) || typeof probe !== "string") {
    return Promise.resolve([]);
  }
  const limit = typeof patience === "number" ? patience : 1500;
  // The script finds its programs there.
  const PATH = trustedFolders().join(delimiter);
  const env = herdrEnv();
  const there = ["exec", "--timeout", "3", "--on"];
  return Promise.all(
    names.map(async (name) => {
      const run = ["-c", probe];
      const program = name ? herdr() : findProgram("sh");
      const args = name ? [...there, String(name), "--", "sh", ...run] : run;
      return program
        ? await output(program, args, signal, {
            timeout: limit,
            env: name ? env : { ...env, PATH },
          }).then(
            (said) => said.toString().trim(),
            () => "",
          )
        : "";
    }),
  );
}
/** Puts a PNG on the clipboard of a computer that herdr knows. `hold` runs there: see
 * blood/client/machines.blood. */
export async function holdThere(
  machine: string,
  hold: string,
  png: Uint8Array,
) {
  const program = herdr();
  if (!program || !hold || !png.length) {
    return false;
  }
  const run = ["exec", "-i", "--timeout", "15", "--on", machine];
  const args = [...run, "--", "sh", "-c", hold, "sh", String(png.length)];
  return fed(program, args, Buffer.from(png), herdrEnv(), 20_000);
}
/** Gives a program its input. Some leave a process behind that holds the clipboard, so it
 * is not ended with the client. */
function fed(
  program: string,
  args: Array<string>,
  input: Buffer,
  env: NodeJS.ProcessEnv = cleanEnv(),
  timeout = 5000,
) {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const child = spawn(program, args, {
    env,
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
    timeout,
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
/** Puts text on the clipboard of a Linux desktop. */
export async function copyWords(text: string) {
  const { DISPLAY, WAYLAND_DISPLAY } = process.env;
  const x11: Array<Way> = [
    { program: "xclip", args: ["-selection", "clipboard"] },
    { program: "xsel", args: ["--clipboard", "--input"] },
  ];
  const wayland: Array<Way> = [{ program: "wl-copy", args: [] }];
  const ways = (WAYLAND_DISPLAY ? wayland : []).concat(DISPLAY ? x11 : []);
  for (const { program, args } of ways) {
    const file = findProgram(program);
    if (file && (await fed(file, args, Buffer.from(text)))) {
      return true;
    }
  }
  return false;
}
/** Puts a PNG on the clipboard of this computer. */
export async function copyPicture(png: Uint8Array) {
  if (remote() || !png.length) {
    return false;
  }
  for (const { program, args, script } of clipboards()) {
    const file = program.startsWith("/") ? program : findProgram(program);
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
