import { expect, test } from "bun:test";
import { imageStamp, stampOf } from "../tui/wasm-peek.ts";

test("an image on the clipboard is one without text", () => {
  for (const types of [
    "7\npublic.png\npublic.tiff",
    "image/png\ntext/html\n",
    "TARGETS\nimage/png",
  ]) {
    expect(stampOf(types)).toBe(types.trim());
  }
  // A table comes with a picture of it, and Ctrl+V takes the text.
  for (const types of [
    "",
    "7\npublic.utf8-plain-text",
    "image/png\ntext/plain;charset=utf-8",
    "7\npublic.png\npublic.utf8-plain-text",
    "TARGETS\nUTF8_STRING\nimage/png",
  ]) {
    expect(stampOf(types)).toBe("");
  }
});

test("over SSH and in herdr the clipboard here is not looked at", async () => {
  const { SSH_TTY, HC_TERMINAL_ID } = process.env;
  try {
    for (const name of ["SSH_TTY", "HC_TERMINAL_ID"]) {
      delete process.env.SSH_TTY;
      delete process.env.HC_TERMINAL_ID;
      process.env[name] = "x";
      expect(await imageStamp(AbortSignal.timeout(1000))).toBe("");
    }
  } finally {
    Object.assign(process.env, { SSH_TTY, HC_TERMINAL_ID });
    for (const [name, was] of Object.entries({ SSH_TTY, HC_TERMINAL_ID })) {
      if (was === undefined) {
        Reflect.deleteProperty(process.env, name);
      }
    }
  }
});
