import type { EventEmitter } from "node:events";
import { clipboardPng } from "./bitmap.ts";
import { drivePath } from "./platform.ts";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  getNativeClipboard,
  matchesKey,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type { Component } from "@earendil-works/pi-tui";
import { imageBytes, maxImageBytes } from "./input.ts";
import { paint } from "./view.ts";

// Windows Terminal intercepts Ctrl+V. A bitmap produces an empty bracketed
// paste followed by the enhanced Ctrl+V release. Neither alone is consent.
export function windowsPaste(
  wt = process.platform === "win32" && !!process.env.WT_SESSION,
) {
  let until = -1;
  return (data: string, eligible: boolean, now = performance.now()) => {
    const paired = eligible && now <= until && data === "\u001b[118;5:3u";
    until =
      wt && eligible && data === "\u001b[200~\u001b[201~" ? now + 500 : -1;
    return paired;
  };
}

// Only an explicit image-paste gesture reads the clipboard. Never fall back to text.
// A Wayland session with wl-paste is honoured on any platform, not only Linux.
export async function clipboardImage(signal: AbortSignal) {
  if (
    typeof Bun !== "undefined" &&
    process.env.WAYLAND_DISPLAY &&
    Bun.which("wl-paste")
  ) {
    const { stdout } = await promisify(execFile)(
      "wl-paste",
      ["--no-newline", "--type", "image/png"],
      { signal, encoding: "buffer", maxBuffer: maxImageBytes, timeout: 3000 },
    );
    return imageBytes(stdout);
  }
  const bytes = await getNativeClipboard()?.getImage();
  if (!bytes) {
    throw Error("No clipboard image");
  }
  signal.throwIfAborted();
  return imageBytes(
    bytes[0] === 0x42 && bytes[1] === 0x4d
      ? clipboardPng(bytes, maxImageBytes)
      : bytes,
  );
}

