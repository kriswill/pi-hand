import { visibleWidth } from "@earendil-works/pi-tui";
import { esc, host } from "./queue-fixture.ts";
import { required } from "./required.ts";

export type Host = ReturnType<typeof host>;
export function resize(h: Host, cols: number, rows: number) {
  for (const [key, value] of [
    ["columns", cols],
    ["rows", rows],
  ] as const) {
    Object.defineProperty(h.client.terminal, key, {
      value,
      configurable: true,
    });
  }
  return h.frame();
}
export function sized(cols: number, rows: number) {
  const h = host(cols);
  resize(h, cols, rows);
  h.client.chat.user("Earlier question");
  h.client.chat.user("Latest question");
  return h;
}
export const text = (h: Host) => h.frame().join("\n");
export function column(h: Host, label: string) {
  const line = required(h.frame()[h.row(label)]);
  return visibleWidth(line.slice(0, line.indexOf(label)));
}
// One cell repeatedly, faster than the double-click interval.
export function burst(h: Host, x: number, y: number, count: number) {
  for (let i = 0; i < count; i++) {
    h.mouse(x, y, "press");
    h.mouse(x, y, "release");
  }
}
export const pixel = {
  type: "image" as const,
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};
// A question takes the open list's keyboard, so its count reads "held".
export function interrupt(h: Host) {
  h.events.receive({
    type: "extension_ui_request",
    id: "question",
    method: "confirm",
    title: "Check?",
    message: "Choose",
  });
  h.frame();
  h.key("\u001b[17~", esc);
  h.sent.length = 0;
  return h;
}
