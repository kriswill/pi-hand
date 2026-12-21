import {
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { paint } from "../tui/view-style.ts";
import { monochrome } from "../tui/activity.ts";
import { annotate, mark } from "./bubble.ts";
import type { Annotation } from "./bubble.ts";

type Frame = { label: string; rows: Array<string>; note?: Annotation };
function fit(text: string, width: number) {
  const value = truncateToWidth(text, width, "…", true);
  return monochrome ? stripTerminalSequences(value) : value;
}
function divider(width: number, label: string) {
  if (!label) {
    return paint("dim", "─".repeat(width));
  }
  const room = width - visibleWidth(label) - 4;
  return room < 2
    ? paint("dim", "─".repeat(width))
    : paint("dim", "─".repeat(room)) +
        paint("accent", ` ${label} `) +
        paint("dim", "──");
}
function caption(frame: Frame, width: number, rows: Array<string>) {
  const note = frame.note;
  if (!note) {
    return frame.label;
  }
  if (note.at !== "auto") {
    return annotate(rows, width, note) ?? frame.label;
  }
  if (note.target && mark(rows, note.target, width) < 0) {
    return `Resize to see ${note.target}`;
  }
  return note.text;
}
export function stage(
  frame: Frame,
  w: number,
  h: number,
  footer: string,
  feedback?: Array<string>,
  help = false,
) {
  if (w < 18 || h < 5) {
    return {
      room: 0,
      rows: Array.from({ length: h }, (_, i) =>
        fit(i === h - 1 ? footer : i === 0 ? "Esc Hide" : "", w),
      ),
    };
  }
  const cols = Math.max(...frame.rows.map(visibleWidth), 18);
  const width = Math.min(cols, w);
  const source = frame.rows.map((row) => fit(row, width));
  const narration = (text: string) =>
    feedback ??
    wrapTextWithAnsi(
      help
        ? "Esc hides the demo · ? closes help · Ctrl+C interrupts the turn"
        : text,
      w - 4,
    )
      .slice(0, Math.max(1, h - 4))
      .map((line) => paint("accent", "▌ ") + paint("text", line));
  const { guest, body, room } = placeCaption(
    frame,
    source,
    width,
    h,
    narration,
  );
  const clipped = cols > w || source.length > room;
  const label = feedback ? "LIVE · Feedback" : liveLabel(w, clipped);
  const margin = " ".repeat(Math.floor((w - width) / 2));
  const top = Math.max(0, Math.floor((room - guest.length) / 2));
  const view = Array.from(
    { length: room },
    (_, i) => margin + (guest[i - top] ?? ""),
  );
  return {
    room,
    rows: [...view, divider(w, label), ...body, divider(w, ""), footer].map(
      (row) => fit(row, w),
    ),
  };
}

function liveLabel(width: number, clipped: boolean) {
  if (width < 34) {
    return "LIVE · Esc";
  }
  if (clipped) {
    return "LIVE · Resize · Esc Hide";
  }
  return "LIVE · Offline · Esc Hide";
}

// Reserve more rows if a bubble falls back to wrapped narration. Never give
// rows back to the guest during this render: a shorter resize hint could
// otherwise make its target visible and oscillate back to the longer caption.
function placeCaption(
  frame: Frame,
  source: Array<string>,
  width: number,
  h: number,
  narrate: (s: string) => Array<string>,
) {
  let reserved = 1;
  for (;;) {
    const room = Math.max(0, h - reserved - 3);
    const guest = source.slice(0, room);
    const body = narrate(caption(frame, width, guest));
    if (body.length <= reserved) {
      return {
        guest,
        room,
        body: body.concat(Array<string>(reserved - body.length).fill("")),
      };
    }
    reserved = body.length;
  }
}