// Recognize a whole terminal paste, not typed paths, /image arguments or snippets.
// Parsing never touches the filesystem. Escaped spaces are common in file drops.
export function pastedImage(
  data: string,
  windows = process.platform === "win32",
) {
  if (!data.startsWith("\u001b[200~") || !data.endsWith("\u001b[201~")) {
    return;
  }
  const raw = data.slice(6, -6);
  if (raw.length > 4096 || /[\p{Cs}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(raw)) {
    return;
  }
  let path = raw.trim();
  if (/^(['"]).*\1$/.test(path)) {
    path = path.slice(1, -1);
  }
  if (/^\/[^/\s]+\s/.test(path)) {
    return;
  } // e.g. /image pixel.png
  if (path.startsWith("file:///")) {
    if (/[?#]/.test(path)) {
      return;
    }
    try {
      path = fileURLToPath(path);
    } catch {
      return;
    }
  } else if (!windows) {
    path = path.replaceAll(String.raw`\ `, " ");
  }
  return imageCandidate(windows, path, raw);
}
function imageCandidate(windows: boolean, path: string, raw: string) {
  if (windows && !drivePath(path) && !/^\.\.?[\\/][^:]+$/.test(path)) {
    return;
  }
  if (!windows && !/^(?:\/|\.\.?\/).+/.test(path)) {
    return;
  }
  if (
    !/\.(?:png|jpe?g|webp|gif)$/i.test(path) ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|\s(?:\/|file:)/u.test(path)
  ) {
    return;
  }
  return { raw, path };
}

/** Whether a paste has begun and not ended, from the bytes of the terminal. */
export function openPaste(
  input: Pick<EventEmitter, "on" | "off"> = process.stdin,
) {
  let active = false;
  let tail = "";
  const look = (data: unknown) => {
    const text = tail + String(data);
    const starts = text.lastIndexOf("\u001b[200~");
    const ends = text.lastIndexOf("\u001b[201~");
    if (starts !== ends) {
      active = starts > ends;
    }
    // Either can come in two pieces.
    tail = text.slice(-5);
  };
  input.on("data", look);
  return {
    get active() {
      return active;
    },
    stop: () => void input.off("data", look),
  };
}

// A path is not image data. Require a second, distinct gesture with the entire
// path on screen; never interpret Enter, ordinary typing or pasted keys as consent.
export function pasteChoice(size: () => { columns: number; rows: number }) {
  let candidate: ReturnType<typeof pastedImage>;
  let local: ((path: string) => void) | undefined;
  const display = pathPanel(
    size,
    () => candidate,
    () => !!local,
  );
  function cancel() {
    local = undefined;
    candidate = undefined;
    display.clear();
  }
  return {
    panel: display.panel,
    cancel,
    get active() {
      return !!candidate;
    },
    preview(path: string, load: (path: string) => void) {
      cancel();
      if (
        !path ||
        path.length > 4096 ||
        /[\p{Cs}\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path)
      ) {
        return false;
      }
      candidate = { path, raw: "" };
      local = load;
      return true;
    },
    offer(data: string) {
      cancel();
      candidate = pastedImage(data);
      return !!candidate;
    },
    handle(
      key: string,
      attach: (path: string) => void,
      insert: (s: string) => void,
    ) {
      const current = candidate;
      if (!current) {
        return;
      }
      if (matchesKey(key, "escape") || matchesKey(key, "ctrl+c")) {
        return cancel();
      }
      if (!display.visible()) {
        return;
      }
      acceptPath(key, current, local, cancel, attach, insert);
    },
  };
}

function pathPanel(
  size: () => { columns: number; rows: number },
  current: () => ReturnType<typeof pastedImage>,
  preview: () => boolean,
) {
  let shown = false;
  let width = 0,
    height = 0;
  const panel: Component = {
    invalidate() {
      shown = false;
    },
    render(w) {
      shown = false;
      const candidate = current(),
        local = preview();
      if (!candidate || w < 4) {
        return [];
      }
      const lines = pathLines(candidate.path, local, w);
      width = w;
      height = size().rows;
      if (
        lines.length > size().rows ||
        lines.some((line) => visibleWidth(line) > w)
      ) {
        return wrapTextWithAnsi("Resize to review path. Esc cancels.", w).slice(
          0,
          size().rows,
        );
      }
      shown = true;
      return lines.map((line) => paint("accent", line));
    },
  };
  return {
    panel,
    clear() {
      shown = false;
    },
    visible() {
      return shown && size().columns === width && size().rows === height;
    },
  };
}

function pathLines(path: string, local: boolean, w: number) {
  // Percent-escape spaces, percent signs, backslashes and non-ASCII bytes.
  // Hard-wrap ASCII by cell, never word-wrap away filename whitespace.
  const encoded = encodeURI(path);
  const lines = wrapTextWithAnsi(
    local ? "Local preview only (escaped):" : "Pasted image path (escaped):",
    w,
  );
  for (let i = 0; i < encoded.length; i += w) {
    lines.push(encoded.slice(i, i + w));
  }
  lines.push(
    ...wrapTextWithAnsi(
      local
        ? "Ctrl+P preview · Esc cancel"
        : "Ctrl+A attach · Ctrl+T text · Esc cancel",
      w,
    ),
  );
  return lines;
}
function acceptPath(
  key: string,
  current: { path: string; raw: string },
  local: ((path: string) => void) | undefined,
  cancel: () => void,
  attach: (path: string) => void,
  insert: (text: string) => void,
) {
  if (local) {
    if (matchesKey(key, "ctrl+p")) {
      const load = local;
      cancel();
      load(current.path);
    }
    return;
  }
  if (matchesKey(key, "ctrl+a")) {
    cancel();
    attach(current.path);
  } else if (matchesKey(key, "ctrl+t")) {
    cancel();
    insert(current.raw);
  }
}
