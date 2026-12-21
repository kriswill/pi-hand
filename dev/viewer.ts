import { guestHeight } from "./geometry.ts";
import { PresentationFrames } from "./capture.ts";
import type { Client } from "../tui/client.ts";
import { presentationFooter } from "../tui/screen.ts";
import { Feedback } from "../tui/feedback.ts";
import { question } from "../src/question.ts";
import { annotation } from "./bubble.ts";
import {
  matchesKey,
  visibleWidth,
  styleText,
  rgbColor,
  sliceByColumn,
} from "@earendil-works/pi-tui";
import type { OverlayHandle } from "@earendil-works/pi-tui";
import { objectJSON, present } from "../src/values.ts";
import { paint } from "../tui/view-style.ts";
import { monochrome } from "../tui/activity.ts";
import { localText } from "../src/context/browser.ts";
function color(v?: string) {
  if (!v) {
    return;
  }
  const channels = v.split(";").map(Number);
  if (
    channels.length !== 3 ||
    channels.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    throw Error("Invalid color");
  }
  return rgbColor(
    present(channels[0]),
    present(channels[1]),
    present(channels[2]),
  );
}
function safe(v: unknown) {
  if (typeof v !== "string") {
    throw Error("Expected text");
  }
  return localText(v).replaceAll("\n", " ");
}
function line(row: unknown) {
  if (!Array.isArray(row)) {
    throw Error("Invalid row");
  }
  return row
    .map((run: unknown) => {
      if (!Array.isArray(run)) {
        throw Error("Invalid run");
      }
      const [fg, bg] = safe(run[0]).split(":");
      const text = safe(run[1]);
      return monochrome
        ? text
        : styleText(text, { fg: color(fg), bg: color(bg) }, "truecolor");
    })
    .join("");
}
function highlight(row: string, x: number) {
  const cell = sliceByColumn(row, x, 1, true);
  return (
    sliceByColumn(row, 0, x, true) +
    paint("warning", "◉") +
    sliceByColumn(row, x + Math.max(1, visibleWidth(cell)), 200, true)
  );
}
function decode(raw: string) {
  const { label, point, lines, note } = objectJSON(raw);
  if (!Array.isArray(lines) || lines.length > guestHeight(34)) {
    throw Error("Invalid frame");
  }
  const rows = lines.map(line);
  if (
    Array.isArray(point) &&
    typeof point[0] === "number" &&
    typeof point[1] === "number"
  ) {
    const y = point[1] - 1;
    rows[y] = highlight(present(rows[y]), point[0] - 1);
  }
  return {
    label: safe(label),
    rows,
    note: note === undefined ? undefined : annotation(note),
  };
}
class Viewer {
  private frames = new PresentationFrames();
  private handle?: OverlayHandle;
  private hidden = false;
  private current?: ReturnType<typeof decode>;
  private feedback?: Feedback;
  private watch?: { id: string; previous: string };
  private help = false;
  constructor(private client: Client) {}
  private reply(id: string, value?: string) {
    const type = "extension_ui_response";
    this.client.api.send(
      value === undefined ? { type, id, cancelled: true } : { type, id, value },
    );
  }
  private hide() {
    this.frames.clear();
    this.handle?.hide();
    this.handle = undefined;
    this.current = undefined;
    this.help = false;
    this.feedback?.finish();
    if (this.watch) {
      this.reply(this.watch.id);
      this.watch = undefined;
    }
  }
  private dimensions(height: number) {
    const w = Math.min(200, Math.max(34, this.client.terminal.columns));
    return JSON.stringify({
      w,
      h: Math.min(guestHeight(w), Math.max(14, height)),
    });
  }
  private checkSize(height: number) {
    const size = this.dimensions(height);
    if (this.watch && size !== this.watch.previous) {
      this.reply(this.watch.id, size);
      this.watch = undefined;
    }
  }
  request = (id: string, title: string, data?: string) => {
    if (title === "pi-hand:drive-capture") {
      this.reply(
        id,
        this.handle && !this.feedback ? this.frames.read(data) : undefined,
      );
      return true;
    }
    if (title === "pi-hand:drive-answer") {
      this.feedback = undefined;
      this.client.redraw();
      return true;
    }
    if (title === "pi-hand:drive-size") {
      this.watch = { id, previous: data ?? "" };
      if (!this.current) {
        this.checkSize(this.client.terminal.rows - 4);
      } else {
        this.client.redraw();
      }
      return true;
    }
    if (title !== "pi-hand:drive-ask") {
      return false;
    }
    this.ask(id, data);
    return true;
  };
  private ask(id: string, data?: string) {
    if (!this.handle || this.feedback || this.client.dialog.active) {
      this.reply(id);
      return;
    }
    try {
      this.frames.clear();
      this.help = false;
      this.feedback = new Feedback(
        question(objectJSON(data ?? "")),
        (value) => {
          this.feedback = undefined;
          this.reply(id, value);
          this.client.redraw();
        },
      );
      this.client.redraw();
    } catch {
      this.reply(id);
    }
  }
  intercept = (data: string) => {
    if (!this.handle) {
      return false;
    }
    if (matchesKey(data, "ctrl+c")) {
      // Let the normal abort cancel the RPC. Resolving it as a skip here
      // would race the abort and could start another model request.
      this.feedback = undefined;
      this.hide();
      this.hidden = true;
      return false;
    }
    const { terminal } = this.client;
    if (this.feedback) {
      this.feedback.key(data, terminal.columns, terminal.rows);
    } else if (matchesKey(data, "escape")) {
      this.hide();
      this.hidden = true;
    } else if (data === "?") {
      this.help = !this.help;
    }
    this.client.redraw();
    return true;
  };
  private render = (width: number) => {
    const h = this.client.terminal.rows;
    if (!this.current) {
      return [];
    }
    const result = this.frames.render(
      this.current,
      width,
      h,
      presentationFooter(this.client, width),
      this.feedback,
      this.help,
    );
    this.checkSize(result.room);
    return result.rows;
  };
  show = (raw?: string) => {
    if (!raw) {
      this.hide();
      this.hidden = false;
      return;
    }
    if (this.hidden || this.client.dialog.active) {
      return;
    }
    try {
      this.current = decode(raw);
    } catch {
      this.hide();
      return;
    }
    this.handle ??= this.client.ui.showOverlay(
      {
        render: this.render,
        invalidate() {},
        handleMouse: (event) => {
          this.feedback?.click(event);
          return { handled: true };
        },
      },
      { width: "100%", nonCapturing: true },
    );
    this.client.redraw();
  };
}
export function viewer(client: Client) {
  const view = new Viewer(client);
  client.presentation.intercept = view.intercept;
  client.presentation.request = view.request;
  return view.show;
}
