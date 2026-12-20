import {
  rgbColor,
  styleText,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { accent, monochrome, motion } from "./activity.ts";
import { paint } from "./view.ts";

export interface Edit {
  actor: "model" | "operator";
  before: number;
  after: number;
  window: number;
}

// Only numeric observations of a committed projection change can animate.
export function decodeEdit(payload?: string): Edit | undefined {
  if (!payload || payload.length > 256) {
    return;
  }
  try {
    const { actor, before, after, window } = JSON.parse(payload);
    if (
      (actor === "model" || actor === "operator") &&
      window > 0 &&
      [before, after, window].every((x) => Number.isSafeInteger(x) && x >= 0)
    ) {
      return { actor, before, after, window };
    }
  } catch {
    /* unknown version or malformed data */
  }
}

// Reference timings in seconds: lift, 2s anticipation, snap, rebound,
// hold, return. Advance by wall time, not by the number of terminal redraws.
export const duration = 215 / 30;
const hit = 3.8;
const clamp = (n: number) => Math.max(0, Math.min(n, 1));
function light(s: string, amount: number) {
  const rgb = accent.map((v) => Math.round(v + (255 - v) * clamp(amount)));
  return styleText(s, { fg: rgbColor(rgb[0]!, rgb[1]!, rgb[2]!) }, "truecolor");
}
const format = (n: number) =>
  n >= 10_000 ? `${(n / 1000).toFixed(1)}K` : String(n);
export function editLine(edit: Edit, width: number) {
  const label =
    edit.actor === "model"
      ? "The model edited its own context"
      : "You edited the context";
  const amounts = `~${format(edit.before)} → ~${format(edit.after)}`;
  const title = width >= label.length + 6 ? label : "Context edited";
  const note = ` · ${amounts} message tokens`;
  return truncateToWidth(
    paint("text", ` ◆ ${title}`) +
      (title.length + note.length + 3 <= width ? paint("muted", note) : ""),
    width,
  );
}

export function editFrame(edit: Edit, time: number, width: number) {
  if (!motion || monochrome || width < 26 || time >= duration) {
    return [editLine(edit, width)];
  }
  const start = clamp(edit.before / edit.window),
    end = clamp(edit.after / edit.window);
  const since = time - hit;
  const travel = clamp(Math.min(time, duration - time) * 3);
  const slide = travel * travel * (3 - 2 * travel);
  const n = Math.min(width - 17, 40, Math.max(12, Math.floor((width - 4) / 4)));
  const home = width - n - 16;
  const recoil = Math.sin(24 * since) * Math.exp(-6 * Math.max(0, since));
  const offset = Math.max(
    0,
    Math.round(
      home * (1 - slide) + 2 * slide + (since >= 0 ? recoil * 1.7 : 0),
    ),
  );
  const pull = Math.min(0.025, (1 - start) / 2) * clamp((time - 2.87) / 0.46);
  const snap = clamp((time - 10 / 3) / (hit - 10 / 3)) ** 4;
  const level = clamp(
    since < 0 ? (start + pull) * (1 - snap) + end * snap : end + 0.026 * recoil,
  );
  const edge = Math.max(level > 0.005 ? 1 : 0, Math.round(level * n));
  const flash = since < 0 ? snap : Math.exp(-since * 6);
  let bar = "";
  for (let i = 0; i < n; i++) {
    const distance = Math.abs(i - edge + 0.5);
    const trail =
      since < 0 &&
      snap > 0 &&
      (i - edge) * (end - start) <= 0 &&
      distance < n * snap * 0.55;
    bar +=
      i < edge || trail || flash > distance * 0.28
        ? light("━", flash * (1 - distance / n))
        : paint("dim", "─");
  }
  const pulse = 0.5 - 0.5 * Math.cos((time * Math.PI * 2) / 1.2);
  const label =
    edit.actor === "model"
      ? "The model is editing its own context"
      : "Loading your edited context";
  const title = label.length + 3 <= width ? label : "Editing context";
  const shimmer = Array.from(title, (ch, i) =>
    light(
      ch,
      Math.exp(-((((time % 3) / 3) * (title.length + 10) - 5 - i) ** 2) / 16),
    ),
  ).join("");
  const caption =
    since >= 0
      ? editLine(edit, width)
      : " " +
        light(pulse > 0.66 ? "◆ " : pulse > 0.33 ? "◈ " : "◇ ", pulse) +
        shimmer;
  const row =
    " ".repeat(offset) +
    paint("muted", "context ") +
    bar +
    light(` ${Math.round(level * 100)}%`, flash);
  function sparks(side: number) {
    if (since < 0 || since > 0.95) {
      return "";
    }
    const dots = Array<string>(width).fill(" ");
    for (let i = 0; i < 12; i++) {
      const t = since - (i % 4) * 0.022;
      const x = Math.round(
        offset + 8 + edge + Math.cos(i * 2.4 + side) * (1 + 32 * t),
      );
      if (t >= 0 && t < 0.4 + (i % 5) * 0.11 && x >= 0 && x < width) {
        dots[x] = light(t > 0.55 ? "." : i % 2 ? "·" : "˙", 1 - t);
      }
    }
    return dots.join("").trimEnd();
  }
  return [sparks(1), caption, row, sparks(-1)].map((s) =>
    visibleWidth(s) > width ? truncateToWidth(s, width) : s,
  );
}

export function editStage(redraw: () => void) {
  let active: Edit | undefined,
    start = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  function finish() {
    clearInterval(timer);
    timer = undefined;
    active = undefined;
  }
  function play(edit: Edit, width: number, height: number) {
    if (!motion || width < 26 || height < 14) {
      return finish();
    }
    // A small follow-up gets its own inline receipt, not the active stage.
    if (Math.abs(edit.before - edit.after) / edit.window <= 0.005) {
      return;
    }
    finish();
    active = edit;
    start = performance.now();
    timer = setInterval(() => {
      if (performance.now() - start >= duration * 1000) {
        finish();
      }
      redraw();
    }, 1000 / 30);
  }
  return {
    play,
    finish,
    showing: (edit?: Edit) => !!active && (!edit || edit === active),
    render: (width: number) =>
      active
        ? editFrame(active, (performance.now() - start) / 1000, width)
        : [],
  };
}
