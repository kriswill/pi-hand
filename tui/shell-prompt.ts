import {
  rgbColor,
  styleText,
  visibleWidth,
  truncateToWidth,
} from "@earendil-works/pi-tui";
import { monochrome } from "./activity.ts";
import { paint } from "./view.ts";
import { contextMeter } from "../src/presentation.ts";

type Prefix = "!" | "!!";
export function shellPrefix(text: string): Prefix | undefined {
  const input = text.trimStart();
  if (input.startsWith("!!")) {
    return "!!";
  }
  if (input.startsWith("!")) {
    return "!";
  }
  return undefined;
}
export function shellInk(text: string) {
  return monochrome
    ? text
    : styleText(text, { fg: rgbColor(255, 71, 126) }, "truecolor");
}

// Keep the disclosure readable before spending cells on the model or meter.
export function shellFooter(
  width: number,
  model: string,
  percent: number | null,
  prefix: Prefix,
) {
  const label = shellInk(`${prefix} shell`);
  const shared = prefix === "!";
  const full =
    label +
    paint(
      "muted",
      shared
        ? " · shared with your next message · !! runs without sharing"
        : " · not sent to the model · Pi can still save it locally",
    );
  const short =
    label +
    paint(
      "muted",
      shared ? " · shared with next message" : " · not sent to model",
    );
  const minimal = shellInk(shared ? "! shared" : "!! private");
  const hint = [full, short, minimal].find(
    (text) => visibleWidth(text) <= width,
  );
  if (!hint) {
    return truncateToWidth(minimal, width, "");
  }
  const name = paint("muted", model + "   ");
  const left = visibleWidth(name + hint) <= width ? name + hint : hint;
  const room = width - visibleWidth(left);
  if (room < 4) {
    return left;
  }
  const meter = contextMeter(
    room - 2,
    percent,
    (s) => paint("accent", s),
    (s) => paint("dim", s),
    true,
  );
  if (visibleWidth(meter) > room - 2) {
    return left;
  }
  return left + " ".repeat(room - visibleWidth(meter)) + paint("muted", meter);
}
