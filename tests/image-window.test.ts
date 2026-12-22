import { expect, test } from "bun:test";
import { foldImages } from "../src/context/image-window.ts";
import { result, stop, user } from "./context-fixture.ts";
import { required } from "./required.ts";
const pixel = {
  type: "image" as const,
  mimeType: "image/png",
  data: "OLD_PIXELS",
};
const withImage = {
  ...user,
  content: [
    { type: "text" as const, text: "caption" },
    pixel,
    { ...pixel, data: "SIBLING" },
  ],
};
const chart = { ...result, content: [pixel] };
test("images of the current turn and pending steering stay intact", () => {
  const messages = [withImage, chart, user];
  expect(foldImages(messages, new Map())).toEqual(messages);
  expect(foldImages([stop, ...messages], new Map())).toEqual([
    stop,
    ...messages,
  ]);
});
test("only one image is reintroduced, without mutating history, captions or current input", () => {
  const history = [withImage, chart, stop, user];
  const text = JSON.stringify(foldImages(history, new Map()));
  expect(text).toContain("caption");
  expect(text).not.toContain("OLD_PIXELS");
  expect(text).not.toContain("SIBLING");
  const keys = text.match(/img-[a-f0-9]{20}-\d+/g) ?? [];
  expect(keys).toHaveLength(3);
  const once = JSON.stringify(
    foldImages(history, new Map(), required(keys[1])),
  );
  expect(once).toContain("SIBLING");
  expect(once).not.toContain("OLD_PIXELS");
  expect(
    JSON.stringify(foldImages(history, new Map(), required(keys[2]))).split(
      "OLD_PIXELS",
    ),
  ).toHaveLength(2);
  expect(JSON.stringify(foldImages(history, new Map()))).toBe(text);
  expect(JSON.stringify(history)).toContain("OLD_PIXELS");
});
