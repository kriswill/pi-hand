import { present } from "../src/values.ts";
import type { Edit } from "../src/client-channel.ts";
import {
  rgbColor,
  styleText,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { accent, blend, monochrome, motion } from "./activity.ts";
import { branch, clean, indent, paint, rail } from "./view-style.ts";

// Reference timings in seconds: lift, 2s anticipation, snap, rebound,
// hold, return. Advance by wall time, not by the number of terminal redraws.
export const duration = 215 / 30;
const hit = 3.8;
const clamp = (n: number) => Math.max(0, Math.min(n, 1));
function light(s: string, amount: number) {
  const rgb = accent.map((v) => blend(v, 1 - clamp(amount)));
  return styleText(
    s,
    { fg: rgbColor(present(rgb[0]), present(rgb[1]), present(rgb[2])) },
    "truecolor",
  );
}
const format = (n: number) =>
  n >= 10_000 ? `${(n / 1000).toFixed(1)}K` : String(n);
export function editLine(edit: Edit, width: number, lead = " ") {
  const label =
    edit.actor === "model"
      ? "The model edited its own context"
      : "You edited the context";
  const amounts = `~${format(edit.before)} → ~${format(edit.after)}`;
  const title = width >= label.length + 6 ? label : "Context edited";
  const note = ` · ${amounts} message tokens`;
  return truncateToWidth(
    paint("text", `${lead}◆ ${title}`) +
      (title.length + note.length + 2 + lead.length <= width
        ? paint("muted", note)
        : ""),
    width,
  );
}

// The commit event and its undo notice arrive separately. During the animation
// the notice heads the branch; afterwards it sits under the settled caption.
export class ModelReceipt {
  notice = "";
  constructor(
    private edit?: Edit,
    private showing?: () => boolean,
  ) {}
  invalidate() {}
  render(width: number) {
    if (width < 6) {
      return [];
    }
    const room = width - 4;
    const body =
      this.edit && !this.showing?.() ? [editLine(this.edit, room, "")] : [];
    if (this.notice) {
      for (const line of wrapTextWithAnsi(clean(this.notice), room)) {
        body.push(paint("muted", line));
      }
    }
    return body.length
      ? [rail, ...body.map((line, i) => (i ? indent : branch) + line)]
      : [];
  }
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
  const bar = editBar(n, edge, since, snap, flash, end - start);
  const caption = editCaption(edit, width, time, since);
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

export function editStage(redraw: () => void, rate = 1) {
  let active: Edit | undefined,
    start = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const elapsed = () => ((performance.now() - start) * rate) / 1000;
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
      if (elapsed() >= duration) {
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
      active ? editFrame(active, elapsed(), width) : [],
  };
}

function editBar(
  n: number,
  edge: number,
  since: number,
  snap: number,
  flash: number,
  delta: number,
) {
  let bar = "";
  for (let i = 0; i < n; i++) {
    const distance = Math.abs(i - edge + 0.5);
    const trail =
      since < 0 &&
      snap > 0 &&
      (i - edge) * delta <= 0 &&
      distance < n * snap * 0.55;
    bar +=
      i < edge || trail || flash > distance * 0.28
        ? light("━", flash * (1 - distance / n))
        : paint("dim", "─");
  }
  return bar;
}
function editCaption(edit: Edit, width: number, time: number, since: number) {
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
  return caption;
}
