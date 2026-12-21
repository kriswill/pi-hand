import { colorToRgb, parseColor } from "@earendil-works/pi-tui";

export type RGB = readonly [number, number, number];
export const tangerine: RGB = [255, 149, 0];
export const highlights = new Map<string, RGB>([
  ["tangerine", tangerine],
  ["violet", [179, 139, 255]],
  ["blue", [64, 147, 255]],
  ["teal", [0, 174, 164]],
  ["green", [55, 177, 92]],
  ["rose", [241, 76, 128]],
]);

// CSS HSL, with saturation and lightness expressed as percentages.
function hsl(h: number, s: number, l: number): RGB | undefined {
  if (!Number.isFinite(h) || s > 100 || l > 100) {
    return;
  }
  const level = l / 100;
  const amplitude = (s / 100) * Math.min(level, 1 - level);
  const channel = (n: number) => {
    const k = (n + 12 + (h % 360) / 30) % 12;
    return Math.round(
      255 * (level - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1))),
    );
  };
  return [channel(0), channel(8), channel(4)];
}
export function highlight(input: string): RGB | undefined {
  const name = input.trim().toLowerCase();
  if (name.length > 96) {
    return;
  }
  if (/^#[\da-f]{3}(?:[\da-f]{3})?$/.test(name)) {
    const { r, g, b } = colorToRgb(parseColor(name));
    return [r, g, b];
  }
  const normalized = normalizeChannels(name);
  const rgb = /^rgb\( *(\d{1,3}) (\d{1,3}) (\d{1,3}) *\)$/.exec(normalized);
  if (rgb) {
    const r = Number(rgb[1]),
      g = Number(rgb[2]),
      b = Number(rgb[3]);
    return Math.max(r, g, b) <= 255 ? [r, g, b] : undefined;
  }
  const match =
    /^hsl\( *(-?\d+(?:\.\d+)?)(?:deg)? (\d+(?:\.\d+)?)% (\d+(?:\.\d+)?)% *\)$/.exec(
      normalized,
    );
  return match
    ? hsl(Number(match[1]), Number(match[2]), Number(match[3]))
    : highlights.get(name);
}

// CSS allows either comma-separated or whitespace-separated channels, never a mixture.
function normalizeChannels(name: string) {
  if (!name.includes(",")) {
    return name.replaceAll(/\s+/g, " ");
  }
  const match =
    /^(rgb|hsl)\(\s*([^,\s]+)\s*,\s*([^,\s]+)\s*,\s*([^,\s]+)\s*\)$/.exec(name);
  return match ? `${match[1]}(${match[2]} ${match[3]} ${match[4]})` : "";
}
