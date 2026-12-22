import { hooks } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";
import { imageTarget } from "../src/context/image-edit.ts";
import { kind, project, readView } from "../src/context/projection.ts";
import { expect, test } from "bun:test";
import { foldImages, setupImageWindow } from "../src/context/image-window.ts";
import { result, stop, user, state } from "./context-fixture.ts";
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

test("manual restore survives a sibling omission in the final request", () => {
  const manager = state([withImage, stop, user]);
  const row = required(readView(manager).rows[0]);
  for (const [index, omit] of [
    [1, true],
    [2, true],
    [1, false],
  ] as const) {
    manager.append({
      type: "custom",
      customType: kind,
      data: required(imageTarget(row, index, omit)),
    });
  }
  const view = readView(manager);
  const messages = required(
    project(
      view,
      view.rows.map((r) => r.message),
    ),
  ).messages;
  const listeners = hooks();
  setupImageWindow(
    api({ on: listeners.on, getActiveTools: () => ["bash"] }),
    () => true,
  );
  const ctx = context({
    sessionManager: manager,
    isProjectTrusted: () => true,
    model: { input: ["image", "text"] },
  });
  const wire = listeners.system(messages, ctx);
  expect(wire?.messages?.[0]).toMatchObject({
    content: [
      withImage.content[0],
      pixel,
      { type: "text", text: "[Image omitted by user]" },
    ],
  });
});
