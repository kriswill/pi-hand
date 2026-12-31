// Whether there is an image on the clipboard, for a hint when the user comes back.
import { createHash } from "node:crypto";
import { findProgram, remote } from "./wasm-env.ts";
import { output } from "./wasm-picture.ts";

// The kinds of what is there, and a number that grows with every change. Not what it is.
const pasteboard = `ObjC.import("AppKit");
const board = $.NSPasteboard.generalPasteboard;
[board.changeCount, ...ObjC.deepUnwrap(board.types)].join("\\n");`;

/** `types` has one on each line. Ctrl+V takes text first, so with text there is no hint. */
export function stampOf(types: string) {
  const image =
    /^(?:image\/(?:png|jpeg|webp|gif)|public\.(?:png|tiff|jpeg))$/mu;
  const text = /^(?:text\/plain|UTF8_STRING|public\.utf8-plain-text)/mu;
  return image.test(types) && !text.test(types) ? types.trim() : "";
}
/** One image from the next, as far as the system tells them apart. Empty without one, or if
 * Ctrl+V would look at another computer. */
export async function imageStamp(signal: AbortSignal) {
  const { DISPLAY, HC_TERMINAL_ID, WAYLAND_DISPLAY } = process.env;
  const said = async (program: string | undefined, args: Array<string>) =>
    program ? stampOf((await output(program, args, signal)).toString()) : "";
  if (remote() || HC_TERMINAL_ID) {
    return "";
  }
  if (WAYLAND_DISPLAY) {
    return said(findProgram("wl-paste"), ["--list-types"]);
  }
  if (process.platform === "darwin") {
    const script = ["-l", "JavaScript", "-e", pasteboard];
    return said("/usr/bin/osascript", script);
  }
  if (process.platform === "win32") {
    // Only Pi's helper knows, and it gives all of the image.
    const { getNativeClipboard } = await import("@earendil-works/pi-tui");
    const board = getNativeClipboard();
    const image = (await board?.getText())
      ? undefined
      : await board?.getImage();
    return image ? createHash("sha256").update(image).digest("hex") : "";
  }
  const targets = ["-selection", "clipboard", "-t", "TARGETS", "-o"];
  return DISPLAY ? said(findProgram("xclip"), targets) : "";
}
