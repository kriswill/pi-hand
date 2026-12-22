import { test, expect } from "bun:test";
import { inventory } from "../src/context/inventory.ts";
import {
  assistant,
  call,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { context } from "./pi-fixture.ts";
import { showImage, shownPicture, showKey } from "../src/show-image.ts";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { imagePath } from "../src/local-image.ts";
const command = 'pi-hand:show {"path":"tests/assets/checks.png"}';
test("only a leading home component expands; no shell interpretation", () => {
  expect(imagePath(process.cwd(), "~/one two.png")).toBe(
    resolve(homedir(), "one two.png"),
  );
  for (const path of ["~other/x.png", "$HOME/x.png", "./~/x.png"]) {
    expect(imagePath(process.cwd(), path)).toBe(resolve(path));
  }
});
test("local show requires a live grant and exactly one path", () => {
  let calls = 0;
  const ctx = context({
    ui: {
      setStatus() {
        calls++;
      },
    },
  });
  expect(showImage(command, ctx).isError).toBe(true);
  expect(showImage(command, ctx, () => false).isError).toBe(true);
  expect(showImage(command, ctx, () => true, AbortSignal.abort()).isError).toBe(
    true,
  );
  for (const value of [
    command + "; echo bad",
    "pi-hand:show {}",
    String.raw`pi-hand:show {"path":"a\nb"}`,
    'pi-hand:show {"path":"tests/assets/checks.png","extra":true}',
    'pi-hand:show {"path":"tests"}',
  ]) {
    expect(showImage(value, ctx, () => true).isError).toBe(true);
  }
  for (const path of [
    "//server/share/chart.png",
    String.raw`\\server\share\chart.png`,
    String.raw`/\server/share/chart.png`,
    String.raw`\\?\UNC\server\share\chart.png`,
    "https://example.invalid/chart.png",
  ]) {
    const result = showImage(
      `pi-hand:show ${JSON.stringify({ path })}`,
      ctx,
      () => true,
    );
    expect(result.content[0]?.text).toContain("Use a local image path");
  }
  expect(calls).toBe(0);
});
test("only validated image bytes reach a matching display; receipt contains no pixels", () => {
  let payload: string | undefined;
  const ctx = context({
    ui: {
      setStatus(key, value) {
        expect(key).toBe(showKey);
        payload = value;
      },
    },
  });
  const receipt = showImage(command, ctx, () => true);
  expect(receipt.isError).toBe(false);
  const display = {
    ...assistant,
    content: [{ ...call, arguments: { command } }],
  };
  const history = state([
    user,
    display,
    { ...result, ...receipt },
    stop,
    user,
    stop,
  ]);
  expect(inventory(history.buildSessionProjection()).pairs.size).toBe(0);
  const id = ctx.sessionManager.getSessionId();
  expect(shownPicture(payload, id)?.mimeType).toBe("image/png");
  expect(shownPicture(payload, "other")).toBeUndefined();
  expect(
    shownPicture(JSON.stringify({ id, data: "not an image" }), id),
  ).toBeUndefined();
  expect(
    shownPicture(JSON.stringify({ id, path: "tests/assets/checks.png" }), id),
  ).toBeUndefined();
  expect(JSON.stringify(receipt)).not.toContain("iVBOR");
});
