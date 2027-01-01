import { spawn } from "node:child_process";
import { copyToClipboard } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import type { Component, TuiMouseEvent } from "@earendil-works/pi-tui";
import { imageBytes, maxImageBytes } from "../src/local-image.ts";
import type { CommandMenu } from "./commands.ts";
import type { Picture } from "./view-images.ts";
import { paint } from "./view-style.ts";

export type Source = {
  retired?: boolean;
  kind: "Markdown" | "Code" | "Table" | "Command" | "Output" | "Image";
  value: string | Picture;
};
export type Mark = (row: number, source?: Source) => void;
export function textSource(
  kind: "Output" | "Command",
  value?: string,
): Source | undefined {
  return value ? { kind, value } : undefined;
}
export type Drawing = (width: number, mark: Mark) => ReadonlyArray<string>;
export function copyText(text: string) {
  return stripTerminalSequences(text).replaceAll(/(?![\n\t\r])\p{Cc}/gu, "");
}
/** Copies here, and also where the user looks. Pi knows that only from SSH. herdr says nothing
 * about who looks, but passes the text on to them, so tell Pi for this one call. */
export async function copyWhereSeen(
  text: string,
  env = process.env,
  copy = copyToClipboard,
) {
  const name = "PI_CLIPBOARD_OSC52";
  if (!env.HC_TERMINAL_ID || env[name] !== undefined) {
    return copy(text);
  }
  env[name] = "1";
  try {
    await copy(text);
  } finally {
    delete env[name];
  }
}
export async function writeClipboard(value: Source["value"]) {
  if (typeof value === "string") {
    return copyWhereSeen(copyText(value));
  }
  if (value.data.length > 4 * Math.ceil(maxImageBytes / 3)) {
    throw Error("Image too large");
  }
  const bytes = Buffer.from(value.data, "base64");
  const { mimeType } = imageBytes(bytes);
  if (mimeType !== value.mimeType) {
    throw Error("Invalid image");
  }
  if (process.env.WAYLAND_DISPLAY) {
    return sendImage("wl-copy", ["--type", mimeType], bytes);
  }
  if (process.env.DISPLAY) {
    return sendImage(
      "xclip",
      ["-selection", "clipboard", "-t", mimeType, "-i"],
      bytes,
    );
  }
  throw Error("Image clipboard unavailable");
}
// Clipboard owners can daemonize. No shell, files, terminal output or inherited output pipes.
function sendImage(program: string, args: Array<string>, bytes: Buffer) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(program, args, {
      stdio: ["pipe", "ignore", "ignore"],
      cwd: "/",
      detached: true,
      timeout: 5000,
    });
    child.once("error", reject);
    child.stdin.once("error", reject);
    child.once("close", (code) =>
      code === 0 ? resolve() : reject(Error("Clipboard unavailable")),
    );
    child.stdin.end(bytes);
  });
}

