import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { highlight, tangerine } from "../tui/highlight.ts";
import { fakeTerminal } from "./fake-terminal.ts";
import { fixture } from "./session-fixture.ts";
import { dialogs } from "../tui/dialog.ts";
import { lightMode, monochrome } from "../tui/activity.ts";
import { palette, paint, setPalette } from "../tui/view-style.ts";
import { ThemeScreen, systemMode, themePreference } from "../tui/theme.ts";

test("highlight accepts presets, short and long hex, RGB and HSL", () => {
  expect(highlight("Tangerine")).toEqual(tangerine);
  expect(highlight("#Fa0")).toEqual([255, 170, 0]);
  for (const color of [
    "#00ff00",
    "RGB(0, 255, 0)",
    "rgb(0 255 0)",
    "hsl(120, 100%, 50%)",
    "hsl(-240deg 100% 50%)",
  ]) {
    expect(highlight(color)).toEqual([0, 255, 0]);
  }
  expect(highlight("hsl(15, 0%, 50%)")).toEqual([128, 128, 128]);
  for (const color of [
    "#1234",
    "rgb(256,0,1)",
    "rgb(,1,2,3,)",
    "rgb(1,2 3)",
    "rgb(1,,2,3)",
    "hsl(,120,100%,50%,)",
    "hsl(120 100%, 50%)",
    "hsl(120, 100%, 50%,)",
    "rgb(0 -1 1)",
    "hsl(120, 101%, 40%)",
    "hsl(0,1,1)",
    "__proto__",
    "#fff\u001b[0m",
  ]) {
    expect(highlight(color)).toBeUndefined();
  }
});
test("system prefers terminal background over COLORFGBG and falls back to dark", () => {
  expect(systemMode({ background: { r: 245, g: 245, b: 245 } }, "15;0")).toBe(
    "light",
  );
  expect(systemMode({ background: { r: 22, g: 22, b: 22 } }, "0;15")).toBe(
    "dark",
  );
  expect(systemMode({}, "0;15")).toBe("light");
  expect(systemMode({}, "")).toBe("dark");
});
test("theme profile round-trips both choices and rejects invalid saved values", () => {
  const dir = mkdtempSync(join(tmpdir(), "hand-theme-"));
  try {
    const defaults = { mode: "system", accent: tangerine } as const;
    expect(themePreference(dir).read()).toEqual(defaults);
    expect(themePreference(dir).save("light", [12, 34, 56])).toBe(true);
    expect(themePreference(dir).read()).toEqual({
      mode: "light",
      accent: [12, 34, 56],
    });
    for (const bad of [
      "{",
      '{"mode":"other","accent":"#xyz"}',
      " ".repeat(8193),
    ]) {
      writeFileSync(join(dir, "pi-hand-theme.json"), bad);
      expect(themePreference(dir).read()).toEqual(defaults);
    }
    expect(themePreference(join(dir, "missing")).save("dark", tangerine)).toBe(
      false,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.skipIf(monochrome)(
  "scheme query, late OSC replies, live dialog and transcript refresh",
  async () => {
    const { client } = fixture();
    const { terminal, output, input } = fakeTerminal();
    const ui = new ThemeScreen(terminal);
    ui.initialize();
    const dialog = dialogs(
      ui,
      () => {},
      () => {},
    );
    try {
      ui.start();
      ui.watchTheme(() => true);
      expect(output()).toContain("\u001b[?2031h\u001b[?996n");
      input("\u001b[?997;2n");
      expect(lightMode).toBe(true);
      input("\u001b]11;rgb:00/00/00\u0007");
      input("\u001b[?1;2c");
      await Promise.resolve();
      expect(lightMode).toBe(true);
      client.chat.user("user prompt");
      dialog.ask({
        type: "extension_ui_request",
        method: "confirm",
        id: "synthetic",
        title: "Confirm",
        message: "Continue?",
      });
      const title = () => dialog.panel.render(80)[0];
      const before = title();
      const transcript = client.chat.render(80);
      expect(before).toContain("Confirm");
      input("\u001b[?997;1n");
      expect(lightMode).toBe(false);
      expect(title()).not.toEqual(before);
      expect(title()).toContain(paint("accent", " Confirm".padEnd(80)));
      expect(client.chat.render(80)).not.toEqual(transcript);
      dialog.cancel();
      ui.themeCommand(client, "dark");
      input("\u001b[?997;2n");
      expect(lightMode).toBe(false);
      ui.themeCommand(client, "system");
      expect(lightMode).toBe(true);
    } finally {
      ui.stop();
      client.ui.initialize();
    }
  },
);

test.skipIf(monochrome)(
  "a matching background and highlight cannot hide the current menu selection",
  () => {
    const { client } = fixture();
    try {
      for (const mode of ["dark", "light"]) {
        const channel = mode === "dark" ? 23 : 250;
        client.ui.themeCommand(client, mode);
        client.ui.themeCommand(client, `rgb(${channel},${channel},${channel})`);
        client.ui.themeCommand(client, "");
        const row = client.menu.render(80).find((line) => line.includes("❯"));
        expect(row).toContain(mode);
        expect(row).toContain(
          `38;2;${palette.accent.r};${palette.accent.g};${palette.accent.b}m`,
        );
        expect(palette.accent).not.toEqual(palette.background);
        expect(
          mode === "dark" ? palette.accent.r >= 130 : palette.accent.r <= 115,
        ).toBe(true);
        client.menu.dismiss();
      }
      setPalette(false, tangerine, { r: 255, g: 149, b: 0 });
      expect(palette.accent.r).toBeLessThan(255);
    } finally {
      client.ui.initialize();
    }
  },
);
