import { hooks } from "./pi-hooks.ts";
import { api, context } from "./pi-fixture.ts";
import { imageTarget } from "../src/context/image-edit.ts";
import { groupEffect } from "../src/context/impact.ts";
import {
  decisions,
  kind,
  project,
  projectedRows,
  readView,
  registerReplay,
} from "../src/context/projection.ts";
import { expect, test } from "bun:test";
import {
  activeDisplay,
  displayText,
  foldImages,
  setupImageWindow,
} from "../src/context/image-window.ts";
import { pair, result, stop, user, state } from "./context-fixture.ts";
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

// An estimate has to start from the images that the request would hold.
function estimated(
  manager: ReturnType<typeof state>,
  input: Array<"text" | "image">,
  { blockImages = false, carried = false } = {},
) {
  const listeners = hooks();
  const window = setupImageWindow(
    api({
      on: listeners.on,
      getActiveTools: () => ["bash"],
      getSettings: () => ({ images: { blockImages } }),
    }),
    () => true,
  );
  const ctx = context({
    sessionManager: manager,
    isProjectTrusted: () => true,
    model: { input },
    abort() {},
    ui: { notify() {} },
  });
  if (carried) {
    registerReplay(ctx.sessionManager, {
      decisions,
      evidence: () => undefined,
      carriedUsers: () => [user],
    });
  }
  const view = readView(manager);
  const messages = projectedRows(
    view,
    view.rows.map((r) => r.message),
  ).map((r) => r.message);
  const { freed, resent } = groupEffect(
    view,
    [...view.pairs.values()],
    false,
    (m) => window.sent(m, ctx),
  );
  return {
    sent: window.sent(messages, ctx),
    wire: listeners.system(messages, ctx)?.messages,
    freed,
    resent,
  };
}
test("an estimate counts evicted images as notes, and a restored one in full", () => {
  const manager = state([user, ...pair("a", "Look"), withImage, stop, user]);
  const plain = estimated(manager, ["image", "text"]);
  expect(plain.sent).toEqual(required(plain.wire));
  expect(JSON.stringify(plain.sent)).not.toContain("_PIXELS");
  // Pi counts 1200 tokens for an image.
  expect(plain.resent).toBeLessThan(100);
  const row = required(readView(manager).rows[3]);
  for (const omit of [true, false]) {
    const data = required(imageTarget(row, 1, omit));
    manager.append({ type: "custom", customType: kind, data });
  }
  const restored = estimated(manager, ["image", "text"]);
  expect(restored.sent).toEqual(required(restored.wire));
  expect(JSON.stringify(restored.sent)).toContain("OLD_PIXELS");
  expect(restored.resent).toBeGreaterThan(1200);
  expect(restored.resent).toBeLessThan(1300);
  expect(restored.freed).toBe(plain.freed);
});
test("an estimate counts Pi's note where Pi sends no image, and is unknown if it cannot be verified", () => {
  const manager = state([user, ...pair("a", "Look"), user, withImage]);
  const all = estimated(manager, ["image", "text"]);
  expect(all.resent).toBeGreaterThan(2400);
  const note = "(image omitted: model does not support images)";
  for (const [{ sent, resent }, text] of [
    [estimated(manager, ["text"]), note],
    [
      estimated(manager, ["image", "text"], { blockImages: true }),
      "Image reading is disabled.",
    ],
  ] as const) {
    expect(required(sent?.at(-1))).toMatchObject({
      content: [withImage.content[0], { type: "text", text }],
    });
    expect(resent).toBeLessThan(100);
  }
  const unknown = { sent: undefined, freed: undefined, resent: undefined };
  expect(
    estimated(manager, ["image", "text"], { carried: true }),
  ).toMatchObject(unknown);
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