type Button = { source: Source; x: number; y: number; end: number };
export class CopyControls {
  private hover?: Source;
  private leave?: ReturnType<typeof setTimeout>;
  private receipt?: { source: Source; ok: boolean };
  private busy = false;
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private groups: Array<Array<Button>> = [];
  constructor(
    private redraw: () => void,
    private write = writeClipboard,
  ) {}
  private dismiss?: () => void;
  dismissPicker() {
    this.dismiss?.();
    this.dismiss = undefined;
  }
  forget(source: Source) {
    this.dismissPicker();
    if (this.hover === source) {
      this.hover = undefined;
    }
    if (this.receipt?.source === source) {
      this.receipt = undefined;
    }
    source.retired = true;
  }
  clear() {
    this.dismissPicker();
    this.generation++;
    this.groups = [];
    clearTimeout(this.leave);
    this.hover = undefined;
    this.receipt = undefined;
    clearTimeout(this.timer);
  }
  get hint() {
    const result = this.receipt;
    if (result) {
      return result.ok
        ? `✓ Copied ${result.source.kind.toLowerCase()}`
        : `Copy failed · ${result.source.kind} clipboard unavailable`;
    }
    return this.hover ? `Copy ${this.hover.kind.toLowerCase()}` : undefined;
  }
  choose(menu: CommandMenu, clearFilter?: () => void) {
    const sources = this.groups
      .toReversed()
      .flatMap((group) => group.map((b) => b.source))
      .filter((source) => !source.retired);
    const generation = this.generation;
    const byName = new Map<string, Source>();
    const items = sources.map((source, i) => {
      const name = `${source.kind} ${i + 1}`;
      byName.set(name, source);
      const v = source.value;
      const description =
        typeof v === "string"
          ? copyText(v.slice(0, 180))
              .replaceAll(/[\s\p{Cf}]+/gu, " ")
              .trim()
          : copyText(v.mimeType.slice(0, 40)).replaceAll(/\s/gu, " ");
      return {
        name,
        description,
        group: "Copy",
        search: { aliases: description.toLowerCase(), models: "" },
      };
    });
    if (!items.length) {
      return false;
    }
    const current = menu.choose(
      "Copy · type to filter · expand tools for more",
      items,
      (name) => {
        const source = byName.get(name);
        if (source && this.generation === generation) {
          void this.copy(source);
        }
      },
    );
    this.dismiss = () => {
      if (current()) {
        menu.dismiss();
        clearFilter?.();
      }
    };
    return true;
  }
  private async copy(source: Source) {
    if (this.busy || source.retired) {
      return;
    }
    const generation = this.generation;
    this.busy = true;
    let ok = false;
    try {
      await this.write(source.value);
      ok = true;
    } catch {
      /* Show a bounded local error, never helper stderr. */
    } finally {
      this.busy = false;
    }
    if (generation !== this.generation || source.retired) {
      return;
    }
    clearTimeout(this.timer);
    this.receipt = { source, ok };
    this.redraw();
    this.timer = setTimeout(
      () => {
        this.receipt = undefined;
        this.redraw();
      },
      ok ? 1500 : 3500,
    );
    this.timer.unref();
  }
  private icon(source: Source) {
    if (this.receipt?.source === source) {
      return this.receipt.ok ? paint("success", "✓") : paint("error", "×");
    }
    return paint(this.hover === source ? "accent" : "muted", "⧉");
  }
  private mouse(e: TuiMouseEvent, buttons: Array<Button>) {
    const hit = buttons.find(
      (b) => !b.source.retired && b.y === e.y && e.x >= b.x && e.x < b.end,
    )?.source;
    if (e.type === "move" && this.hover !== hit) {
      this.hover = hit;
      clearTimeout(this.leave);
      if (hit) {
        this.leave = setTimeout(() => {
          this.hover = undefined;
          this.redraw();
        }, 2200);
        this.leave.unref();
      }
      this.redraw();
    }
    if (
      hit &&
      e.type === "click" &&
      e.button === "left" &&
      !e.shift &&
      !e.ctrl &&
      !e.alt
    ) {
      void this.copy(hit);
      return { handled: true };
    }
    return;
  }
  block(draw: Drawing): Component {
    const buttons: Array<Button> = [];
    this.groups.push(buttons);
    return {
      invalidate() {},
      handleMouse: (e) => this.mouse(e, buttons),
      render: (width) => {
        buttons.length = 0;
        if (width < 6) {
          return [];
        }
        const rows = draw(width, (y, source) => {
          if (source) {
            buttons.push({ source, x: 0, end: 0, y });
          }
        }).slice();
        const mdRow = buttons.find((b) => b.source.kind === "Markdown")?.y;
        for (const button of buttons) {
          const row = rows[button.y];
          if (row === undefined) {
            continue;
          }
          const kind = button.source.kind;
          const prefix =
            kind === "Markdown"
              ? "md "
              : kind === "Code" || kind === "Table" || kind === "Image"
                ? kind.toLowerCase() + " "
                : "";
          const end =
            kind !== "Markdown" && button.y === mdRow ? width - 7 : width;
          const gap = end - visibleWidth(row) - prefix.length - 2;
          if (gap < 1) {
            continue;
          }
          button.x = end - 2 - prefix.length;
          button.end = end - 1;
          rows[button.y] =
            row +
            " ".repeat(gap) +
            paint("dim", prefix) +
            this.icon(button.source);
        }
        return rows;
      },
    };
  }
}
