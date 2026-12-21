import { fitsCapture } from "./geometry.ts";
import { Feedback } from "../tui/feedback.ts";
import { stage } from "./stage.ts";

// Only the presenter component supplies rows. Never inspect the host terminal,
// its scrollback, the underlying conversation, or an in-progress answer.
export class PresentationFrames {
  private current?: string;
  private question?: string;
  clear() {
    this.current = undefined;
    this.question = undefined;
  }
  render(
    frame: Parameters<typeof stage>[0],
    width: number,
    height: number,
    footer: string,
    feedback?: Feedback,
    help = false,
  ) {
    const result = stage(
      frame,
      width,
      height,
      footer,
      feedback?.render(width, height),
      help,
    );
    if (feedback) {
      // A fresh form contains the question but no typed text or user selection.
      const blank = new Feedback(feedback.prompt, () => {});
      this.question = encode(
        stage(frame, width, height, footer, blank.render(width, height)).rows,
        width,
      );
      this.current = undefined;
    } else {
      this.current = encode(result.rows, width);
    }
    return result;
  }
  read(which: string | undefined) {
    return which === "question" ? this.question : this.current;
  }
}
function encode(rows: Array<string>, width: number) {
  return fitsCapture(width, rows.length)
    ? JSON.stringify({ width, rows })
    : undefined;
}
