// Whether there is an image on the clipboard, for a hint when the user comes back.
import { field } from "../src/values.ts";
import { findProgram, remote } from "./wasm-env.ts";
import { output } from "./wasm-picture.ts";

// The kinds of what is there, and a number that grows with every change. Not what it is.
const pasteboard = `ObjC.import("AppKit");
const board = $.NSPasteboard.generalPasteboard;
[board.changeCount, ...ObjC.deepUnwrap(board.types)].join("\\n");`;

/** `types` has one on each line. Ctrl+V takes text first, so with text there is no hint. */
export function stampOf(types: string) {
  const image = /^(?:image\/png|public\.(?:png|tiff))$/mu;
  const text = /^(?:text\/plain|UTF8_STRING|public\.utf8-plain-text)/mu;
  return image.test(types) && !text.test(types) ? types.trim() : "";
}
/** One image from the next, as far as the system tells them apart. Empty without one, or if
 * Ctrl+V would look at another computer. Windows is not asked: see blood/client/notice.blood. */
export async function imageStamp(signal: AbortSignal) {
  const { DISPLAY, HC_TERMINAL_ID, WAYLAND_DISPLAY, XDG_CURRENT_DESKTOP } =
    process.env;
  async function said(program: string | undefined, args: Array<string>) {
    try {
      const types = program ? await output(program, args, signal) : "";
      return stampOf(types.toString());
    } catch (error) {
      // So these programs say that there is nothing at all.
      if (field(error, "code") === 1) {
        return "";
      }
      throw error;
    }
  }
  if (remote() || HC_TERMINAL_ID) {
    return "";
  }
  if (WAYLAND_DISPLAY) {
    // Some versions of GNOME let a program look only with a window of its own, which would take
    // the focus from the terminal.
    if (/gnome/iu.test(XDG_CURRENT_DESKTOP ?? "")) {
      return "";
    }
    return said(findProgram("wl-paste"), ["--list-types"]);
  }
  if (process.platform === "darwin") {
    const script = ["-l", "JavaScript", "-e", pasteboard];
    return said("/usr/bin/osascript", script);
  }
  const targets = ["-selection", "clipboard", "-t", "TARGETS", "-o"];
  return DISPLAY ? said(findProgram("xclip"), targets) : "";
}
