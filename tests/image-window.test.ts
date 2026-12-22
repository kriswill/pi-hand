import { hooks } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";
import { imageTarget } from "../src/context/image-edit.ts";
import { kind, project, readView } from "../src/context/projection.ts";
import { expect, test } from "bun:test";
import {
  activeDisplay,
  displayText,
  foldImages,
  setupImageWindow,
} from "../src/context/image-window.ts";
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

test("replaced display content cannot authorize cached pixels via retained details", () => {
  const key = "show-1234";
  const shown = {
    ...result,
    details: { piHandShow: 1, displayId: key },
    content: [{ type: "text" as const, text: displayText(key) }],
  };
  const manager = state([user, shown, stop, user]);
  const messages = manager.buildSessionProjection().messages;
  expect(activeDisplay(messages, key, readView(manager))).toBe(true);
  manager.append({
    type: "context_edit",
    targetId: "id-1",
    replacement: { content: [{ type: "text", text: "removed" }] },
  });
  const view = readView(manager);
  expect(activeDisplay(messages, key, view)).toBe(false);
  expect(
    activeDisplay(
      view.rows.map((r) => r.message),
      key,
      view,
    ),
  ).toBe(false);
});

test("unprojected manual omission aborts rather than issuing a recoverable reference", () => {
  const manager = state([withImage, stop, user]);
  const image = required(
    imageTarget(required(readView(manager).rows[0]), 1, true),
  );
  manager.append({ type: "custom", customType: kind, data: image });
  const listeners = hooks();
  let aborted = false;
  setupImageWindow(
    api({ on: listeners.on, getActiveTools: () => ["bash"] }),
    () => true,
  );
  const ctx = context({
    sessionManager: manager,
    isProjectTrusted: () => true,
    model: { input: ["image", "text"] },
    abort: () => {
      aborted = true;
    },
    ui: { notify() {} },
  });
  const wire = listeners.system(
    [withImage, stop, { ...user, content: "changed" }],
    ctx,
  );
  expect(aborted).toBe(true);
  expect(wire).toBeUndefined();
  aborted = false;
  const projected = required(
    project(readView(manager), [withImage, stop, user]),
  ).messages;
  listeners.system([withImage, ...projected], ctx);
  expect(aborted).toBe(true);
});
