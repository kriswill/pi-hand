import { getAgentDir, initTheme } from "@earendil-works/pi-coding-agent";
import {
  TuiAltScreen,
  backgroundAnsi,
  foregroundAnsi,
  colorToHex,
  rgbColor,
  styleText,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type {
  TerminalColorScheme,
  TerminalColors,
} from "@earendil-works/pi-tui";
import { join } from "node:path";
import { monochrome } from "./activity.ts";
import { highlight, highlights, tangerine } from "./highlight.ts";
import type { RGB } from "./highlight.ts";
import { readPreference, savePreference } from "./preference.ts";
import { palette, setPalette } from "./view-style.ts";
import type { Client } from "./client.ts";

type Mode = TerminalColorScheme | "system";
const isMode = (value: unknown): value is Mode =>
  value === "system" || value === "dark" || value === "light";
const hex = (rgb: RGB) => colorToHex(rgbColor(...rgb));
export function themePreference(dir = getAgentDir()) {
  const path = join(dir, "pi-hand-theme.json");
  return {
    read() {
      const { mode, accent } = readPreference(path) ?? {};
      return {
        mode: isMode(mode) ? mode : ("system" as const),
        accent:
          typeof accent === "string"
            ? (highlight(accent) ?? tangerine)
            : tangerine,
      };
    },
    save(mode: Mode, accent: RGB) {
      return savePreference(
        path,
        JSON.stringify({ mode, accent: hex(accent) }) + "\n",
      );
    },
  };
}
export function systemMode(
  { background }: TerminalColors,
  env = process.env.COLORFGBG,
): TerminalColorScheme {
  if (background) {
    const { r, g, b } = background;
    return 0.299 * r + 0.587 * g + 0.114 * b >= 128 ? "light" : "dark";
  }
  return /^(?:7|9|1[0-5])$/.test(env?.split(";").at(-1)?.trim() ?? "")
    ? "light"
    : "dark";
}

export class ThemeScreen extends TuiAltScreen {
  // The viewport registers its mouse listener during super construction.
  // Guard before that listener, not just before the focused keyboard handler.
  inputGuard?: (data: string) => boolean;
  override addInputListener(
    listener: Parameters<TuiAltScreen["addInputListener"]>[0],
  ) {
    return super.addInputListener((data) =>
      this.inputGuard?.(data) ? { consume: true } : listener(data),
    );
  }
  private system = systemMode({});
  private background?: TerminalColors["background"];
  private appearance: Mode = "system";
  private accent: RGB = tangerine;
  private store?: ReturnType<typeof themePreference>;
  initialize(store?: ReturnType<typeof themePreference>) {
    this.store = store;
    if (store) {
      const saved = store.read();
      this.appearance = saved.mode;
      this.accent = saved.accent;
    }
    this.apply();
  }
  watchTheme(active: () => boolean) {
    if (monochrome) {
      return;
    }
    const update = (
      scheme: TerminalColorScheme,
      background?: TerminalColors["background"],
    ) => {
      if (!active() || (scheme === this.system && !background)) {
        return;
      }
      this.background = background;
      this.system = scheme;
      if (this.appearance === "system") {
        this.apply();
        this.requestRender(true);
      }
    };
    let notified = false;
    this.onTerminalColorSchemeChange((scheme) => {
      notified = true;
      update(scheme);
    });
    this.setTerminalColorSchemeNotifications(true);
    // Mode 2031 subscribes to changes; it need not report the initial scheme.
    this.terminal.write("\u001b[?996n");
    const receive = (colors: TerminalColors) => {
      if (
        colors.background &&
        (!notified || this.system === systemMode(colors))
      ) {
        update(systemMode(colors), colors.background);
      }
    };
    void this.queryTerminalColors({
      timeoutMs: 150,
      onLateReply: receive,
    }).then(receive);
  }
  private apply() {
    const effective =
      this.appearance === "system" ? this.system : this.appearance;
    initTheme(effective);
    setPalette(
      effective === "light",
      this.accent,
      this.appearance === "system" ? this.background : undefined,
    );
    this.invalidate();
  }
  // Style the final text cells, not image protocol rows or layout metadata.
  protected override prepareTextLine(line: string) {
    const text = super.prepareTextLine(line);
    if (monochrome || this.appearance === "system") {
      return text;
    }
    const fg = foregroundAnsi(palette.text, "truecolor"),
      bg = backgroundAnsi(palette.background, "truecolor");
    const body = text
      .replaceAll("\u001b[39m", fg)
      .replaceAll("\u001b[49m", bg)
      .replaceAll("\u001b[0m", "\u001b[0m" + fg + bg);
    return (
      fg +
      bg +
      body +
      " ".repeat(Math.max(0, this.terminal.columns - visibleWidth(text)))
    );
  }
  private chooseTheme(
    menu: Client["menu"],
    value: string,
    choose: (name: string) => void,
  ) {
    const group = "Theme";
    if (!value) {
      const items = ["system", "light", "dark"].map((name) => ({
        group,
        name,
        description:
          name === this.appearance
            ? "current"
            : name === "system"
              ? "follow terminal"
              : "",
      }));
      items.push({
        group,
        name: "highlight",
        description: `${swatch(this.accent)} · choose color`,
      });
      menu.choose("Theme", items, choose);
      return;
    }
    if (value === "highlight") {
      const items = Array.from(highlights, ([name, rgb]) => ({
        group,
        name,
        description:
          swatch(rgb) + (hex(rgb) === hex(this.accent) ? " · current" : ""),
      }));
      items.push({
        group,
        name: "custom",
        description: "#hex · rgb() · hsl()",
      });
      menu.choose(`Highlight · ${hex(this.accent)}`, items, choose);
      return;
    }
  }
  themeCommand(
    { menu, editor, chat }: Pick<Client, "menu" | "editor" | "chat">,
    arg: string,
  ) {
    const value = arg.toLowerCase();
    if (!value || value === "highlight") {
      this.chooseTheme(menu, value, (name) =>
        this.themeCommand({ menu, editor, chat }, name),
      );
      return;
    }
    if (value === "custom") {
      editor.setText("/theme ");
      chat.note(
        "Enter a color: /theme #ff9500 · rgb(255, 149, 0) · hsl(35, 100%, 50%)",
      );
      return;
    }
    if (isMode(value)) {
      this.appearance = value;
    } else {
      const rgb = highlight(value);
      if (!rgb) {
        chat.note(
          "Use /theme to choose, or /theme #ff9500, rgb(255, 149, 0) or hsl(35, 100%, 50%).",
          true,
        );
        return;
      }
      this.accent = rgb;
    }
    this.apply();
    if (this.store?.save(this.appearance, this.accent) === false) {
      chat.note("Could not save theme preference.", true);
    }
    this.requestRender(true);
  }
}
function swatch(rgb: RGB) {
  return (
    (monochrome
      ? ""
      : styleText("■■ ", { fg: rgbColor(...rgb) }, "truecolor")) + hex(rgb)
  );
}
