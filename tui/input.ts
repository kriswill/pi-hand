import { readFileSync, statSync } from "node:fs";
import { getSelectListTheme } from "@earendil-works/pi-coding-agent";
import {
  Editor,
  getImageDimensions,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { TUI } from "@earendil-works/pi-tui";
import { paint } from "./view.ts";
import type { Picture } from "./view.ts";

// Editor padding is symmetric: leave at least half the width for the draft.
export function inlineMarker(width: number, marker: string) {
  return marker.length > 0 && width >= 4 * (marker.length + 3);
}

export function makeEditor(
  ui: TUI,
  hint: () => string,
  pendingReload?: () => { reason: string; hint?: string } | undefined,
) {
  return new (class extends Editor {
    marker = "";
    protected override renderTopBorder(width: number, hidden: number) {
      const pending = pendingReload?.();
      if (pending) {
        const { reason, hint } = pending;
        // Leave room for Pi's scroll count on a multiline draft.
        const reserve = hidden ? visibleWidth(`─ ↑ ${hidden} more ─`) : 2;
        for (const text of [
          `${reason} · reload pending ${hint ? "· " + hint : "until idle"}`,
          `${reason} · reload pending`,
          "reload pending",
          "reload",
          "↻",
        ]) {
          const left = width - visibleWidth(text) - 4;
          if (left >= reserve) {
            return (
              super.renderTopBorder(left, hidden) +
              paint("accent", ` ${text} `) +
              this.borderColor("──")
            );
          }
        }
      }
      return super.renderTopBorder(width, hidden);
    }

    override render(width: number) {
      const label = inlineMarker(width, this.marker) ? this.marker + " " : "";
      this.setPaddingX(2 + label.length);
      const rows = super.render(width);
      if (width >= 8 && rows[1]?.startsWith("  ")) {
        const line = rows[1].slice(2 + label.length);
        rows[1] =
          paint("accent", "› " + label) +
          (this.getText()
            ? line
            : line.trimEnd() +
              paint(
                "muted",
                truncateToWidth(hint(), width - 4 - 2 * label.length),
              ));
      }
      return rows;
    }
  })(
    ui,
    { borderColor: (s) => paint("dim", s), selectList: getSelectListTheme() },
    { paddingX: 2 },
  );
}

export const maxImageBytes = 10 * 1024 * 1024;
export function attachment(path: string): Picture {
  const file = statSync(path);
  if (!file.isFile() || file.size > maxImageBytes) {
    throw new Error("Choose a regular image file up to 10 MiB.");
  }
  return imageBytes(readFileSync(path));
}
export function imageBytes(bytes: Uint8Array): Picture {
  if (!bytes.length || bytes.length > maxImageBytes) {
    throw Error("Expected an image up to 10 MiB.");
  }
  const data = Buffer.from(bytes).toString("base64");
  for (const mimeType of [
    "image/png",
    "image/jpeg",
    "image/gif",
    "image/webp",
  ]) {
    if (getImageDimensions(data, mimeType)) {
      return { type: "image", mimeType, data };
    }
  }
  throw new Error("Expected a PNG, JPEG, GIF or WebP image.");
}
